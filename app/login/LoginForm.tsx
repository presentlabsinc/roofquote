"use client";
import { useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ExternalLink, Loader2 } from "lucide-react";
import { koreanOr } from "@/lib/messages";
import { supabaseBrowser } from "@/lib/supabase";
import { isKakaoInApp, openInExternalBrowser } from "@/lib/kakao-inapp";
import { LOGIN_ERROR_TEXT, loginErrorCode } from "@/lib/login-error";
import { safeNextPath } from "@/lib/safe-redirect";

const noopSubscribe = () => () => {};

type SocialLogin = "kakao" | "google";
/**
 * 화면에 보일 소셜 로그인 — 지금은 이메일만 쓴다 (2026-12-28 사용자 결정). Supabase 에서 꺼진 것을 단추로 두면 누른 사람이
 * 영어 오류 화면으로 간다. Supabase 대시보드(Authentication → Providers)에서 켠 뒤에 여기에 넣을 것.
 */
const SOCIAL_LOGINS: readonly SocialLogin[] = [];

/**
 * Login form — sign-in paths:
 *   1. Email + password (admin-issued accounts) — always shown
 *   2. Kakao / Google OAuth — only the ones listed in SOCIAL_LOGINS
 *
 * "Next" query param is preserved so we land back where the user originally
 * tried to go after a successful sign-in (set by middleware).
 *
 * Signup is intentionally disabled — admin creates accounts in Supabase
 * dashboard during beta. Toggling that requires only enabling signUp() here.
 */
/** Supabase 영문 오류 → 현장에서 이해할 한국어. 모르는 건 원문을 콘솔에만 남긴다. */
function loginErrorMessage(raw: string): string {
  const m = raw.toLowerCase();
  if (m.includes("invalid login credentials")) return "이메일 또는 비밀번호가 맞지 않습니다";
  if (m.includes("email not confirmed")) return "이메일 인증이 아직 안 된 계정입니다";
  if (m.includes("signups not allowed") || m.includes("signup")) return "아직 등록되지 않은 계정입니다 — 이 앱을 소개한 분에게 등록을 요청해 주세요";
  if (m.includes("banned")) return "사용이 중지된 계정입니다 — 이 앱을 소개한 분에게 문의해 주세요";
  if (m.includes("rate limit") || m.includes("too many")) return "시도가 너무 많았습니다 — 잠시 뒤 다시 시도해 주세요";
  if (m.includes("network") || m.includes("fetch") || m.includes("load failed")) return "네트워크 연결을 확인해 주세요";
  console.error("[login]", raw);
  return koreanOr(raw, "잠시 뒤 다시 시도해 주세요");
}

export function LoginForm() {
  const searchParams = useSearchParams();
  // 같은 사이트 내부 경로만 — 외부 URL 로 튕기는 오픈 리다이렉트 차단.
  const next = safeNextPath(searchParams.get("next"));
  // 소셜 로그인이 거절된 까닭 — URL 값은 신호로만 쓰고 문구는 고정 (임의 문구 주입 방지).
  // 사라지는 토스트가 아니라 화면에 남긴다: 무엇을 해야 하는지(등록 요청)가 들어 있어서.
  const refused = loginErrorCode(searchParams);
  // 카톡으로 받은 링크를 누르면 카톡 안 브라우저로 열린다 — 거기선 견적서 PDF 를 못 보내므로 첫 화면에서 알린다.
  const inKakao = useSyncExternalStore(noopSubscribe, isKakaoInApp, () => false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<SocialLogin | "email" | null>(null);

  async function handleOAuth(provider: SocialLogin) {
    setBusy(provider);
    const supabase = supabaseBrowser();
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        // After provider redirects back, Supabase posts to /auth/callback?code=...
        // which exchanges the code for a session and then forwards to `next`.
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      },
    });
    if (error) {
      setBusy(null);
      toast.error(`${provider === "kakao" ? "카카오" : "구글"} 로그인 실패: ${loginErrorMessage(error.message)}`);
    }
    // On success, browser is redirected away — no further work here.
  }

  async function handleEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) {
      toast.error("이메일과 비밀번호를 입력해 주세요");
      return;
    }
    setBusy("email");
    const supabase = supabaseBrowser();
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      setBusy(null);
      toast.error(`로그인 실패: ${loginErrorMessage(error.message)}`);
      return;
    }
    // 페이지를 새로 불러온다 (router.push 아님) — 앱 안에서 이동하다 로그인으로 튕겼으면 라우터가 그 주소를
    // '로그인 화면'으로 5분간 기억해서, push 하면 원래 화면 대신 홈으로 갔다. 단추는 화면이 바뀔 때까지 잠가 둔다.
    window.location.replace(next); // 뒤로 가기에 로그인 화면이 남지 않게
    if (next.startsWith("/api/")) setBusy(null); // PDF 가 내려받기로 열리면 이 화면이 그대로 남는다
  }

  return (
    <div className="space-y-3">
      {inKakao && (
        <div className="rounded-2xl bg-card p-4 break-keep">
          <p className="text-base font-bold text-foreground">크롬이나 사파리에서 열어 주세요</p>
          <p className="text-sm font-medium text-foreground mt-1 leading-relaxed">
            카카오톡 안에서는 견적서 PDF를 보낼 수 없습니다. 로그인하기 전에 옮기면 한 번만 로그인하면 됩니다.
          </p>
          <button
            type="button"
            onClick={openInExternalBrowser}
            className="mt-3 w-full h-12 rounded-2xl bg-primary text-primary-foreground font-semibold text-sm flex items-center justify-center gap-2 pressable"
          >
            <ExternalLink size={16} /> 크롬·사파리로 열기
          </button>
          <p className="text-xs font-medium text-foreground mt-2.5 text-center leading-relaxed">
            안 열리면 화면의 메뉴(⋮ 또는 공유)에서 &lsquo;다른 브라우저로 열기&rsquo;를 눌러 주세요
          </p>
        </div>
      )}

      {refused && (
        <div role="alert" className="rounded-2xl bg-card p-4 break-keep">
          <p className="text-base font-bold text-red-700">{LOGIN_ERROR_TEXT[refused].title}</p>
          <p className="text-sm font-medium text-foreground mt-1 leading-relaxed">{LOGIN_ERROR_TEXT[refused].detail}</p>
        </div>
      )}

      {/* Kakao — most prominent because it's the dominant Korean choice */}
      {SOCIAL_LOGINS.includes("kakao") && <button
        type="button"
        onClick={() => handleOAuth("kakao")}
        disabled={busy !== null}
        className="w-full h-12 rounded-2xl bg-[#FEE500] text-[#3C1E1E] font-bold text-sm flex items-center justify-center gap-2 pressable disabled:opacity-50"
      >
        {busy === "kakao" ? (
          <Loader2 size={18} className="animate-spin" />
        ) : (
          <span className="text-base">💬</span>
        )}
        카카오로 시작하기
      </button>}

      {SOCIAL_LOGINS.includes("google") && <button
        type="button"
        onClick={() => handleOAuth("google")}
        disabled={busy !== null}
        className="w-full h-12 rounded-2xl bg-white text-foreground font-semibold text-sm flex items-center justify-center gap-2 pressable border border-border disabled:opacity-50"
      >
        {busy === "google" ? (
          <Loader2 size={18} className="animate-spin" />
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
            <path fill="#FBBC05" d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.83z" />
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
          </svg>
        )}
        구글로 시작하기
      </button>}

      {SOCIAL_LOGINS.length > 0 && <div className="flex items-center gap-2 py-1">
        <div className="flex-1 h-px bg-white/40" />
        <span className="text-xs font-semibold text-white">또는 이메일</span>
        <div className="flex-1 h-px bg-white/40" />
      </div>}

      <form onSubmit={handleEmail} noValidate className="space-y-2">
        <input
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="이메일"
          className="w-full h-12 rounded-2xl px-4 text-base font-medium bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-3 focus:ring-white/50"
          disabled={busy !== null}
        />
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="비밀번호"
          className="w-full h-12 rounded-2xl px-4 text-base font-medium bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-3 focus:ring-white/50"
          disabled={busy !== null}
        />
        <button
          type="submit"
          disabled={busy !== null}
          className="w-full h-12 rounded-2xl bg-[#0b2447] text-white font-bold text-base flex items-center justify-center gap-2 pressable disabled:opacity-50"
        >
          {busy === "email" && <Loader2 size={18} className="animate-spin" />}
          로그인
        </button>
      </form>
    </div>
  );
}
