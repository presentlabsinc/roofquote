/** 고객 보기 쿠키 이름·수명 — 서버(lib/client-view-server.ts)와 클라이언트(lib/client-view.ts) 공용. */
export const CLIENT_VIEW_COOKIE = "rq_client_view";
/** 12시간 — 상담 중엔 풀리지 않고, 다음 날 아침엔 평소 화면으로 시작한다. */
export const CLIENT_VIEW_MAX_AGE_S = 12 * 60 * 60;
