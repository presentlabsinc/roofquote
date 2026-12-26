import { NextResponse } from "next/server";
import { requireUserAndSettings } from "@/lib/auth";
import { PRESET_CHANGED_USE } from "@/lib/messages";
import { PRESET_EXCLUDE } from "@/lib/presets";
import { listNotFound, priceListErrorResponse, pricesOf, staleList, storeInList } from "@/lib/price-list";
import { mergeMapChanges, sanitizeSettingsData } from "@/lib/settings-input";
import { changeSettings } from "@/lib/settings-request";

/**
 * POST /api/presets/use — 다른 단가표를 쓴다. body: { to, basePresetId, changes? }
 *   to            쓸 단가표 id, null = 앱 기본값
 *   basePresetId  화면이 아는, 쓰는 단가표. 서버와 다르면 409 (다른 화면에서 고른 것을 모르고 바꾸지 않게)
 *   changes       쓰던 단가표에 먼저 저장할, 아직 저장 안 한 단가 — { values, mapChanges }. 회사 정보는 받지 않는다
 *
 * 저장과 바꾸기가 한 트랜잭션이라 하나만 되는 일이 없다. 쓰던 단가는 언제나 단가표에 남는다 — 이름이 없었으면 '내 단가표'로
 * 만들어 둔다 (이전엔 "보관하려면 먼저 저장하세요" 라고 묻고 덮어썼다). 응답 = 바뀐 뒤의 설정과 단가표 전부.
 */
export async function POST(req: Request) {
  const { user } = await requireUserAndSettings();
  let body: { to?: unknown; basePresetId?: unknown; changes?: { values?: unknown; mapChanges?: unknown } | null };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }
  const to = body?.to;
  if (to !== null && typeof to !== "string") return NextResponse.json({ error: "쓸 단가표를 골라 주세요" }, { status: 400 });

  try {
    const state = await changeSettings(req, user.id, async (tx, current, id) => {
      let settings = current;
      if (settings.activePresetId !== (body.basePresetId ?? null)) throw staleList(PRESET_CHANGED_USE);
      const target = to === null ? null : await tx.pricingPreset.findFirst({ where: { id: to, userId: user.id } });
      if (to !== null && !target) throw listNotFound();

      if (body.changes) {
        const values = Object.entries(sanitizeSettingsData(body.changes.values ?? {})).filter(([k]) => !PRESET_EXCLUDE.has(k));
        settings = await tx.pricingSettings.update({
          where: { userId: user.id },
          data: { ...Object.fromEntries(values), ...mergeMapChanges(settings, body.changes.mapChanges) },
        });
      }
      await storeInList(tx, settings, { id });
      // 쓰던 단가표를 다시 고른 것이면 방금 담은 값 그대로다.
      if (!target || target.id !== settings.activePresetId) {
        await tx.pricingSettings.update({
          where: { userId: user.id },
          data: { ...pricesOf(target?.snapshotJson), activePresetId: target?.id ?? null },
        });
      }
    });
    return NextResponse.json(state);
  } catch (e) {
    return priceListErrorResponse(e);
  }
}
