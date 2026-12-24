import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import { loginErrorCode, type LoginErrorCode } from "@/lib/login-error";
import { safeNextPath } from "@/lib/safe-redirect";

/**
 * OAuth + magic-link callback.
 *
 * Supabase redirects here with `?code=...` after the user authenticates with
 * Kakao / Google. We exchange the code for a session (which Supabase plants
 * into our cookies via the SSR client), then forward to the original `next`
 * URL.
 *
 * 거절됐을 때(등록 안 된 계정·취소 등)는 code 없이 `?error=&error_code=` 로 돌아온다 — 고정 코드로 바꿔
 * 로그인 화면이 까닭을 보여 주게 한다 (lib/login-error.ts).
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const next = safeNextPath(url.searchParams.get("next"));

  // 고정 코드만 넘긴다 — URL 의 임의 문구를 로그인 화면에 띄우면 피싱 문구 주입에 쓰인다.
  const fail = (reason: LoginErrorCode) => {
    const to = new URL("/login", url.origin);
    to.searchParams.set("error", reason);
    if (next !== "/") to.searchParams.set("next", next);
    return NextResponse.redirect(to);
  };

  const refused = loginErrorCode(url.searchParams);
  if (!code && refused) return fail(refused);

  if (code) {
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error("[auth/callback] exchange failed", error.message);
      return fail("oauth");
    }
  }

  // 외부 URL 로 튕기는 오픈 리다이렉트 차단 (//evil.com, /\evil.com 등).
  return NextResponse.redirect(new URL(next, url.origin));
}
