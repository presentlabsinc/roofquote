import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser, requireUserAndSettings } from "@/lib/auth";
import { calcTotals, calcFromFinalPrice, calcFromSupplyPrice, vatOf } from "@/lib/calculations";
import {
  InputError, assertMoneyFitsDb, computeEstimate, estimateColumns, parseEstimateBody, parseMarginRate, snapshotColumns,
} from "@/lib/estimate-input";
import { COMPANY_NAME_REQUIRED, isCompanyNameFilled } from "@/lib/company";
import { ESTIMATE_NOT_FOUND, LINE_NOT_FOUND } from "@/lib/messages";
import { keepPrice } from "@/lib/price-basis";
import { removeForEstimates } from "@/lib/sent-pdf";
import type { Estimate } from "@prisma/client";

const LINE_CATEGORIES = ["material", "labor", "equipment", "transport", "meals", "lodging", "waste", "removal", "other"];
const MAX_WON = 100_000_000_000; // 1,000억 — 오타 방지 상한

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

/** 원 단위 정수 금액 검증. */
function won(v: unknown, label: string, min = -MAX_WON): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new InputError(`${label} 값이 올바르지 않습니다`);
  const r = Math.round(n);
  if (r < min || r > MAX_WON) throw new InputError(`${label} 값이 범위를 벗어났습니다`);
  return r;
}

/**
 * 라인을 쓰기 **전에** — 바뀐 뒤 합계가 DB 정수 범위를 넘으면 아무것도 저장하지 않고 400.
 * (라인만 저장되고 합계 저장이 실패해, 라인과 합계가 어긋난 견적이 남던 문제)
 */
function assertLinesFit(estimate: Estimate, nextLines: readonly { unitPrice: number; total: number }[]) {
  assertMoneyFitsDb(nextLines, keepPrice(estimate, nextLines.reduce((s, l) => s + l.total, 0)));
}

/** 라인 변경 후 합계 재계산 — 사용자가 정한 기준(최종가·평당가·마진 금액·마진율)을 유지한다 (lib/price-basis). */
async function recalcAndReturn(eid: string, estimate: Estimate) {
  const items = await prisma.estimateLineItem.findMany({ where: { estimateId: eid } });
  const totalCost = items.reduce((s, i) => s + i.total, 0);
  const updated = await prisma.estimate.update({
    where: { id: eid },
    data: { ...keepPrice(estimate, totalCost), vatIncluded: estimate.vatIncluded, updatedAt: new Date() },
    include: { lineItems: { orderBy: { sortOrder: "asc" } }, site: true },
  });
  return NextResponse.json(updated);
}

export async function PATCH(req: Request, { params }: { params: Promise<{ eid: string }> }) {
  const user = await requireUser();
  const { eid } = await params;
  let body: Record<string, unknown>;
  try {
    const raw = await req.json();
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return bad("요청 형식이 올바르지 않습니다");
    body = raw as Record<string, unknown>;
  } catch {
    return bad("요청 형식이 올바르지 않습니다");
  }

  const estimate = await prisma.estimate.findFirst({
    where: { id: eid, site: { userId: user.id } },
    include: { lineItems: true, site: true },
  });
  if (!estimate) return NextResponse.json({ error: ESTIMATE_NOT_FOUND }, { status: 404 });

  try {
    // ─── Line item actions ─────────────────────────────────────────────
    // 라인 ID 는 반드시 이 견적 소속이어야 한다 (2026-09-28 보안 수정 — 이전엔 URL 의 견적만
    // 소유권 확인하고 본문의 lineItemId 는 확인하지 않아 다른 사용자의 라인을 고칠 수 있었다).
    const lineId = typeof body.lineItemId === "string" ? body.lineItemId : null;
    const line = lineId ? estimate.lineItems.find((l) => l.id === lineId) : undefined;
    if (lineId && !line) return NextResponse.json({ error: LINE_NOT_FOUND }, { status: 404 });

    // 1. Update line item total (manual edit)
    if (line && body.total !== undefined) {
      const total = won(body.total, "금액");
      assertLinesFit(estimate, estimate.lineItems.map((l) => (l.id === line.id ? { ...l, total } : l)));
      await prisma.estimateLineItem.updateMany({
        where: { id: line.id, estimateId: eid },
        data: { total, isUserEdited: true },
      });
      return recalcAndReturn(eid, estimate);
    }

    // 2. Undo line item edit → restore total = quantity × unitPrice
    if (line && body.action === "undo") {
      const total = Math.round(line.quantity * line.unitPrice);
      assertLinesFit(estimate, estimate.lineItems.map((l) => (l.id === line.id ? { ...l, total } : l)));
      await prisma.estimateLineItem.updateMany({
        where: { id: line.id, estimateId: eid },
        data: { total, isUserEdited: false },
      });
      return recalcAndReturn(eid, estimate);
    }

    // 3. Delete a line item
    if (line && body.action === "delete") {
      assertLinesFit(estimate, estimate.lineItems.filter((l) => l.id !== line.id));
      await prisma.estimateLineItem.deleteMany({ where: { id: line.id, estimateId: eid } });
      return recalcAndReturn(eid, estimate);
    }

    // 4. Add a new line item (free-form, isUserEdited=true)
    if (body.action === "add" && typeof body.newLineItem === "object" && body.newLineItem !== null) {
      const n = body.newLineItem as Record<string, unknown>;
      const name = typeof n.name === "string" ? n.name.trim() : "";
      if (name.length > 100) return bad(`항목 이름은 100자까지 쓸 수 있습니다 (지금 ${name.length}자)`);
      const quantity = n.quantity === undefined || n.quantity === null || n.quantity === "" ? 1 : Number(n.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) return bad("수량이 올바르지 않습니다");
      const unitPrice = won(n.unitPrice ?? 0, "단가", 0);
      const category = typeof n.category === "string" && LINE_CATEGORIES.includes(n.category) ? n.category : "other";
      const unit = typeof n.unit === "string" && n.unit.trim() ? n.unit.trim() : "식";
      if (unit.length > 20) return bad(`단위는 20자까지 쓸 수 있습니다 (지금 ${unit.length}자)`);
      const total = Math.round(quantity * unitPrice);
      assertLinesFit(estimate, [...estimate.lineItems, { unitPrice, total }]);
      const maxOrder = Math.max(0, ...estimate.lineItems.map((l) => l.sortOrder));
      await prisma.estimateLineItem.create({
        data: {
          estimateId: eid,
          category,
          name: name || "기타 항목",
          quantity,
          unit,
          unitPrice,
          total,
          isUserEdited: true,
          sortOrder: maxOrder + 1,
        },
      });
      return recalcAndReturn(eid, estimate);
    }

    // ─── 5. Full edit (replace) = 재발행 ─────────────────────────────────
    // 라인 전체를 현재 설정(+견적별 override)으로 다시 만들고, 회사·고객·마진 분배 비율·발행일을
    // 다시 스냅샷한다. **정한 가격은 그대로 두고 마진이 바뀐다** (lib/price-basis — 2026-12-24 사용자 결정.
    // 이전엔 설정 기본 마진율로 초기화). 본문에 marginRate 가 있을 때만 그 마진율로 다시 계산.
    // estimateNumber · pdfSentAt 은 유지.
    if (body.action === "replace") {
      const { settings } = await requireUserAndSettings();
      if (!isCompanyNameFilled(settings.companyName)) return NextResponse.json(COMPANY_NAME_REQUIRED, { status: 400 });
      const input = parseEstimateBody(body);
      const vatIncl = input.vatIncluded ?? estimate.vatIncluded;
      const { lineItemDrafts, effectiveLossRate } = computeEstimate(settings, input);
      const pricing = input.marginRate !== undefined
        ? { marginMode: "percent", marginRate: input.marginRate, ...calcTotals(lineItemDrafts, input.marginRate, vatIncl) }
        : keepPrice(estimate, lineItemDrafts.reduce((s, i) => s + i.total, 0), { areaM2: input.areaM2, vatIncluded: vatIncl });
      // 생성과 같은 저장 범위 확인 — 넘으면 InputError → 아래 catch 가 400 (이전엔 DB 오류로 500).
      assertMoneyFitsDb(lineItemDrafts, pricing);
      const now = new Date();

      await prisma.$transaction(async (tx) => {
        await tx.estimateLineItem.deleteMany({ where: { estimateId: eid } });
        await tx.estimate.update({
          where: { id: eid },
          data: {
            ...estimateColumns(input, effectiveLossRate),
            ...pricing,
            vatIncluded: vatIncl,
            paymentTerms: input.paymentTerms ?? estimate.paymentTerms,
            validityDays: input.validityDays ?? estimate.validityDays,
            ...snapshotColumns(settings, estimate.site, now),
            updatedAt: now,
          },
        });
        await tx.estimateLineItem.createMany({
          data: lineItemDrafts.map((d) => ({ ...d, estimateId: eid })),
        });
      });

      const updated = await prisma.estimate.findFirst({
        where: { id: eid, site: { userId: user.id } },
        include: { lineItems: { orderBy: { sortOrder: "asc" } }, site: true },
      });
      return NextResponse.json(updated);
    }

    // 6. Update margin rate (매출 대비, -100% ~ 99%)
    if (body.marginRate !== undefined) {
      const marginRate = parseMarginRate(body.marginRate);
      const items = await prisma.estimateLineItem.findMany({ where: { estimateId: eid } });
      const totals = calcTotals(items, marginRate, estimate.vatIncluded);
      assertMoneyFitsDb([], totals);
      const updated = await prisma.estimate.update({
        where: { id: eid },
        data: { ...totals, marginRate, marginMode: "percent", updatedAt: new Date() },
        include: { lineItems: { orderBy: { sortOrder: "asc" } }, site: true },
      });
      return NextResponse.json(updated);
    }

    // 7. Update margin amount directly — marginRate 는 매출(공급가) 대비로 역산.
    if (body.marginAmount !== undefined) {
      const marginAmount = won(body.marginAmount, "마진 금액");
      const supplyPrice = estimate.totalCost + marginAmount;
      if (supplyPrice <= 0) return bad("마진 금액이 너무 작습니다 (공급가가 0 이하)");
      const vat = Math.round(supplyPrice * 0.1);
      const finalPrice = estimate.vatIncluded ? supplyPrice + vat : supplyPrice;
      const marginRate = marginAmount / supplyPrice;
      assertMoneyFitsDb([], { totalCost: estimate.totalCost, marginAmount, supplyPrice, vat, finalPrice });
      const updated = await prisma.estimate.update({
        where: { id: eid },
        data: { marginAmount, marginRate, supplyPrice, vat, finalPrice, marginMode: "amount", updatedAt: new Date() },
        include: { lineItems: { orderBy: { sortOrder: "asc" } }, site: true },
      });
      return NextResponse.json(updated);
    }

    // 7b. 평당가 입력 → 공급가 지정. 마진은 **서버의 현재 원가** 기준으로 역산 (mode 'pyeong' —
    //     이후 원가가 바뀌어도 평당가가 유지된다. 2026-12-24 이전 견적은 'amount' 로 저장돼 마진 금액이 유지).
    //     클라이언트가 계산한 마진 차액을 보내면, 화면이 오래된 상태일 때 입력한 평당가와 다른
    //     공급가가 저장됐다 (2026-09-28).
    //     계산은 번개 견적과 같은 calcFromSupplyPrice (2026-10-01).
    if (body.supplyPrice !== undefined) {
      const supplyPrice = won(body.supplyPrice, "공급가", 1);
      const pricing = calcFromSupplyPrice(estimate.totalCost, supplyPrice, estimate.vatIncluded);
      assertMoneyFitsDb([], { totalCost: estimate.totalCost, ...pricing });
      const updated = await prisma.estimate.update({
        where: { id: eid },
        data: { ...pricing, marginMode: "pyeong", updatedAt: new Date() },
        include: { lineItems: { orderBy: { sortOrder: "asc" } }, site: true },
      });
      return NextResponse.json(updated);
    }

    // 8. Update final price (back-calculate)
    if (body.finalPrice !== undefined) {
      const finalPrice = won(body.finalPrice, "최종 견적가", 1);
      const derived = calcFromFinalPrice(estimate.totalCost, finalPrice, estimate.vatIncluded);
      // 부가세를 끈 채 같은 금액을 다시 넣거나 [되돌리기](그때의 vat 를 같이 보낸다)를 눌러도, 부가세를 켜면 정했던 최종가 그대로.
      if (!estimate.vatIncluded) {
        const kept = typeof body.vat === "number" && Number.isInteger(body.vat) ? body.vat
          : finalPrice === estimate.supplyPrice ? estimate.vat : undefined;
        derived.vat = vatOf(finalPrice, kept);
      }
      assertMoneyFitsDb([], { totalCost: estimate.totalCost, finalPrice, ...derived });
      const updated = await prisma.estimate.update({
        where: { id: eid },
        data: { finalPrice, ...derived, marginMode: "finalPrice", updatedAt: new Date() },
        include: { lineItems: { orderBy: { sortOrder: "asc" } }, site: true },
      });
      return NextResponse.json(updated);
    }

    // 9. VAT toggle — 공급가(원가+마진)는 그대로, 부가세를 더할지만 바꾼다. 최종가 고정 모드에서도
    //    최종가를 고정하면 마진이 10% 만큼 조용히 바뀌므로 공급가를 유지하고 최종가를 다시 계산
    //    (2026-09-28 리뷰). 모드는 그대로 두어 이후 라인 수정은 새 최종가를 기준으로 유지.
    if (body.vatIncluded !== undefined) {
      if (typeof body.vatIncluded !== "boolean") return bad("부가세 값이 올바르지 않습니다");
      // 최종가로 정한 견적의 부가세는 '최종가 − 공급가'라 공급가×10% 와 1원 다를 수 있다. 저장된 값을 그대로
      // 써야 껐다 켰을 때 500만원이 5,000,001원이 되지 않는다.
      const vat = vatOf(estimate.supplyPrice, estimate.vat);
      const finalPrice = body.vatIncluded ? estimate.supplyPrice + vat : estimate.supplyPrice;
      assertMoneyFitsDb([], { totalCost: estimate.totalCost, marginAmount: estimate.marginAmount, supplyPrice: estimate.supplyPrice, vat, finalPrice });
      const updated = await prisma.estimate.update({
        where: { id: eid },
        data: { vatIncluded: body.vatIncluded, vat, finalPrice, updatedAt: new Date() },
        include: { lineItems: { orderBy: { sortOrder: "asc" } }, site: true },
      });
      return NextResponse.json(updated);
    }

    // 10. Meta update (paymentTerms, validityDays, pdfSentAt) — 타입 검증 후 반영.
    //     pdfUrl 은 서버(/api/estimates/[eid]/sent-pdf)만 쓴다 — 본문의 pdfUrl 은 무시.
    const updateData: Record<string, unknown> = {};
    if (body.paymentTerms !== undefined) {
      if (typeof body.paymentTerms !== "string") return bad("결제 조건 값이 올바르지 않습니다");
      if (body.paymentTerms.length > 500) return bad(`결제 조건은 500자까지 쓸 수 있습니다 (지금 ${body.paymentTerms.length}자)`);
      updateData.paymentTerms = body.paymentTerms;
    }
    if (body.validityDays !== undefined) {
      const d = Number(body.validityDays);
      if (!Number.isInteger(d) || d < 1 || d > 365) return bad("유효기간은 1~365일이어야 합니다");
      updateData.validityDays = d;
    }
    if (body.pdfSentAt !== undefined) {
      const t = body.pdfSentAt === null ? null : new Date(String(body.pdfSentAt));
      if (t !== null && Number.isNaN(t.getTime())) return bad("발송 시각 값이 올바르지 않습니다");
      updateData.pdfSentAt = t;
    }
    if (Object.keys(updateData).length > 0) {
      const updated = await prisma.estimate.update({
        where: { id: eid },
        data: { ...updateData, updatedAt: new Date() },
        include: { lineItems: { orderBy: { sortOrder: "asc" } }, site: true },
      });
      return NextResponse.json(updated);
    }

    return bad("바꿀 내용이 없습니다");
  } catch (e) {
    if (e instanceof InputError) return bad(e.message);
    throw e;
  }
}

export async function DELETE(_: Request, { params }: { params: Promise<{ eid: string }> }) {
  const user = await requireUser();
  const { eid } = await params;
  // Atomic ownership check via deleteMany — returns 0 affected if not owned.
  // EstimateLineItem has onDelete: Cascade so children go automatically.
  const result = await prisma.estimate.deleteMany({
    where: { id: eid, site: { userId: user.id } },
  });
  if (result.count === 0) return NextResponse.json({ error: ESTIMATE_NOT_FOUND }, { status: 404 });
  // 보관한 발송 PDF 도 정리 (best-effort — 실패해도 삭제 응답은 성공).
  await removeForEstimates(user.id, [eid]);
  return NextResponse.json({ ok: true });
}
