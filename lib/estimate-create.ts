import "server-only";
import type { Prisma, PricingSettings, Site } from "@prisma/client";
import { prisma } from "./prisma";
import { lockSettings } from "./settings-lock";
import { calcFromSupplyPrice, calcTotals } from "./calculations";
import { assertMoneyFitsDb, computeEstimate, estimateColumns, snapshotColumns, type EstimateInput } from "./estimate-input";

/**
 * 견적 생성 (서버 전용) — 일반 견적(POST /api/sites/[id]/estimates)과 번개 견적
 * (POST /api/sites/[id]/estimates/quick)이 같은 경로로 만든다 (2026-10-01): 견적 번호 · 라인 계산 ·
 * 합계 · 입력 컬럼 · 스냅샷이 한 곳. 호출 전에 현장 소유 확인과 입력 검증(parseEstimateBody)은 라우트가 한다.
 * 금액이 저장 범위를 넘으면 InputError 를 던진다 — 라우트가 400 으로 돌려줄 것.
 */

/** 한국 시간 기준 연도 (서버는 UTC — 1/1 00~09시 KST 견적이 전년도 번호를 받던 문제). */
function kstYear(now: Date): number {
  return new Date(now.getTime() + 9 * 3600_000).getUTCFullYear();
}

/** 올해 번호의 앞부분("2026-")과 지금 있는 견적들의 올해 번호. */
async function numbersInUse(tx: Prisma.TransactionClient, userId: string, now: Date): Promise<{ prefix: string; used: number[] }> {
  const prefix = `${kstYear(now)}-`;
  const rows = await tx.estimate.findMany({
    where: { site: { userId }, estimateNumber: { startsWith: prefix } },
    select: { estimateNumber: true },
  });
  return { prefix, used: rows.map((e) => parseInt(e.estimateNumber!.slice(prefix.length), 10)).filter(Number.isFinite) };
}

/** 올해 마지막으로 내준 번호. 기록이 없거나 지난해 것이면 null. */
function lastIssued(settings: PricingSettings, prefix: string): number | null {
  return settings.lastEstimateNumber?.startsWith(prefix) ? parseInt(settings.lastEstimateNumber.slice(prefix.length), 10) : null;
}

/**
 * 설정에서 시작값을 낮출 때의 새 `lastEstimateNumber` (`settings` = 낮추기 전 값) — 옛 시작값 이상인 번호(잘못 넣은 1000
 * 으로 만든 것)는 세지 않고 그 앞 번호부터 다시 잇는다. 잘못 만든 견적을 아직 안 지웠어도 된다.
 */
export async function numberBeforeStart(tx: Prisma.TransactionClient, settings: PricingSettings): Promise<string> {
  const { prefix, used } = await numbersInUse(tx, settings.userId, new Date());
  const issued = [...used, lastIssued(settings, prefix) ?? 0].filter((n) => n < settings.estimateNumberStart);
  return `${prefix}${String(Math.max(0, ...issued)).padStart(3, "0")}`;
}

/**
 * 견적 번호 "YYYY-NNN" — 올해 **마지막으로 내준 번호**(`lastEstimateNumber`) + 1, 시작값 이상, 지금 있는 견적과 겹치지 않게.
 * 지금 있는 견적만 보면 가장 최근 견적을 지운 뒤 다음 고객이 그 번호를 다시 받았다.
 * 설정 행을 잠근 뒤에 부른다 (`settings` = lockSettings 의 값 — 폰과 PC 에서 동시에 만들어도 번호가 겹치지 않게).
 */
async function nextEstimateNumber(tx: Prisma.TransactionClient, userId: string, settings: PricingSettings, now: Date): Promise<string> {
  const { prefix, used } = await numbersInUse(tx, userId, now);
  const last = lastIssued(settings, prefix) ?? Math.max(0, ...used); // 해가 바뀌면 다시 시작값부터
  let seq = Math.max(settings.estimateNumberStart, last + 1);
  while (used.includes(seq)) seq++;
  return `${prefix}${String(seq).padStart(3, "0")}`;
}

export async function createEstimate(args: {
  userId: string;
  settings: PricingSettings;
  site: Site;
  input: EstimateInput;
  /**
   * 공급가(부가세 전)를 정해서 만들 때 (번개 견적 — 평당가 × 평수). 마진은 원가 기준 역산, marginMode 'pyeong'.
   * 없으면 마진율(입력값 ?? 설정 기본 마진율)로 계산, marginMode 'percent'.
   */
  supplyPrice?: number;
  /** 폼의 요청 번호 (lib/request-id) — 새 견적의 id. 같은 번호로 다시 오면 그 견적을 지금 입력으로 다시 만든다 (번호 유지). */
  requestId?: string | null;
}) {
  const { userId, settings, site, input, supplyPrice, requestId } = args;
  const now = new Date();
  const marginRate = input.marginRate ?? settings.defaultMarginRate;
  const vatIncl = input.vatIncluded ?? settings.vatIncludedByDefault;
  const { lineItemDrafts, effectiveLossRate } = computeEstimate(settings, input);
  const totals = calcTotals(lineItemDrafts, marginRate, vatIncl);
  const pricing = supplyPrice === undefined
    ? { marginMode: "percent", marginRate, ...totals }
    : { marginMode: "pyeong", totalCost: totals.totalCost, ...calcFromSupplyPrice(totals.totalCost, supplyPrice, vatIncl) };
  // 금액이 컬럼(32비트 정수)을 넘으면 저장이 500 으로 깨진다 — 그 전에 InputError (라우트가 400 으로).
  assertMoneyFitsDb(lineItemDrafts, pricing);

  return prisma.$transaction(async (tx) => {
    const locked = await lockSettings(tx, userId);
    // 응답이 끊겨 다시 누른 요청 — 앞서 만든 것을 지금 입력으로 바꾼다. 그새 고쳤거나 고객에게 보낸 견적, 30분이 지난 견적
    // (며칠 뒤 이어서 쓴 초안)이면 두고 새로 만든다.
    const earlier = requestId ? await tx.estimate.findFirst({ where: { id: requestId, siteId: site.id } }) : null;
    const redo = earlier !== null && earlier.pdfSentAt === null
      && earlier.updatedAt.getTime() - earlier.createdAt.getTime() < 2_000 && now.getTime() - earlier.createdAt.getTime() < 30 * 60_000;
    if (redo) await tx.estimate.delete({ where: { id: earlier.id } });
    const estimateNumber = (redo ? earlier.estimateNumber : null) ?? await nextEstimateNumber(tx, userId, locked, now);
    const estimate = await tx.estimate.create({
      data: {
        ...(requestId && (redo || !earlier) ? { id: requestId } : {}),
        siteId: site.id,
        ...estimateColumns(input, effectiveLossRate),
        ...pricing,
        vatIncluded: vatIncl,
        paymentTerms: input.paymentTerms ?? "계약금 10% / 잔금 90%",
        validityDays: input.validityDays ?? 30,
        estimateNumber,
        ...snapshotColumns(settings, site, now),
        lineItems: { create: lineItemDrafts },
      },
      include: { lineItems: { orderBy: { sortOrder: "asc" } } },
    });
    if (!redo) await tx.pricingSettings.update({ where: { userId }, data: { lastEstimateNumber: estimateNumber } });
    return estimate;
  });
}
