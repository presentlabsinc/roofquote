/**
 * 소셜 로그인이 거절된 까닭 → 고정 코드 → 고정 문구 (순수).
 *
 * Supabase 는 거절하면 돌아올 주소에 `error`·`error_code` 를 붙인다 (등록 안 된 계정 = signup_disabled,
 * 로그인 화면에서 취소 = access_denied 만). 이전엔 콜백이 이걸 읽지 않아 까닭 없이 로그인 화면으로 돌아왔다.
 * URL 의 임의 문구(error_description)는 절대 화면에 띄우지 않는다 — 피싱 문구 주입에 쓰인다.
 */
export type LoginErrorCode = "not_registered" | "cancelled" | "blocked" | "oauth";

export function loginErrorCode(params: { get(name: string): string | null }): LoginErrorCode | null {
  const error = params.get("error");
  const code = params.get("error_code");
  if (!error && !code) return null;
  if (error === "not_registered" || code === "signup_disabled") return "not_registered";
  if (error === "blocked" || code === "user_banned") return "blocked";
  if (error === "cancelled" || (error === "access_denied" && !code)) return "cancelled";
  return "oauth";
}

export const LOGIN_ERROR_TEXT: Record<LoginErrorCode, { title: string; detail: string }> = {
  not_registered: {
    title: "아직 등록되지 않은 계정입니다",
    detail: "이 앱을 소개한 분에게 방금 로그인한 카카오·구글 계정의 이메일을 알려 주세요. 등록되면 바로 쓸 수 있습니다.",
  },
  cancelled: { title: "로그인을 취소했습니다", detail: "아래에서 다시 시작할 수 있습니다." },
  blocked: { title: "사용이 중지된 계정입니다", detail: "이 앱을 소개한 분에게 문의해 주세요." },
  oauth: { title: "로그인에 실패했습니다", detail: "잠시 뒤 다시 시도해 주세요." },
};
