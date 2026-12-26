/**
 * 요청 번호 — 화면이 만들 때마다 정하는 uuid 가 그대로 새 행(현장·견적)의 id 가 된다. 저장은 됐는데 응답이 끊겨
 * 사용자가 다시 눌러도 하나만 생긴다 (2026-12-25 — 같은 현장·견적이 두 개씩 생겼다). 순수, 서버·화면 공용.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 화면: `useState(newRequestId)` — 폼이 열릴 때 한 번. */
export function newRequestId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  // http 로 연 개발 화면에는 randomUUID 가 없다.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
/** 설정·단가표 요청의 번호를 싣는 머리글 (화면 app/settings/requests → 서버 lib/settings-request). */
export const SETTINGS_REQUEST_HEADER = "x-settings-request";

/** 서버: 본문의 요청 번호. 없거나 형식이 다르면 null (= 서버가 id 를 정한다). */
export function parseRequestId(v: unknown): string | null {
  return typeof v === "string" && UUID.test(v) ? v : null;
}
