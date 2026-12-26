import { NextResponse } from "next/server";
import { requireUserAndSettings } from "@/lib/auth";
import { isCompanyNameFilled } from "@/lib/company";
import { PRESET_CHANGED, SCREEN_OUTDATED } from "@/lib/messages";
import { PRESET_EXCLUDE, extractPresetSnapshot } from "@/lib/presets";
import { createList, priceListErrorResponse, samePrices, staleList, storeInList } from "@/lib/price-list";
import { SettingsInputError, mergeMapChanges, sanitizeSettingsData } from "@/lib/settings-input";
import { numberBeforeStart } from "@/lib/estimate-create";
import { changeSettings } from "@/lib/settings-request";

/**
 * POST /api/settings — 설정 저장. 본문은 스키마 기준으로 검증·정리한다 (lib/settings-input).
 *
 * 설정 화면은 **바꾼 칸만** 보낸다 (2026-12-25 — lib/settings-diff). 단가 맵은 바꾼 항목만 `mapChanges` 로.
 * `basePresetId` = 그 화면이 알고 있는, 쓰는 단가표. 서버와 다르면(다른 화면에서 단가표를 바꿈) 저장하지 않는다 —
 * '표준'에 '겨울' 단가가 들어간다.
 *
 * 단가표에도 **같은 트랜잭션에서** 담는다 (2026-12-26 — 이전엔 요청이 둘이라 설정만 바뀌고 단가표는 옛 값으로 남을 수 있었다):
 *   `saveList: true`      → 쓰는 단가표에. 앱 기본값에서 단가를 고쳤으면 '내 단가표'를 만들어서 (lib/price-list)
 *   `saveList: { name? }` → 새 단가표로 만들어 쓴다. 못 쓰는 이름이면 단가도 그대로 둔다
 * 응답 = 저장된 뒤의 설정과 단가표 전부 (lib/price-list SettingsState — 단가표 API 들도 같다).
 */
export async function POST(req: Request) {
  const { user, settings } = await requireUserAndSettings();
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }

  let data: Record<string, unknown>;
  try {
    data = sanitizeSettingsData(raw);
  } catch (e) {
    if (e instanceof SettingsInputError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
  const body = raw as Record<string, unknown>;
  const fromSettingsScreen = "basePresetId" in body;
  if (typeof data.companyName === "string" && !isCompanyNameFilled(data.companyName)) {
    // 회사명이 아직 없는 계정의 설정 화면 — 칸에 남은 빈칸 하나가 단가 저장을 막지 않게, 없던 그대로 둔다.
    if (!fromSettingsScreen || isCompanyNameFilled(settings.companyName)) {
      return NextResponse.json({ error: "회사명을 입력해 주세요" }, { status: 400 });
    }
    delete data.companyName;
  }
  const newList = typeof body.saveList === "object" ? (body.saveList as { name?: unknown } | null) : null;
  // 배포 전에 열어 둔 설정 화면 — 모든 단가를 통째로 보내거나(옛 단가로 되돌아간다), 단가표를 따로 저장한다.
  if (fromSettingsScreen ? !body.saveList : Object.keys(data).some((k) => !PRESET_EXCLUDE.has(k))) {
    return NextResponse.json({ error: SCREEN_OUTDATED, code: "settings_stale" }, { status: 409 });
  }

  try {
    const saved = await changeSettings(req, user.id, async (tx, current, id) => {
      if (fromSettingsScreen) {
        if (current.activePresetId !== (body.basePresetId ?? null)) throw staleList(PRESET_CHANGED);
        Object.assign(data, mergeMapChanges(current, body.mapChanges));
      }
      // 잘못 넣은 시작값(1000)을 100 으로 낮추면 100 부터 다시.
      if (typeof data.estimateNumberStart === "number" && data.estimateNumberStart < current.estimateNumberStart) {
        data.lastEstimateNumber = await numberBeforeStart(tx, current);
      }
      const updated = await tx.pricingSettings.update({ where: { userId: user.id }, data });
      if (newList) await createList(tx, updated, { name: newList.name === undefined ? undefined : String(newList.name ?? "").trim(), id });
      // 앱 기본값에서 회사 정보만 고친 저장으로 단가표를 만들지 않는다.
      else if (fromSettingsScreen && (current.activePresetId || !samePrices(updated, extractPresetSnapshot(current)))) {
        await storeInList(tx, updated, { id });
      }
    });
    // 직인 이전 파일은 지우지 않는다 — 과거 견적이 sealImageUrlSnapshot 으로 그 파일을
    // 가리키므로, 지우면 이미 발송한 견적서의 직인이 사라진다 (불변식 #2).
    return NextResponse.json(saved);
  } catch (e) {
    return priceListErrorResponse(e); // mapChanges 의 잘못된 값도 여기로
  }
}
