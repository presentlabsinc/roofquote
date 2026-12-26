/** 응답이 끊긴 설정 요청 — 됐는지 서버에 물어 가리기 전에는 다음 요청을 보내지 않는다 (app/settings/requests, 2026-12-26). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { requestStatus, send, settle, tell, tellStopped } from "../../app/settings/requests";
import { ApiError } from "../api-client";
import type { SettingsState } from "../price-list";
import { newRequestId, parseRequestId, SETTINGS_REQUEST_HEADER } from "../request-id";

const { dismiss, success, client } = vi.hoisted(() => ({ dismiss: vi.fn(), success: vi.fn(() => 1), client: { on: false } }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { dismiss, success, error: vi.fn() }) }));
vi.mock("@/lib/client-view", () => ({ isClientViewOn: () => client.on }));

const state = { dailyWage: 300_000, lists: [] } as unknown as SettingsState;
const finish = vi.fn();
const ID = "3f0c1b52-8a3e-4d7f-9b61-2c5d8e7f9a10";
const request = { by: {}, id: ID, key: "save", failed: "저장에 실패했습니다", url: "/api/settings", init: { method: "POST", body: "{}" }, finish };
type Answer = () => Response | Promise<Response>;
const ok: Answer = () => Response.json(state);
const cut: Answer = () => { throw new TypeError("Failed to fetch"); };
const crash: Answer = () => new Response("<html>", { status: 500 });
const answer = (done: boolean): Answer => () => Response.json({ done, state });
/** 요청마다 차례로 답한다. */
function serve(...answers: Answer[]) {
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const next = answers.shift();
    if (!next) throw new Error("더 보내면 안 된다");
    init.signal?.throwIfAborted();
    return next();
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

beforeEach(async () => {
  if (requestStatus().unknown) { serve(answer(false)); await settle(); }
  vi.clearAllMocks();
  client.on = false;
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("설정 요청", () => {
  it("번호를 머리글에 싣고, 됐으면 마친다", async () => {
    const fetch = serve(ok);
    expect(await send(request)).toEqual({ done: true, now: state });
    expect(new Headers(fetch.mock.calls[0][1].headers).get(SETTINGS_REQUEST_HEADER)).toBe(ID);
    expect([finish.mock.calls, requestStatus()]).toEqual([[[state]], { busy: false, saving: false, unknown: null }]);
  });
  it.each([["끊기면", cut], ["서버가 넘어지면", crash], ["응답이 깨지면", () => new Response("{")]] as [string, Answer][])("%s 같은 번호로 바로 물어서 마친다", async (_, lost) => {
    const fetch = serve(lost, answer(true));
    expect(await send(request)).toEqual({ done: true, now: state });
    expect(fetch.mock.calls.map(([url, init]) => [url, new Headers(init.headers).get(SETTINGS_REQUEST_HEADER)])).toEqual([["/api/settings", ID], ["/api/settings/check", ID]]);
    expect([finish.mock.calls.length, requestStatus().unknown]).toEqual([1, null]);
    expect(dismiss).toHaveBeenCalledWith("network-error");
  });
  it("안 됐으면 마치지 않고 지금 상태만 돌려준다", async () => {
    serve(cut, answer(false));
    expect(await send(request)).toEqual({ done: false, now: state });
    expect([finish.mock.calls.length, requestStatus().unknown]).toEqual([0, null]);
  });
  it("서버가 거절하면 묻지 않는다", async () => {
    serve(() => Response.json({ error: "이미 있습니다" }, { status: 400 }));
    await expect(send(request)).rejects.toMatchObject({ status: 400, message: "이미 있습니다" });
    expect(requestStatus()).toEqual({ busy: false, saving: false, unknown: null });
  });
  it.each([["연결이 안 되면", cut], ["로그인이 풀렸으면", () => Response.json({ error: "Unauthorized" }, { status: 401 })]] as [string, Answer][])("물어볼 때도 %s 모르는 채로 남고, 가리기 전에는 보내지 않는다", async (_, unread) => {
    serve(cut, unread);
    await expect(send(request)).rejects.toBeInstanceOf(ApiError);
    expect(requestStatus()).toMatchObject({ busy: false, unknown: { id: ID, key: "save" } });
    const fetch = serve(answer(true));
    await expect(send({ ...request, id: newRequestId() })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(await settle()).toEqual({ done: true, now: state });
    expect(finish).toHaveBeenCalledTimes(1);
  });
  it("한 번에 하나 — 하는 동안 온 것은 보내지 않는다", async () => {
    let reply = (r: Response) => { void r; };
    const fetch = serve(() => new Promise<Response>((r) => { reply = r; }));
    const first = send(request);
    expect(requestStatus().busy).toBe(true);
    await expect(send({ ...request, id: newRequestId() })).rejects.toThrow();
    reply(Response.json(state));
    expect((await first).done).toBe(true);
    expect([fetch.mock.calls.length, finish.mock.calls.length, requestStatus().busy]).toEqual([1, 1, false]);
  });
  it("끝없이 기다리지 않는다 — 오래 걸리면 끊고 물어본다", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((url: string, init: RequestInit) => url.endsWith("check")
      ? Promise.resolve(Response.json({ done: true, state }))
      : new Promise<Response>((_, reject) => { init.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))); }));
    vi.stubGlobal("fetch", fetch);
    const sent = send(request);
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await sent).done).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("요청 번호·알림", () => {
  it("http 로 연 화면에서도 번호를 만든다", () => {
    expect(parseRequestId(newRequestId())).not.toBeNull();
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const ids = [newRequestId(), newRequestId()];
    expect([ids.map(parseRequestId), ids[0] === ids[1]]).toEqual([ids, false]);
  });
  it("고객 보기 중에는 단가표 이름도 단추도 띄우지 않는다", () => {
    const options = { description: "쓰던 것은 '프리미엄'" };
    tell("'마진 40'에 저장했습니다", options);
    client.on = true;
    tell("'마진 40'에 저장했습니다", options);
    expect(success.mock.calls).toEqual([["'마진 40'에 저장했습니다", options], ["설정을 저장했습니다"]]);
  });
  it("다른 것을 눌러 앞 요청을 가렸으면 — 안 된 것을 말하고, 방금 누른 것은 하지 않았다고 한다", () => {
    const told = () => [vi.mocked(toast.error).mock.calls.map(([m, o]) => [m, o?.description]), vi.mocked(toast).mock.calls.map(([m]) => m)];
    const stopped = "방금 누른 것은 아직 하지 않았습니다";
    tellStopped(request, false, false);
    expect(told()).toEqual([[["앞서 누른 것 — 저장에 실패했습니다", stopped]], []]);
    vi.clearAllMocks();
    tellStopped(request, false, true); // 같은 것을 다시 눌렀는데 이어서 할 수 없다
    expect(told()).toEqual([[["저장에 실패했습니다", undefined]], []]);
    vi.clearAllMocks();
    tellStopped(request, true, false); // 된 것은 finish 가 알렸다
    expect(told()).toEqual([[], [stopped]]);
    vi.clearAllMocks();
    tellStopped(request, true, true);
    expect(told()).toEqual([[], []]);
  });
  it("앞 요청이 끝나지 않았으면 보내지 않는다 — 보내지 않은 요청이 '모르는 요청'으로 남지 않게", async () => {
    let reply: (r: Response) => void = () => {};
    const fetch = serve(() => new Promise<Response>((r) => { reply = r; }));
    const first = send(request);
    await expect(send({ ...request, id: newRequestId() })).rejects.toThrow("끝나지 않았습니다");
    expect([fetch.mock.calls.length, requestStatus()]).toEqual([1, { busy: true, saving: true, unknown: null }]);
    reply(Response.json(state));
    expect((await first).done).toBe(true);
  });
});
