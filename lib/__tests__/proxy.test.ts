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

  it("API 는 401, 로그인돼 있으면 그대로 통과", async () => {
    expect((await visit("/api/settings?x=1")).status).toBe(401);
    auth.sub = "user-1";
    const res = await visit("/sites/s1/estimates/new?edit=e1");
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });
});
