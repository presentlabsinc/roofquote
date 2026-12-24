import { NextResponse } from "next/server";
import { Prisma, type PricingSettings } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUserAndSettings } from "@/lib/auth";
import { PRESET_CHANGED, PRESET_CHANGED_LOAD, PRESET_NOT_FOUND, UNDO_OUTDATED } from "@/lib/messages";
import { extractPresetSnapshot, applyPresetSnapshot } from "@/lib/presets";
import { changedEntries } from "@/lib/settings-diff";
import { sanitizeSettingsData } from "@/lib/settings-input";
import { lockSettings } from "@/lib/settings-lock";

const MAX_PRESET_NAME = 30;

/** 지금 단가가 단가표에 저장된 값과 같은가. */
const sameAsSaved = (settings: PricingSettings, snapshot: unknown) =>
  Object.keys(changedEntries(extractPresetSnapshot(settings), snapshot as Record<string, unknown>)).length === 0;

/**
 * PATCH /api/presets/[id] — dispatch on action:
 *   { action: "activate", basePresetId } → 프리셋 값을 현재 설정(PricingSettings)에 복사 + 활성 지정. 화면이 아는 활성
 *                                 프리셋이 서버와 다르면 409 (다른 화면에서 이름 없이 저장한 단가가 확인 없이 사라졌다)
 *   { action: "overwrite" }     → 현재 설정을 이 프리셋에 덮어씀 (저장). 직전 값을 prevSnapshotJson 에 보관.
 *                                 활성 프리셋일 때만 (그새 다른 단가표로 바뀌었으면 409). 저장 시각 `savedAt` 을 돌려준다.
 *                                 단가가 그대로면 아무것도 안 바꾸고 canUndo: false (앞 저장의 되돌리기를 살려 둔다)
 *   { action: "undo", savedAt } → 그 덮어쓰기 되돌리기 — 프리셋과 현재 설정 모두 이전 값으로 (1단계).
 *                                 그 뒤에 다른 화면에서 또 저장했으면 409 (그 새 단가까지 옛 값으로 돌아갔다)
 *   { action: "rename", name }  → 이름 변경
 * 소유권은 userId 필터로 보장.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireUserAndSettings();
  const { id } = await params;
  let body: { action?: unknown; name?: unknown; savedAt?: unknown; basePresetId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }

  const preset = await prisma.pricingPreset.findFirst({ where: { id, userId: user.id } });
  if (!preset) return NextResponse.json({ error: PRESET_NOT_FOUND }, { status: 404 });

  if (body.action === "activate") {
    // 프리셋 → 현재 설정. 스냅샷에 없는 필드는 공장 기본값으로 채우고(applyPresetSnapshot),
    // 없어진 컬럼·잘못된 값은 조용히 버린다(lenient) — 옛 프리셋도 항상 불러올 수 있게.
    const data = sanitizeSettingsData(applyPresetSnapshot(preset.snapshotJson), { lenient: true });
    const loaded = await prisma.$transaction(async (tx) => {
      const settings = await lockSettings(tx, user.id);
      if (settings.activePresetId !== (body.basePresetId ?? null)) return false;
      await tx.pricingSettings.update({ where: { userId: user.id }, data: { ...data, activePresetId: preset.id } });
      return true;
    });
    if (!loaded) return NextResponse.json({ error: PRESET_CHANGED_LOAD, code: "settings_stale" }, { status: 409 });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "overwrite") {
    const updated = await prisma.$transaction(async (tx) => {
      const settings = await lockSettings(tx, user.id);
      if (settings.activePresetId !== preset.id) return null;
      const now = await tx.pricingPreset.findUniqueOrThrow({ where: { id: preset.id } });
      if (sameAsSaved(settings, now.snapshotJson)) return { ...now, canUndo: false };
      const saved = await tx.pricingPreset.update({
        where: { id: preset.id },
        data: { prevSnapshotJson: now.snapshotJson as object, snapshotJson: extractPresetSnapshot(settings) as object },
      });
      return { ...saved, canUndo: true };
    });
    if (!updated) return NextResponse.json({ error: PRESET_CHANGED, code: "settings_stale" }, { status: 409 });
    return NextResponse.json({ id: updated.id, name: updated.name, canUndo: updated.canUndo, savedAt: updated.updatedAt });
  }

  if (body.action === "undo") {
    if (preset.prevSnapshotJson === null) {
      return NextResponse.json({ error: "되돌릴 이전 저장이 없습니다." }, { status: 409 });
    }
    const undone = await prisma.$transaction(async (tx) => {
      const settings = await lockSettings(tx, user.id);
      const now = await tx.pricingPreset.findUniqueOrThrow({ where: { id: preset.id } });
      if (settings.activePresetId !== preset.id || now.prevSnapshotJson === null || now.updatedAt.toISOString() !== body.savedAt) return false;
      // 다른 화면의 저장이 설정에만 들어가고 단가표 갱신은 실패했을 수도 있다.
      if (!sameAsSaved(settings, now.snapshotJson)) return false;
      const prev = now.prevSnapshotJson;
      await tx.pricingPreset.update({ where: { id: preset.id }, data: { snapshotJson: prev as object, prevSnapshotJson: Prisma.DbNull } });
      await tx.pricingSettings.update({
        where: { userId: user.id },
        data: sanitizeSettingsData(applyPresetSnapshot(prev), { lenient: true }),
      });
      return true;
    });
    if (!undone) return NextResponse.json({ error: UNDO_OUTDATED, code: "settings_stale" }, { status: 409 });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "rename") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return NextResponse.json({ error: "이름을 입력해 주세요." }, { status: 400 });
    if (name.length > MAX_PRESET_NAME) return NextResponse.json({ error: `이름은 ${MAX_PRESET_NAME}자 이하로 해 주세요.` }, { status: 400 });
    const dup = await prisma.pricingPreset.findFirst({ where: { userId: user.id, name, NOT: { id: preset.id } } });
    if (dup) return NextResponse.json({ error: "같은 이름의 프리셋이 이미 있습니다." }, { status: 409 });
    const updated = await prisma.pricingPreset.update({ where: { id: preset.id }, data: { name } });
    return NextResponse.json({ id: updated.id, name: updated.name });
  }

  return NextResponse.json({ error: "알 수 없는 요청입니다" }, { status: 400 });
}

/** DELETE /api/presets/[id] — 프리셋 삭제. 활성이었으면 activePresetId 해제. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, settings } = await requireUserAndSettings();
  const { id } = await params;

  const deleted = await prisma.pricingPreset.deleteMany({ where: { id, userId: user.id } });
  if (deleted.count === 0) return NextResponse.json({ error: PRESET_NOT_FOUND }, { status: 404 });

  if (settings.activePresetId === id) {
    await prisma.pricingSettings.update({
      where: { userId: user.id },
      data: { activePresetId: null },
    });
  }
  return NextResponse.json({ ok: true });
}
