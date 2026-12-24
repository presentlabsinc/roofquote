import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUserAndSettings } from "@/lib/auth";
import { isCompanyNameFilled } from "@/lib/company";
import { PRESET_CHANGED, SCREEN_OUTDATED } from "@/lib/messages";
import { PRESET_EXCLUDE } from "@/lib/presets";
import { SettingsInputError, mergeMapChanges, sanitizeSettingsData } from "@/lib/settings-input";
import { lockSettings } from "@/lib/settings-lock";

/**
 * POST /api/settings — 설정 저장. 본문은 스키마 기준으로 검증·정리한다 (lib/settings-input).
 *
 * activePresetId 는 `null`(활성 해제)만 받는다 — '공장 기본값' 불러와 저장했을 때 서버의 활성
 * 프리셋이 남아 있으면 다음 [저장]이 그 프리셋을 공장값으로 덮어썼다 (2026-09-28 수정).
 * 특정 프리셋 활성화는 /api/presets/[id] 의 activate 로만.
 *
 * 설정 화면은 **바꾼 칸만** 보낸다 (2026-12-25 — lib/settings-diff). 단가 맵은 바꾼 항목만 `mapChanges` 로.
 * `basePresetId` = 그 화면이 알고 있는 활성 프리셋. 서버와 다르면(다른 화면에서 단가표를 바꿈) 저장하지 않는다 —
 * 이어지는 프리셋 덮어쓰기가 '표준'에 '겨울' 단가를 넣게 된다.
 */
export async function POST(req: Request) {
  const { user } = await requireUserAndSettings();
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
  if (typeof raw === "object" && raw !== null && (raw as Record<string, unknown>).activePresetId === null) {
    data.activePresetId = null;
  }
  if (typeof data.companyName === "string" && !isCompanyNameFilled(data.companyName)) {
    return NextResponse.json({ error: "회사명을 입력해 주세요" }, { status: 400 });
  }

  const body = raw as Record<string, unknown>;
  const fromSettingsScreen = "basePresetId" in body;
  // 배포 전에 열어 둔 설정 화면은 모든 단가를 통째로 보낸다 — 옛 단가로 되돌리지 않게 거절.
  if (!fromSettingsScreen && Object.keys(data).some((k) => !PRESET_EXCLUDE.has(k))) {
    return NextResponse.json({ error: SCREEN_OUTDATED, code: "settings_stale" }, { status: 409 });
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (fromSettingsScreen) {
      // 겹친 저장은 줄을 세운다 — 앞 저장이 끝난 값 위에 이번에 바꾼 칸을 얹는다.
      const current = await lockSettings(tx, user.id);
      if (current.activePresetId !== (body.basePresetId ?? null)) return null;
      Object.assign(data, mergeMapChanges(current, body.mapChanges));
    }
    return tx.pricingSettings.update({ where: { userId: user.id }, data });
  });
  if (!updated) return NextResponse.json({ error: PRESET_CHANGED, code: "settings_stale" }, { status: 409 });
  // 직인 이전 파일은 지우지 않는다 — 과거 견적이 sealImageUrlSnapshot 으로 그 파일을
  // 가리키므로, 지우면 이미 발송한 견적서의 직인이 사라진다 (불변식 #2).
  return NextResponse.json(updated);
}
