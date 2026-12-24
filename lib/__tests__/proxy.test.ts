import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const auth = vi.hoisted(() => ({ sub: null as string | null }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getClaims: async () => ({ data: auth.sub ? { claims: { sub: auth.sub } } : null }) },
  }),
}));

import { proxy } from "../../proxy";
import { loginErrorCode } from "../login-error";
import { safeNextPath } from "../safe-redirect";

const ORIGIN = "https://app.test";
const visit = (path: string) => proxy(new NextRequest(ORIGIN + path));
/** 로그인 화면으로 보냈는지 확인하고 그 주소를 돌려준다. */
async function loginUrl(path: string): Promise<URL> {
  const res = await visit(path);
  expect(res.status).toBe(307);
  const to = new URL(res.headers.get("location")!);
  expect(to.origin + to.pathname).toBe(`${ORIGIN}/login`);
  return to;
}

beforeEach(() => { auth.sub = null; });

describe("proxy — 로그인이 풀린 채 연 화면으로 돌아오기", () => {
  it.each([
    "/sites/s1/estimates/new?edit=e1", // 이전엔 ?edit 이 빠져 로그인 뒤 빈 새 견적이 열렸다
    "/sites/s1/estimates/e1/preview?detail=detailed",
    "/sites/s1/estimates/new",
    "/settings",
    "/sites/s1?a=1&b=%EA%B0%80",
  ])("%s", async (path) => {
    const to = await loginUrl(path);
    expect([...to.searchParams.keys()]).toEqual(["next"]);
    expect(safeNextPath(to.searchParams.get("next"))).toBe(path); // 로그인 화면·OAuth 콜백이 쓰는 값
  });

  it("주소에 섞인 next 로 다른 사이트에 보내지 않는다", async () => {
    const to = await loginUrl("/settings?next=https://evil.example");
    expect(to.searchParams.getAll("next")).toHaveLength(1);
    expect(safeNextPath(to.searchParams.get("next"))).toBe("/settings?next=https://evil.example");
    expect(safeNextPath((await loginUrl("//evil.example/x?edit=1")).searchParams.get("next"))).toBe("/");
  });

  it("홈으로 돌아온 로그인 거절 이유는 로그인 화면까지 간다", async () => {
    const to = await loginUrl("/?error=access_denied&error_code=signup_disabled");
    expect(to.searchParams.has("next")).toBe(false);
    expect(loginErrorCode(to.searchParams)).toBe("not_registered");
  });

  it("이미 로그인돼 있으면 가려던 화면으로 — 외부 주소는 홈", async () => {
    auth.sub = "user-1";
    const goes = async (path: string) => (await visit(path)).headers.get("location");
    expect(await goes("/login?next=%2Fsites%2Fs1%2Festimates%2Fnew%3Fedit%3De1")).toBe(`${ORIGIN}/sites/s1/estimates/new?edit=e1`);
    expect(await goes("/login")).toBe(`${ORIGIN}/`);
    expect(await goes("/login?next=https://evil.example")).toBe(`${ORIGIN}/`);
    expect(await goes("/login?next=//evil.example")).toBe(`${ORIGIN}/`);
  });

  it("PDF 를 새 탭·미리보기 틀에서 열면 JSON 코드가 아니라 [로그인] 이 있는 화면", async () => {
    const open = async (headers: Record<string, string>) => proxy(new NextRequest(`${ORIGIN}/api/estimates/e1/pdf?detail=simple`, { headers }));
    const tab = await open({ accept: "text/html,*/*", "sec-fetch-dest": "document" });
    expect([tab.status, tab.headers.get("content-type")]).toEqual([401, "text/html; charset=utf-8"]);
    const html = await tab.text();
    expect(html).toContain("로그인이 만료되었습니다");
    expect(html).toContain('href="/login?next=%2Fapi%2Festimates%2Fe1%2Fpdf%3Fdetail%3Dsimple" target="_top"');
    const frame = (referer: string) => open({ accept: "text/html", "sec-fetch-dest": "iframe", referer }).then((r) => r.text());
    expect(await frame(`${ORIGIN}/sites/s1/estimates/e1/preview?detail=simple`)).toContain("next=%2Fsites%2Fs1%2Festimates%2Fe1%2Fpreview%3Fdetail%3Dsimple");
    expect(await frame("https://evil.example/x")).toContain('next=%2F"');
    const download = await proxy(new NextRequest(`${ORIGIN}/api/estimates/e1/pdf?download=1`, { headers: { accept: "text/html", "sec-fetch-dest": "document", referer: `${ORIGIN}/sites/s1/estimates/e1/preview` } }));
    expect(await download.text()).toContain("next=%2Fsites%2Fs1%2Festimates%2Fe1%2Fpreview");
    const viaFetch = await open({ accept: "*/*" });
    expect(await viaFetch.json()).toEqual({ error: "로그인이 만료되었습니다 — 다시 로그인해 주세요" });
  });

  it("API 는 401, 로그인돼 있으면 그대로 통과", async () => {
    expect((await visit("/api/settings?x=1")).status).toBe(401);
    auth.sub = "user-1";
    const res = await visit("/sites/s1/estimates/new?edit=e1");
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });
});
