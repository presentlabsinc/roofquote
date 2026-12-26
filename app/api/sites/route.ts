import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { SITE_NOT_FOUND, TOO_MANY_PHOTOS } from "@/lib/messages";
import { parseRequestId } from "@/lib/request-id";
import { siteText, siteTextProblem } from "@/lib/site-input";
import { mergeResubmittedPhotos, parsePhotos } from "@/lib/storage";
import { Prisma } from "@prisma/client";

/**
 * POST /api/sites — 현장 등록. `requestId` = 등록 화면이 한 번 열릴 때 만든 uuid 이고 현장 id 가 된다.
 * 저장은 됐는데 응답이 끊겨 사용자가 다시 누르면 같은 현장을 돌려준다 (2026-12-25 — 같은 사진을 가리키는 현장이
 * 두 개 생기고, 겹친 하나를 지우면 남은 현장의 사진 파일까지 사라졌다).
 */
export async function POST(req: Request) {
  const user = await requireUser();
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }
  const problem = siteTextProblem(body);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const customerName = siteText(body.customerName);
  const siteAddress = siteText(body.siteAddress);
  if (!customerName || !siteAddress) {
    return NextResponse.json({ error: "고객명과 주소를 입력해 주세요" }, { status: 400 });
  }
  // 사진 100장 초과·형식 오류는 조용히 버리지 않고 거부 (업로드된 사진이 사라지지 않게).
  const photos = body.photos === undefined || body.photos === null ? [] : parsePhotos(body.photos);
  if (photos === null) {
    return NextResponse.json({ error: TOO_MANY_PHOTOS }, { status: 400 });
  }
  const requestId = parseRequestId(body.requestId);
  const data = {
    customerName,
    customerPhone: siteText(body.customerPhone),
    siteAddress,
    generalMemo: siteText(body.generalMemo),
  };
  try {
    const site = await prisma.site.create({
      data: { ...(requestId ? { id: requestId } : {}), userId: user.id, ...data, photos },
    });
    return NextResponse.json(site, { status: 201 });
  } catch (e) {
    if (!requestId || !(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") throw e;
  }

  // 이미 등록된 요청을 다시 보냈다 — 그사이 고친 내용(사진 메모까지)을 그 현장에 담는다. 저장된 사진은 빼지 않는다.
  const site = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Site" WHERE "id" = ${requestId} AND "userId" = ${user.id} FOR UPDATE`;
    const current = await tx.site.findFirst({ where: { id: requestId, userId: user.id } });
    if (!current) return null;
    const merged = mergeResubmittedPhotos(current.photos, photos);
    if (!merged) return "too_many" as const;
    await tx.site.updateMany({ where: { id: requestId, userId: user.id }, data: { ...data, photos: merged as unknown as Prisma.InputJsonValue } });
    return tx.site.findFirst({ where: { id: requestId, userId: user.id } });
  });
  if (site === "too_many") return NextResponse.json({ error: TOO_MANY_PHOTOS }, { status: 400 });
  if (!site) return NextResponse.json({ error: SITE_NOT_FOUND }, { status: 404 });
  return NextResponse.json(site);
}
