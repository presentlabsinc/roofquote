import "server-only";
import { prisma } from "./prisma";
import { siteText } from "./site-input";
import { supabaseAdmin } from "./supabase-server";
import { PHOTO_BUCKET } from "./supabase";

/**
 * 스토리지 헬퍼 (서버 전용) — 사진·직인 업로드 파일의 경로 해석과 정리.
 *
 * 경로 규칙 (2026-09-28~): `<userId>/<uuid>.<ext>` — 사용자별 폴더.
 * 정리(삭제)는 **본인 폴더(`<userId>/`) 파일만** 한다. 사진 배열은 사용자가 PATCH 로
 * 임의 URL 을 넣을 수 있으므로, 폴더 확인 없이 지우면 남의 파일을 지울 수 있다.
 * 이전 규칙(루트의 `<uuid>.<ext>`)으로 올라간 구 파일은 소유를 증명할 수 없어 지우지 않는다.
 */

const PUBLIC_PREFIX = `/storage/v1/object/public/${PHOTO_BUCKET}/`;

/** 우리 버킷의 public URL 이면 버킷 내 경로를, 아니면 null. */
export function storagePathFromPublicUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const ours = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!);
    if (u.host !== ours.host || !u.pathname.startsWith(PUBLIC_PREFIX)) return null;
    const path = decodeURIComponent(u.pathname.slice(PUBLIC_PREFIX.length));
    if (!path || path.includes("..")) return null;
    return path;
  } catch {
    return null;
  }
}

/** 이 사용자 폴더의 파일인지. */
export function isOwnedPath(userId: string, path: string | null): path is string {
  return !!path && path.startsWith(`${userId}/`);
}

/**
 * 사용자 본인 폴더에 있는 파일만 삭제 (best-effort — 실패해도 호출자 흐름은 계속).
 * 사진 삭제·현장 삭제·직인 교체 후 공개 URL 로 영구히 남던 문제(고객 집 사진) 해결.
 */
export async function removeOwnedObjects(userId: string, urls: string[]): Promise<void> {
  const paths = urls
    .map(storagePathFromPublicUrl)
    .filter((p): p is string => isOwnedPath(userId, p));
  if (paths.length === 0) return;
  try {
    const { error } = await supabaseAdmin().storage.from(PHOTO_BUCKET).remove(paths);
    if (error) console.error("[storage] remove failed", error.message);
  } catch (e) {
    console.error("[storage] remove threw", e);
  }
}

/**
 * 현장에서 뺀 사진의 파일 정리 — **다른 현장이 아직 쓰는 파일은 남긴다** (2026-12-25). 등록이 두 번 된 현장은 같은
 * 파일을 가리켜서, 겹친 하나를 지우면 남은 현장의 사진이 사라졌다. DB 저장이 끝난 뒤에 부를 것 (뺀 결과를 보고 판단).
 * 확인하지 못하면 지우지 않는다 — 남은 파일은 해가 없지만 지운 사진은 되살릴 수 없다.
 */
export async function removeUnusedPhotos(userId: string, urls: string[]): Promise<void> {
  if (urls.length === 0) return;
  let used: Set<unknown>;
  try {
    const sites = await prisma.site.findMany({
      where: { userId, OR: urls.map((url) => ({ photos: { array_contains: [{ url }] } })) },
      select: { photos: true },
    });
    used = new Set(sites.flatMap((s) => (Array.isArray(s.photos) ? (s.photos as { url?: unknown }[]).map((p) => p?.url) : [])));
  } catch (e) {
    console.error("[storage] shared photo check failed — files kept", e);
    return;
  }
  await removeOwnedObjects(userId, urls.filter((u) => !used.has(u)));
}

/**
 * 현장 사진 배열 검증 — https URL 만, 최대 100장. 메모 길이는 siteTextProblem (lib/site-input) 이 먼저 본다.
 * 우리 버킷으로 한정하지 않는 이유: 2026-05-23 이전(뭄바이 프로젝트) 사진 URL 이 남아 있을 수
 * 있어, 한정하면 다음 저장 때 조용히 사라진다. 삭제는 removeOwnedObjects 가 본인 폴더만 하므로 안전.
 */
export const MAX_SITE_PHOTOS = 100;
type SitePhoto = { url: string; memo?: string };
export function parsePhotos(v: unknown): SitePhoto[] | null {
  if (!Array.isArray(v) || v.length > MAX_SITE_PHOTOS) return null;
  const out: { url: string; memo?: string }[] = [];
  for (const p of v.slice(0, 100)) {
    if (typeof p !== "object" || p === null) continue;
    const url = (p as { url?: unknown }).url;
    const memo = siteText((p as { memo?: unknown }).memo);
    if (typeof url !== "string" || !url.startsWith("https://") || url.length > 1000) continue;
    out.push({ url, ...(memo ? { memo } : {}) });
  }
  return out;
}

/**
 * 같은 등록을 다시 보냈을 때의 사진 — 폼의 지금 목록(그사이 고친 메모 포함)에, 저장돼 있지만 폼이 모르는 사진을 더한다.
 * 사진을 말없이 빼지 않는다. 100장을 넘으면 null.
 */
export function mergeResubmittedPhotos(current: unknown, submitted: SitePhoto[]): SitePhoto[] | null {
  const known = new Set(submitted.map((p) => p.url));
  const stored = Array.isArray(current) ? (current as SitePhoto[]) : [];
  const photos = [...submitted, ...stored.filter((p) => !known.has(p?.url))];
  return photos.length > MAX_SITE_PHOTOS ? null : photos;
}

/**
 * **지금 저장된** 목록에 사진을 더하거나 뺀다 (2026-12-25). 화면이 기억하던 목록으로 통째로 바꾸면, 그새 다른
 * 화면이나 늦게 끝난 업로드가 넣은 사진이 목록에서 빠지고 파일까지 지워졌다. 100장을 넘으면 null.
 * `removed` = 실제로 목록에서 빠진 주소 — 이것만 스토리지에서 지운다.
 */
export function changePhotos(
  current: unknown,
  { add = [], removeUrl = null }: { add?: SitePhoto[]; removeUrl?: string | null },
): { photos: SitePhoto[]; removed: string[] } | null {
  const before = Array.isArray(current) ? (current as SitePhoto[]) : [];
  const kept = before.filter((p) => p?.url !== removeUrl);
  const known = new Set(kept.map((p) => p?.url));
  const photos = [...kept, ...add.filter((p) => !known.has(p.url))];
  if (add.length > 0 && photos.length > MAX_SITE_PHOTOS) return null;
  return { photos, removed: removeUrl !== null && kept.length < before.length ? [removeUrl] : [] };
}
