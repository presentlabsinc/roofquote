import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireUserAndSettings } from "@/lib/auth";
import { PRESET_IN_USE, SCREEN_OUTDATED, UNDO_DONE, UNDO_OUTDATED } from "@/lib/messages";
import { listNotFound, priceListErrorResponse, pricesOf, renameList, samePrices, staleList } from "@/lib/price-list";
import { changeSettings } from "@/lib/settings-request";

/**
 * PATCH /api/presets/[id] — dispatch on action:
 *   { action: "undo", savedAt } → 마지막 저장 전으로 — 단가표와 지금 단가 모두 (1단계). 쓰는 단가표일 때만.
 *                                 그 뒤에 다른 화면에서 또 저장했으면 409 (그 새 단가까지 옛 값으로 돌아갔다).
 *   { action: "rename", name }  → 이름 변경
 * 응답 = 바뀐 뒤의 설정과 단가표 전부. 단가를 담는 건 POST /api/settings, 다른 단가표를 쓰는 건 POST /api/presets/use. 소유권은 userId 필터로 보장.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireUserAndSettings();
  const { id } = await params;
  let body: { action?: unknown; name?: unknown; savedAt?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }
  if (body?.action !== "undo" && body?.action !== "rename") {
    // 배포 전에 열어 둔 설정 화면의 '불러오기' 등.
    return NextResponse.json({ error: SCREEN_OUTDATED, code: "settings_stale" }, { status: 409 });
  }

  try {
    const state = await changeSettings(req, user.id, async (tx, settings) => {
      const now = await tx.pricingPreset.findFirst({ where: { id, userId: user.id } });
      if (!now) throw listNotFound();

      if (body.action === "rename") {
        await renameList(tx, now, typeof body.name === "string" ? body.name.trim() : "");
        return;
      }

      if (now.prevSnapshotJson === null) throw staleList(UNDO_DONE);
      // 지금 단가가 단가표와 다르면 — 단가표 저장이 실패하던 때(2026-12-26 전)의 설정이 남아 있을 수 있다.
      if (settings.activePresetId !== id || now.updatedAt.toISOString() !== body.savedAt || !samePrices(settings, now.snapshotJson)) {
        throw staleList(UNDO_OUTDATED);
      }
      const prev = now.prevSnapshotJson;
      await tx.pricingPreset.update({ where: { id }, data: { snapshotJson: prev as object, prevSnapshotJson: Prisma.DbNull } });
      await tx.pricingSettings.update({ where: { userId: user.id }, data: pricesOf(prev) });
    });
    return NextResponse.json(state);
  } catch (e) {
    return priceListErrorResponse(e);
  }
}

/** DELETE /api/presets/[id] — 단가표 삭제. 쓰고 있는 단가표는 지우지 않는다 (지금 단가가 이름을 잃는다). */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireUserAndSettings();
  const { id } = await params;
  try {
    const state = await changeSettings(req, user.id, async (tx, settings) => {
      if (settings.activePresetId === id) throw staleList(PRESET_IN_USE);
      const deleted = await tx.pricingPreset.deleteMany({ where: { id, userId: user.id } });
      if (deleted.count === 0) throw listNotFound();
    });
    return NextResponse.json(state);
  } catch (e) {
    return priceListErrorResponse(e);
  }
}
