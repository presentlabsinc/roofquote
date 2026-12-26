import "server-only";
import { NextResponse } from "next/server";
import type { Prisma, PricingSettings } from "@prisma/client";
import { FACTORY_DEFAULTS } from "./defaults";
import { PRESET_NOT_FOUND } from "./messages";
import { autoPresetName, newPresetNameProblem, presetNameProblem } from "./preset-name";
import { applyPresetSnapshot, extractPresetSnapshot } from "./presets";
import { boxChanges, isAppDefault, LIST_BOXES } from "./setting-boxes";
import { SettingsInputError, sanitizeSettingsData } from "./settings-input";

/**
 * 단가표(PricingPreset) 저장 규칙 — 설정 저장·단가표 쓰기가 같이 쓴다 (2026-12-26).
 * 모두 설정 행을 잠근 트랜잭션(`changeSettings` — lib/settings-request) 안에서 부른다: 지금 단가와 단가표가 따로 저장돼 어긋나지 않게.
 */

/** 트랜잭션을 되돌리고 그대로 응답할 오류. `code: settings_stale` 이면 화면이 [새로고침]을 붙인다. */
export class PriceListError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409, readonly code?: "settings_stale") {
    super(message);
  }
}
export const staleList = (message: string) => new PriceListError(message, 409, "settings_stale");
/** 다른 화면에서 지운 단가표 — 이 화면의 목록에는 남아 있으니 [새로고침]을 붙인다. */
export const listNotFound = () => new PriceListError(PRESET_NOT_FOUND, 404, "settings_stale");

/** 위 오류와 설정 입력 오류를 응답으로. 다른 오류는 다시 던진다. */
export function priceListErrorResponse(e: unknown): NextResponse {
  if (e instanceof PriceListError) return NextResponse.json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, { status: e.status });
  if (e instanceof SettingsInputError) return NextResponse.json({ error: e.message }, { status: 400 });
  throw e;
}

/**
 * 단가표에 담긴 단가 — 쓸 때·되돌릴 때·화면에서 비교할 때 모두 이 값. 빈 칸(나중에 생긴 컬럼)과 못 쓰는 값(검증이 없던 때 저장된
 * 인원 0 등)은 앱 기본값으로 채운다. 못 쓰는 값을 버리기만 하면 그 칸에 **앞 단가표의 값**이 남고, 다음에 바꿀 때 이 단가표에 저장됐다.
 */
export function pricesOf(snapshot: unknown): Record<string, unknown> {
  return { ...FACTORY_DEFAULTS, ...sanitizeSettingsData(applyPresetSnapshot(snapshot), { lenient: true }) };
}

/**
 * 지금 단가가 단가표에 저장된 값과 같은가 — 화면이 '고침'을 세는 것과 같은 칸으로 비교한다. 저장된 모양으로 비교하면 앱 기본값을 직접 친
 * 칸(유효폭 700)을 바뀐 것으로 봐서, 계좌만 고친 저장이 단가표를 다시 쓰고 앞 저장의 되돌리기를 지웠다.
 */
export function samePrices(settings: PricingSettings, snapshot: unknown): boolean {
  return boxChanges(pricesOf(extractPresetSnapshot(settings)), pricesOf(snapshot), LIST_BOXES).length === 0;
}

/** 화면이 아는 단가표 하나 — `canUndo` 는 마지막 저장 전 값으로 되돌릴 수 있는가. */
export type PriceList = { id: string; name: string; savedAt: string; canUndo: boolean; prices: Record<string, unknown> };
/**
 * 설정 화면이 아는 서버의 전부. 설정·단가표 API 는 무엇을 하든 이걸 통째로 돌려준다 — 바뀐 조각만 돌려주면 화면이 끼워 맞추다
 * 어긋났다 (지운 단가표가 다시 나타나고, 복사한 단가표의 단가가 서버와 달랐다).
 */
export type SettingsState = PricingSettings & { lists: PriceList[] };

type Preset = { id: string; name: string; updatedAt: Date; snapshotJson: unknown; prevSnapshotJson: unknown };
export function stateOf(settings: PricingSettings, presets: Preset[]): SettingsState {
  return {
    ...settings,
    recentRequests: [], // 화면은 쓰지 않는다
    lists: presets.map((p) => ({
      id: p.id, name: p.name, savedAt: p.updatedAt.toISOString(),
      // 쓰는 단가표가 지금 단가와 다르면(2026-12-26 전에 저장이 반만 된 것) 되돌리지 않는다.
      canUndo: p.prevSnapshotJson !== null && (p.id !== settings.activePresetId || samePrices(settings, p.snapshotJson)),
      prices: pricesOf(p.snapshotJson),
    })),
  };
}
const presetsOf = (tx: Prisma.TransactionClient, userId: string) => tx.pricingPreset.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

/** 처리한 요청을 이만큼만 기억한다 — 폰의 응답이 끊긴 사이 PC 에서 여러 번 저장해도 남아 있게. */
const REMEMBERED_REQUESTS = 50;

/** 지금 상태 — `settings` 는 방금 잠그고 읽은 행. */
export async function readState(tx: Prisma.TransactionClient, settings: PricingSettings): Promise<SettingsState> {
  return stateOf(settings, await presetsOf(tx, settings.userId));
}
/**
 * 무언가 바꾼 뒤의 상태. 이름·복사·지우기까지 바꿀 때마다 설정 행의 `updatedAt` 이 커진다 — 화면이 옛 상태로 새 상태를 덮지 않게.
 * `before` 는 바꾸기 전에 잠그고 읽은 행, `request` 는 적어 둘 요청 번호. 라우트는 직접 부르지 말고 `changeSettings` 로 (lib/settings-request).
 */
export async function changedState(tx: Prisma.TransactionClient, before: PricingSettings, request?: string): Promise<SettingsState> {
  const updatedAt = new Date(Math.max(Date.now(), before.updatedAt.getTime() + 1));
  const recentRequests = request ? [...before.recentRequests, request].slice(-REMEMBERED_REQUESTS) : before.recentRequests;
  return readState(tx, await tx.pricingSettings.update({ where: { userId: before.userId }, data: { updatedAt, recentRequests } }));
}

/** 이름 바꾸기 — 저장 시각은 그대로 둔다: '마지막 저장'과 되돌리기가 이 시각을 본다. */
export async function renameList(tx: Prisma.TransactionClient, list: { id: string; userId: string; updatedAt: Date }, name: string) {
  const others = await tx.pricingPreset.findMany({ where: { userId: list.userId, NOT: { id: list.id } }, select: { name: true } });
  const problem = presetNameProblem(name, others);
  if (problem) throw new PriceListError(problem, 400);
  return tx.pricingPreset.update({ where: { id: list.id }, data: { name, updatedAt: list.updatedAt } });
}

type NewList = { name?: string; id?: string | null };

/**
 * 지금 단가를 새 단가표로 만들어 쓴다. 이름이 없으면 '내 단가표' (있으면 '내 단가표 2'). 못 쓰는 이름이면 아무것도 저장하지 않는다.
 * `id` = 요청 번호 — 화면이 어느 단가표가 생겼는지 안다 (lib/settings-request).
 */
export async function createList(tx: Prisma.TransactionClient, settings: PricingSettings, wanted: NewList = {}): Promise<void> {
  const existing = await tx.pricingPreset.findMany({ where: { userId: settings.userId }, select: { name: true } });
  const name = wanted.name ?? autoPresetName(existing);
  const problem = newPresetNameProblem(name, existing);
  if (problem) throw new PriceListError(problem, 400);
  const list = await tx.pricingPreset.create({
    data: { ...(wanted.id ? { id: wanted.id } : {}), userId: settings.userId, name, snapshotJson: extractPresetSnapshot(settings) as object },
  });
  await tx.pricingSettings.update({ where: { userId: settings.userId }, data: { activePresetId: list.id } });
}

/**
 * 지금 단가를 **쓰고 있는 단가표에** 담는다 (직전 값은 되돌리기용으로 보관). 이름 없는 단가면 '내 단가표'를 만들어 담고,
 * 앱 기본값 그대로면 만들 것이 없다 — 단가를 바꾸거나 다른 단가표로 넘어갈 때 쓰던 단가가 사라지지 않는다.
 */
export async function storeInList(tx: Prisma.TransactionClient, settings: PricingSettings, wanted?: NewList): Promise<void> {
  const now = settings.activePresetId
    ? await tx.pricingPreset.findFirst({ where: { id: settings.activePresetId, userId: settings.userId } })
    : null;
  if (!now) {
    if (!isAppDefault(settings)) await createList(tx, settings, wanted);
    return;
  }
  // 단가가 그대로인 저장(계좌만 고침 등)은 앞 저장의 되돌리기를 살려 둔다.
  if (samePrices(settings, now.snapshotJson)) return;
  await tx.pricingPreset.update({
    where: { id: now.id },
    data: { prevSnapshotJson: now.snapshotJson as object, snapshotJson: extractPresetSnapshot(settings) as object },
  });
}
