import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastErrorFn = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastErrorFn } }));

import { ApiError, apiFetch, jsonInit, toastError } from "../api-client";
import { parseEstimateBody } from "../estimate-input";
import { koreanOr, NETWORK_ERROR, SESSION_EXPIRED } from "../messages";
import { sanitizeSettingsData } from "../settings-input";
import { SETTING_LABELS } from "../settings-labels";

const respond = (status: number, body: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
const failure = async () => apiFetch("/api/x", jsonInit("POST", {}), "저장에 실패했습니다").then(() => null, (e: ApiError) => e);
const shown = () => toastErrorFn.mock.calls.at(-1) as [string, { id?: string; action?: { label: string; onClick: () => void } } | undefined];

beforeEach(() => { toastErrorFn.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("apiFetch — 실패는 언제나 한국어 문구로", () => {
  it.each([
    ["로그인 만료", 401, '{"error":"Unauthorized"}', SESSION_EXPIRED],
    ["서버의 한국어 이유", 400, '{"error":"회사명을 입력해 주세요"}', "회사명을 입력해 주세요"],
    ["서버의 영문", 404, '{"error":"Not found"}', "저장에 실패했습니다"],
    ["JSON 이 아닌 오류 화면", 500, "<html>Internal Server Error</html>", "저장에 실패했습니다"],
    ["빈 본문", 502, "", "저장에 실패했습니다"],
    ["문자열이 아닌 error", 500, '{"error":{"message":"x"}}', "저장에 실패했습니다"],
  ])("%s", async (_, status, body, message) => {
    respond(status, body);
    expect(await failure()).toMatchObject({ message, status });
  });

  it("연결 끊김 (브라우저의 'Failed to fetch')", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await failure()).toMatchObject({ message: NETWORK_ERROR, status: 0 });
  });

  it("오류 코드는 그대로 전달, 성공은 응답을 돌려준다", async () => {
    respond(400, '{"error":"회사명을 입력해 주세요","code":"company_name_required"}');
    expect((await failure())?.code).toBe("company_name_required");
    respond(200, '{"id":"a"}');
    expect(await (await apiFetch("/api/x", {}, "실패")).json()).toEqual({ id: "a" });
  });
});

describe("toastError", () => {
  it("영문 오류(JSON 해석·공유 거부 등)는 기본 문구로, 한국어는 그대로", () => {
    toastError(new SyntaxError("Unexpected token '<'"), "수정에 실패했습니다");
    expect(shown()[0]).toBe("수정에 실패했습니다");
    toastError(new Error("이전 변경을 저장하는 중입니다"), "수정에 실패했습니다");
    expect(shown()[0]).toBe("이전 변경을 저장하는 중입니다");
    toastError("이상한 값", "수정에 실패했습니다");
    expect(shown()[0]).toBe("수정에 실패했습니다");
  });

  it("로그인 만료 — [로그인]은 보던 주소(쿼리까지)를 들고 로그인 화면으로", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/sites/s/estimates/new", search: "?edit=e", assign } });
    toastError(new ApiError(SESSION_EXPIRED, 401), "수정에 실패했습니다");
    expect(shown()).toMatchObject([SESSION_EXPIRED, { id: "session-expired", action: { label: "로그인" } }]);
    shown()[1]!.action!.onClick();
    expect(assign).toHaveBeenCalledWith("/login?next=%2Fsites%2Fs%2Festimates%2Fnew%3Fedit%3De");
  });

  it("입력이 사라지는 화면은 새 창에서 로그인 — 아이폰 홈 화면 앱은 물어보고 같은 창에서", () => {
    const assign = vi.fn(), open = vi.fn(() => ({}) as Window | null), confirm = vi.fn(() => false);
    vi.stubGlobal("window", { location: { pathname: "/sites/new", search: "", assign }, open, confirm });
    vi.stubGlobal("navigator", {});
    const tap = () => { toastError(new ApiError(SESSION_EXPIRED, 401), "실패", { keepInput: true }); shown()[1]!.action!.onClick(); };
    tap();
    expect(open).toHaveBeenCalledWith("/login", "_blank");
    expect(assign).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { standalone: true });
    tap();
    expect(open).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled(); // 취소하면 그대로
    confirm.mockReturnValue(true);
    tap();
    expect(assign).toHaveBeenCalledWith("/login?next=%2Fsites%2Fnew");
    vi.stubGlobal("navigator", {});
    open.mockReturnValue(null); // 새 창이 막힌 브라우저 — 단추가 아무 일도 안 하지 않게
    tap();
    expect(assign).toHaveBeenCalledTimes(2);
  });

  it("되돌리기가 로그인 만료로 실패 — [로그인]을 눌러도 [되돌리기]가 새 토스트로 남는다", () => {
    const open = vi.fn(() => ({}) as Window), onClick = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/settings", search: "" }, open });
    vi.stubGlobal("navigator", {});
    toastError(new ApiError(SESSION_EXPIRED, 401), "되돌리기에 실패했습니다", { retry: { label: "되돌리기", onClick } });
    const first = shown()[1] as unknown as { id?: string; cancel: { onClick: () => void } };
    first.cancel.onClick();
    expect(open).toHaveBeenCalledWith("/login", "_blank");
    expect(toastErrorFn).toHaveBeenCalledTimes(2);
    expect([first.id, shown()[1]!.id]).toEqual([undefined, undefined]); // 같은 id 면 sonner 가 새 것까지 치운다
    shown()[1]!.action!.onClick();
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

it("koreanOr — 한글이 한 글자라도 있어야 그대로", () => {
  expect(koreanOr("저장 실패", "기본")).toBe("저장 실패");
  for (const v of ["Not found", "", null, undefined, 3, {}]) expect(koreanOr(v, "기본")).toBe("기본");
});

describe("입력 오류에 내부 영문 이름이 나오지 않는다", () => {
  const fields = Prisma.dmmf.datamodel.models.find((m) => m.name === "PricingSettings")!.fields
    .filter((f) => f.kind === "scalar" && !["id", "userId", "createdAt", "updatedAt", "baselineData"].includes(f.name));

  it("설정의 모든 칸에 한국어 이름이 있고, 없는 칸을 가리키지 않는다", () => {
    expect(Object.keys(SETTING_LABELS).sort()).toEqual(fields.map((f) => f.name).sort());
  });

  it("설정 저장·견적의 단가 조정 — 칸 이름 대신 화면의 이름", () => {
    for (const f of fields.filter((x) => x.type === "Int" || x.type === "Float")) {
      const save = () => sanitizeSettingsData({ [f.name]: 1e12 });
      expect(save).toThrow();
      expect(save).not.toThrow(f.name);
    }
    expect(() => sanitizeSettingsData({ mealCostPerPersonMeal: 20_000_000_000 })).toThrow("식대·간식 값이 너무 큽니다");
    expect(() => sanitizeSettingsData({ noticeText: "가".repeat(5001) })).toThrow("안내 문구 값이 너무 깁니다");
    expect(() => parseEstimateBody({ constructionType: "roof", areaM2: 100, pricingOverrides: { dailyWage: 1e9 } })).toThrow("단가 조정(1인 1일 인건비)");
  });
});

it("옛 견적·초안의 영문 단위 box 는 다시 저장할 때 박스로", () => {
  const pick = { key: "shotNail", category: "fastener", label: "타정기못", unit: "box", quantity: 3, unitPrice: 30800 };
  const { catalogSelections } = parseEstimateBody({ constructionType: "roof", areaM2: 100, workerCount: 3, workDays: 2, catalogSelections: [pick, { ...pick, unit: "봉" }] });
  expect(catalogSelections.map((s) => s.unit)).toEqual(["박스", "봉"]);
});

describe("소스 점검 — 영문이 화면에 뜰 길을 새로 만들지 않는다", () => {
  const root = path.resolve(__dirname, "../..");
  const walk = (dir: string): string[] => readdirSync(path.join(root, dir)).flatMap((n) => {
    const p = `${dir}/${n}`;
    return n === "__tests__" ? [] : statSync(path.join(root, p)).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
  const files = [...walk("app"), ...walk("components"), ...walk("lib"), "proxy.ts"].map((p) => ({ p, src: readFileSync(path.join(root, p), "utf8") }));

  it("API 가 돌려주는 error 문구는 한국어 (크론은 사람이 보지 않음)", () => {
    const bad = files.filter(({ p }) => (p.startsWith("app/api/") && !p.includes("/cron/")) || p === "proxy.ts")
      .flatMap(({ p, src }) => [...src.matchAll(/(?:\berror: *|\bbad\(|\bapiError\(req, )(["'`])(.*?)\1/g)].filter((m) => !/[가-힣]/.test(m[2])).map((m) => `${p}: ${m[2]}`));
    expect(bad).toEqual([]);
  });

  it("화면은 fetch 를 직접 부르지 않고, 오류 메시지를 거르지 않은 채 띄우지 않는다", () => {
    // 직접 부르는 곳: 도우미 자신 · 보낸 견적서 목록과 발송 기록(실패를 고정 문구나 빈칸으로)
    const allowed = ["lib/api-client.ts", "lib/sent-pdf-client.ts", "app/sites/[id]/estimates/[eid]/EstimateDetail.tsx"];
    const client = files.filter(({ p }) => !p.startsWith("app/api/"));
    expect(client.filter(({ p, src }) => !allowed.includes(p) && /\bfetch\(["'`]\/api|\bfetch\([a-zA-Z]+,/.test(src)).map(({ p }) => p)).toEqual([]);
    expect(client.filter(({ p, src }) => p !== "lib/api-client.ts" && /toast\.error\([^)]*instanceof Error/.test(src)).map(({ p }) => p)).toEqual([]);
  });
});
