import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { supabaseServer } from "./supabase-server";
import { prisma } from "./prisma";
import { DEFAULT_NOTICE_TEXT, FACTORY_DEFAULTS } from "./defaults";

/**
 * Auth helpers — single source of truth for "who is the logged-in user, and
 * what's their PricingSettings row?" Every server-side caller (page, route
 * handler, server action) that needs per-user data flows through here.
 *
 * Why an auth.ts (vs. inlining at each call site): keeps the
 * "redirect to /login if not signed in" rule in one place, and gives us a
 * single hook for "create the user's PricingSettings on first sight" so we
 * never have to deal with a "user exists in auth.users but not in our schema"
 * race in callers.
 */

/** 검증된 사용자 신원 — 서명 검증을 통과한 access token claims 에서만 만든다. */
export interface AuthUser {
  id: string;
  email: string | null;
}

/**
 * 현재 요청의 사용자를 **검증된 토큰에서** 읽는다 (2026-09-28 보안 수정).
 *
 * ⚠️ `getSession().session.user` 를 쓰면 안 된다: 그 객체는 쿠키 JSON 을 서명 검증 없이
 * 그대로 돌려준다. 쿠키의 user.id 만 남의 UUID 로 바꾸면 다른 테넌트로 행세할 수 있었다
 * (proxy 는 access_token 만 검증하고, 검증된 id 를 하류로 넘기지 않음).
 *
 * `getClaims()` 는 access_token 의 서명을 검증한 뒤 claims 를 돌려준다 —
 * 비대칭 키(RS256/ES256)면 JWKS 로 로컬 검증(네트워크 0, JWKS 캐시),
 * 대칭 키(HS256)면 Auth 서버 getUser() 로 확인. 만료 토큰은 getSession 단계에서 갱신된다.
 * 신원은 오직 `claims.sub` 에서 — 쿠키의 user 객체는 신뢰하지 않는다.
 */
async function verifiedUser(): Promise<AuthUser | null> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return null;
  return { id: claims.sub, email: typeof claims.email === "string" ? claims.email : null };
}

/**
 * Return the authenticated user. If there is no verified session, redirect to
 * /login. Throws redirect — call it as the first thing in any RSC / route.
 */
export async function requireUser(redirectTo: string = "/login"): Promise<AuthUser> {
  const user = await verifiedUser();
  if (!user) {
    redirect(redirectTo);
  }
  return user;
}

/** Non-redirecting variant — returns null if not signed in. */
export async function getUser(): Promise<AuthUser | null> {
  return verifiedUser();
}

/**
 * Look up (or lazily create) the PricingSettings row for the current user.
 * On first call after signup, this writes a row populated with hard-coded
 * "blank slate" defaults — the user fills in their own company info / prices
 * via the /settings page. Returns the row.
 *
 * 단가·계수 값은 lib/defaults.ts FACTORY_DEFAULTS (설정 화면 '공장 기본값'과 같은 출처).
 */
export async function getOrCreatePricingSettings(userId: string) {
  const existing = await prisma.pricingSettings.findUnique({ where: { userId } });
  if (existing) return existing;

  // First-time user — create a default row. companyName 은 빈 칸 (NOT the email, NOT a
  // placeholder sentence — 문장을 넣어 두면 그 뒤에 이어 친 이름이 고객 PDF 에 같이 찍혔다).
  // 비어 있으면 홈 배너가 뜨고, 첫 견적을 만들 때 그 자리에서 묻는다 (CompanyInfoDialog).
  try {
    return await prisma.pricingSettings.create({
      data: {
        ...FACTORY_DEFAULTS,
        userId,
        companyName: "",
        companyPhone: null,
        companyAddress: null,
        noticeText: DEFAULT_NOTICE_TEXT,
        estimateNumberStart: 1,
      },
    });
  } catch (e) {
    // 첫 접속에 요청이 겹치면 둘 다 '없음'을 보고 만들려다 늦은 쪽이 userId 중복(P2002)으로 실패해, 새 계정의
    // 첫 화면이 오류로 끝났다. 먼저 만들어진 행을 그대로 쓴다 — 덮어쓰면 그새 저장한 값이 사라진다.
    if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") throw e;
    return prisma.pricingSettings.findUniqueOrThrow({ where: { userId } });
  }
}

/**
 * One-shot helper for routes that need both: the user and their settings.
 * Redirects to /login if not signed in.
 */
export async function requireUserAndSettings(redirectTo?: string) {
  const user = await requireUser(redirectTo);
  // 처리한 요청 번호는 화면이 쓰지 않는다 — 견적 폼에까지 실어 보내지 않게 (쓰는 곳은 lib/settings-request, 행을 잠그고 따로 읽는다).
  const settings = { ...(await getOrCreatePricingSettings(user.id)), recentRequests: [] };
  return { user, settings };
}

/**
 * Ownership query pattern (use directly in pages / route handlers — no helper
 * function because Prisma's `include` types don't propagate through generics
 * cleanly):
 *
 *   prisma.site.findFirst({ where: { id, userId: user.id } })
 *   prisma.estimate.findFirst({ where: { id, site: { userId: user.id } }, include: {...} })
 *
 * For mutations, use `updateMany` / `deleteMany` with the same `where` so the
 * ownership check is atomic with the write and returns 0 affected rows for
 * non-owners (no separate findFirst-then-update race).
 */
