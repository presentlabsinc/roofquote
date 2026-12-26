import { NextResponse } from "next/server";
import { requireUserAndSettings } from "@/lib/auth";
import { SCREEN_OUTDATED } from "@/lib/messages";
import { newPresetNameProblem } from "@/lib/preset-name";
import { extractPresetSnapshot } from "@/lib/presets";
import { listNotFound, PriceListError, priceListErrorResponse } from "@/lib/price-list";
import { changeSettings } from "@/lib/settings-request";

/**
 * POST /api/presets — 단가표 복사. body: { from, name }. 쓰는 단가표는 바꾸지 않는다.
 * 지금 단가를 새 단가표로 저장하는 건 POST /api/settings 의 `saveList: { name }` (고친 단가와 한 번에).
 */
export async function POST(req: Request) {
  const { user } = await requireUserAndSettings();
  let body: { from?: unknown; name?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }
  const { from } = body ?? {};
  // 배포 전에 열어 둔 설정 화면이 이름만 보내 새 단가표를 만들려 할 때.
  if (typeof from !== "string") return NextResponse.json({ error: SCREEN_OUTDATED, code: "settings_stale" }, { status: 409 });
  const name = typeof body.name === "string" ? body.name.trim() : "";

  try {
    const state = await changeSettings(req, user.id, async (tx, settings, id) => {
      const source = await tx.pricingPreset.findFirst({ where: { id: from, userId: user.id } });
      if (!source) throw listNotFound();
      const problem = newPresetNameProblem(name, await tx.pricingPreset.findMany({ where: { userId: user.id }, select: { name: true } }));
      if (problem) throw new PriceListError(problem, 400);
      // 쓰는 단가표는 지금 단가를 — 2026-12-26 전에 저장이 반만 된 단가표는 화면의 단가와 다를 수 있다.
      const snapshot = from === settings.activePresetId ? extractPresetSnapshot(settings) : source.snapshotJson;
      await tx.pricingPreset.create({ data: { ...(id ? { id } : {}), userId: user.id, name, snapshotJson: snapshot as object } });
    });
    return NextResponse.json(state, { status: 201 });
  } catch (e) {
    return priceListErrorResponse(e);
  }
}
