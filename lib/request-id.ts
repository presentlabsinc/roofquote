/**
 * 요청 번호 — 화면이 만들 때마다 정하는 uuid 가 그대로 새 행(현장·견적)의 id 가 된다. 저장은 됐는데 응답이 끊겨
 * 사용자가 다시 눌러도 하나만 생긴다 (2026-12-25 — 같은 현장·견적이 두 개씩 생겼다). 순수, 서버·화면 공용.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 화면: `useState(newRequestId)` — 폼이 열릴 때 한 번. http 로 연 개발 화면에는 없는 함수라 null 일 수 있다. */
export function newRequestId(): string | null {
  return globalThis.crypto?.randomUUID?.() ?? null;
}

/** 서버: 본문의 요청 번호. 없거나 형식이 다르면 null (= 서버가 id 를 정한다). */
export function parseRequestId(v: unknown): string | null {
  return typeof v === "string" && UUID.test(v) ? v : null;
}
