/** 서버와 화면이 같이 쓰는 오류 문구 (순수) — 사용자에게 보이는 글은 모두 한국어. */
export const SESSION_EXPIRED = "로그인이 만료되었습니다 — 다시 로그인해 주세요";
export const NETWORK_ERROR = "서버에 연결하지 못했습니다 — 연결을 확인하고 다시 시도해 주세요";
export const SITE_NOT_FOUND = "현장을 찾을 수 없습니다 — 삭제됐을 수 있어요";
export const ESTIMATE_NOT_FOUND = "견적을 찾을 수 없습니다 — 삭제됐을 수 있어요";
export const LINE_NOT_FOUND = "항목을 찾을 수 없습니다 — 이미 지워졌을 수 있어요";
export const PRESET_NOT_FOUND = "단가표를 찾을 수 없습니다 — 삭제됐을 수 있어요";

/** 한국어 문구면 그대로, 아니면(브라우저·라이브러리의 영문 오류, 빈 값) `fallback`. */
export function koreanOr(text: unknown, fallback: string): string {
  return typeof text === "string" && /[가-힣]/.test(text) ? text : fallback;
}
