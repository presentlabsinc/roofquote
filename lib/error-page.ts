import { NextResponse } from "next/server";
import { APP_NAME } from "@/lib/app-name";

/**
 * PDF 처럼 주소로 바로 여는 API 의 오류 응답 — 새 탭·미리보기 틀에는 읽을 수 있는 한국어 화면, fetch 에는 JSON.
 * 예전엔 둘 다 JSON 이라 화면에 `{"error":"…"}` 코드가 그대로 보였다 (2026-12-24).
 * `message` 는 우리가 정한 고정 문구만 (HTML 이스케이프를 하지 않는다).
 */
export function apiError(req: Request, message: string, status: number, { login = false }: { login?: boolean } = {}): NextResponse {
  // 브라우저가 화면으로 열 때만 text/html 을 요청한다. fetch 의 기본값은 */*.
  const opensAsPage = req.method === "GET" && (req.headers.get("accept") ?? "").includes("text/html");
  if (!opensAsPage) return NextResponse.json({ error: message }, { status });
  const link = login ? `<a href="/login?next=${encodeURIComponent(returnPath(req))}" target="_top">로그인</a>` : "";
  return new NextResponse(
    `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${APP_NAME}</title>
<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:24px;box-sizing:border-box;font-family:Pretendard,system-ui,sans-serif;font-size:16px;line-height:1.5;text-align:center;word-break:keep-all;color:#1e2530;background:#fff}p{margin:0}a{padding:14px 28px;border-radius:12px;background:#026fd7;color:#fff;font-size:18px;font-weight:700;text-decoration:none}</style>
</head><body><p>${message}</p>${link}</body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

/** 로그인 뒤 돌아갈 곳 — 틀(iframe) 안이거나 내려받기면 누르던 화면, 아니면 열려던 주소. */
function returnPath(req: Request): string {
  const url = new URL(req.url);
  if (req.headers.get("sec-fetch-dest") !== "iframe" && url.searchParams.get("download") !== "1") return url.pathname + url.search;
  const referer = req.headers.get("referer");
  if (!referer || !URL.canParse(referer)) return "/";
  const parent = new URL(referer);
  return parent.origin === url.origin ? parent.pathname + parent.search : "/";
}
