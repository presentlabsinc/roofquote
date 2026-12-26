import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUserAndSettings } from "@/lib/auth";
import { PRESET_CHANGED } from "@/lib/messages";
import { extractPresetSnapshot } from "@/lib/presets";
import { newPresetNameProblem } from "@/lib/preset-name";
import { lockSettings } from "@/lib/settings-lock";

/**
 * POST /api/presets — 현재 설정을 새 프리셋으로 저장 (다른 이름으로 저장 / 첫 저장).
 * body: { name, basePresetId }. 현재 PricingSettings 의 단가·계수를 스냅샷하고 활성으로 지정.
 * basePresetId = 방금 저장한 화면이 아는 활성 프리셋 — 그새 다른 단가표로 바뀌었으면 그 단가를 새 이름으로 담지 않는다.
 */
export async function POST(req: Request) {
  const { user } = await requireUserAndSettings();
  let body: { name?: unknown; basePresetId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }
  const name = typeof body?.name === "string" ? body.name.trim() : "";

  const preset = await prisma.$transaction(async (tx) => {
    const settings = await lockSettings(tx, user.id);
    const problem = newPresetNameProblem(name, await tx.pricingPreset.findMany({ where: { userId: user.id }, select: { name: true } }));
    if (problem) return problem;
    if (settings.activePresetId !== (body.basePresetId ?? null)) return null;
    const created = await tx.pricingPreset.create({
      data: { userId: user.id, name, snapshotJson: extractPresetSnapshot(settings) as object },
    });
    await tx.pricingSettings.update({ where: { userId: user.id }, data: { activePresetId: created.id } });
    return created;
  });
  if (typeof preset === "string") return NextResponse.json({ error: preset }, { status: 400 });
  if (!preset) return NextResponse.json({ error: PRESET_CHANGED, code: "settings_stale" }, { status: 409 });
  return NextResponse.json(preset, { status: 201 });
}
