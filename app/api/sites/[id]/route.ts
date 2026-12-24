import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { SCREEN_OUTDATED, SITE_NOT_FOUND } from "@/lib/messages";
import { changePhotos, parsePhotos, removeOwnedObjects } from "@/lib/storage";
import { removeForEstimates } from "@/lib/sent-pdf";

/**
 * Site ownership note: we always look up `findFirst({ id, userId })` (not
 * findUnique by id) so requests for someone else's site return 404 — never
 * leak existence. PATCH/DELETE also re-check ownership before mutating.
 */

const TOO_MANY_PHOTOS = "사진은 현장당 100장까지 저장할 수 있습니다";

function photoUrls(photos: unknown): string[] {
  return Array.isArray(photos)
    ? photos.map((p) => (p && typeof p === "object" ? (p as { url?: unknown }).url : null)).filter((u): u is string => typeof u === "string")
    : [];
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }

  // Whitelist editable fields — never trust the body for userId/id etc.
  const data: Record<string, unknown> = {};
  if (typeof body.customerName === "string") {
    const v = body.customerName.trim().slice(0, 100);
    if (!v) return NextResponse.json({ error: "고객명을 입력해 주세요" }, { status: 400 });
    data.customerName = v;
  }
  if ("customerPhone" in body) data.customerPhone = typeof body.customerPhone === "string" && body.customerPhone.trim() ? body.customerPhone.trim().slice(0, 40) : null;
  if (typeof body.siteAddress === "string") {
    const v = body.siteAddress.trim().slice(0, 300);
    if (!v) return NextResponse.json({ error: "주소를 입력해 주세요" }, { status: 400 });
    data.siteAddress = v;
  }
  if ("generalMemo" in body) data.generalMemo = typeof body.generalMemo === "string" && body.generalMemo.trim() ? body.generalMemo.slice(0, 2000) : null;
  // 사진은 바뀐 것만 받는다 — 목록을 통째로 받으면 그새 추가된 사진이 지워진다. 배포 전에 열어 둔 화면은 거절.
  if ("photos" in body) return NextResponse.json({ error: SCREEN_OUTDATED }, { status: 409 });
  const add = "addPhotos" in body ? parsePhotos(body.addPhotos) : [];
  if (add === null) return NextResponse.json({ error: TOO_MANY_PHOTOS }, { status: 400 });
  const removeUrl = typeof body.removePhotoUrl === "string" ? body.removePhotoUrl : null;
  const photosChange = add.length > 0 || removeUrl !== null;
  if (Object.keys(data).length === 0 && !photosChange) {
    return NextResponse.json({ error: "바꿀 내용이 없습니다" }, { status: 400 });
  }

  const result = await prisma.$transaction(async (tx) => {
    // 겹친 요청은 줄을 세운다 — 앞 요청이 저장한 목록을 읽고 나서 바꾼다.
    if (photosChange) await tx.$queryRaw`SELECT "id" FROM "Site" WHERE "id" = ${id} AND "userId" = ${user.id} FOR UPDATE`;
    const current = await tx.site.findFirst({ where: { id, userId: user.id } });
    if (!current) return "not_found";
    const change = photosChange ? changePhotos(current.photos, { add, removeUrl }) : { photos: null, removed: [] };
    if (!change) return "too_many";
    // updateMany scoped to id+userId is atomic — returns 0 affected if not owned.
    const { count } = await tx.site.updateMany({
      where: { id, userId: user.id },
      data: { ...data, ...(change.photos ? { photos: change.photos } : {}) },
    });
    if (count === 0) return "not_found";
    return { site: await tx.site.findFirst({ where: { id, userId: user.id } }), removed: change.removed };
  });
  if (result === "not_found") return NextResponse.json({ error: SITE_NOT_FOUND }, { status: 404 });
  if (result === "too_many") return NextResponse.json({ error: TOO_MANY_PHOTOS }, { status: 400 });
  // 뺀 사진은 스토리지에서도 삭제 (공개 URL 로 영구 잔존하던 문제) — 저장이 끝난 뒤에.
  if (result.removed.length) await removeOwnedObjects(user.id, result.removed);
  return NextResponse.json(result.site);
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const current = await prisma.site.findFirst({
    where: { id, userId: user.id },
    select: { photos: true, estimates: { select: { id: true } } },
  });
  if (!current) return NextResponse.json({ error: SITE_NOT_FOUND }, { status: 404 });
  // Estimate 는 onDelete: Cascade (2026-09-28) — 현장과 함께 견적·라인도 삭제.
  const result = await prisma.site.deleteMany({ where: { id, userId: user.id } });
  if (result.count === 0) return NextResponse.json({ error: SITE_NOT_FOUND }, { status: 404 });
  // 사진과 보관한 발송 PDF 정리 (둘 다 best-effort).
  await Promise.all([
    removeOwnedObjects(user.id, photoUrls(current.photos)),
    removeForEstimates(user.id, current.estimates.map((e) => e.id)),
  ]);
  return NextResponse.json({ ok: true });
}
