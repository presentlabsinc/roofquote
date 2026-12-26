/**
 * 단가표 — 앱 기본값에서 내 단가표로, 저장·바꾸기·되돌리기 (2026-12-26).
 * 가짜 DB 는 트랜잭션이 실패하면 전부 되돌린다 — 반만 저장되는 일이 없는지 보려고.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PricingSettings } from "@prisma/client";
import { sinceThen } from "../../app/settings/PriceLists";
import { FACTORY_DEFAULTS } from "../defaults";
import { PRESET_CHANGED_USE, PRESET_IN_USE, PRESET_NOT_FOUND, SCREEN_OUTDATED, UNDO_DONE, UNDO_OUTDATED } from "../messages";
import { autoPresetName, FIRST_PRESET_NAME, MAX_PRESET_NAME } from "../preset-name";
import { PRESET_EXCLUDE } from "../presets";
import type { SettingsState } from "../price-list";
import { sampleEstimate } from "../quick-estimate";
import { SETTINGS_REQUEST_HEADER } from "../request-id";
import { isRecentSave, savedAtText } from "../saved-at";
import { boxChanges, COMPANY_KEYS, copyKeys, isAppDefault, LIST_BOXES, SETTING_BOXES, SETTING_MAPS, UNUSED_SETTING_KEYS } from "../setting-boxes";
import { changedSettings, rebaseSettings } from "../settings-diff";

type Row = Record<string, unknown>;
const { db, tx, transaction } = vi.hoisted(() => {
  const db = { settings: {} as Row, presets: [] as Row[], clock: 0 };
  const mine = (where: Row) => db.presets.filter((p) => p.userId === where.userId && (where.id === undefined || p.id === where.id));
  const tx = {
    $queryRaw: vi.fn(async () => []),
    pricingSettings: {
      findUniqueOrThrow: vi.fn(async () => structuredClone(db.settings)),
      update: vi.fn(async ({ data }: { data: Row }) => structuredClone(db.settings = { ...db.settings, ...structuredClone(data) })),
    },
    pricingPreset: {
      findFirst: vi.fn(async ({ where }: { where: Row }) => structuredClone(mine(where)[0] ?? null)),
      findMany: vi.fn(async ({ where }: { where: Row & { NOT?: Row } }) => mine(where).filter((p) => p.id !== where.NOT?.id).map((p) => structuredClone(p))),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const p: Row = { id: `p${++db.clock}`, prevSnapshotJson: null, ...structuredClone(data), updatedAt: new Date(db.clock * 1000) };
        db.presets.push(p);
        return structuredClone(p);
      }),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const p = db.presets.find((x) => x.id === where.id)!;
        const undoing = String(data.prevSnapshotJson) === "Prisma.DbNull"; // DB 에서 다시 읽으면 null
        Object.assign(p, { updatedAt: new Date(++db.clock * 1000) }, data, undoing ? { prevSnapshotJson: null } : {});
        return structuredClone(p);
      }),
      deleteMany: vi.fn(async ({ where }: { where: Row }) => { const gone = mine(where); db.presets = db.presets.filter((p) => !gone.includes(p)); return { count: gone.length }; }),
    },
  };
  const transaction = async (fn: (t: typeof tx) => unknown) => {
    const before = structuredClone({ settings: db.settings, presets: db.presets });
    try { return await fn(tx); } catch (e) { Object.assign(db, before); throw e; }
  };
  return { db, tx, transaction };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { ...tx, $transaction: transaction } }));
vi.mock("@/lib/auth", () => ({ requireUserAndSettings: async () => ({ user: { id: "u1" }, settings: db.settings }) }));

/** 다음 요청들에 붙일 번호 — 화면은 언제나 붙이고, 회사 정보 창처럼 안 붙이는 요청도 된다. */
let requestId: string | null = null;
const request = (path: string, method: string, body?: unknown) => new Request("http://localhost" + path, {
  method, headers: requestId ? { [SETTINGS_REQUEST_HEADER]: requestId } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const as = async <T>(id: string, run: () => Promise<T>): Promise<T> => { requestId = id; try { return await run(); } finally { requestId = null; } };
const read = async (res: Response) => ({ status: res.status, body: (await res.json()) as Row & { lists: Row[] } });
type Reply = Awaited<ReturnType<typeof read>>;
const list = (reply: Reply, id: unknown = reply.body.activePresetId) => reply.body.lists.find((l) => l.id === id);
/** 끊긴 요청이 됐는지 묻는다. */
const check = async (id: string) => as(id, async () => {
  const res = await (await import("../../app/api/settings/check/route")).POST(request("/api/settings/check", "POST"));
  return (await res.json()) as { done: boolean; state: Reply["body"] };
});
const save = async (body: Row) => read(await (await import("../../app/api/settings/route")).POST(request("/api/settings", "POST", { basePresetId: db.settings.activePresetId, saveList: true, ...body })));
const use = async (to: string | null, body: Row = {}) => read(await (await import("../../app/api/presets/use/route")).POST(request("/api/presets/use", "POST", { to, basePresetId: db.settings.activePresetId, ...body })));
const copy = async (body: Row) => read(await (await import("../../app/api/presets/route")).POST(request("/api/presets", "POST", body)));
const patch = async (id: unknown, body: Row) => read(await (await import("../../app/api/presets/[id]/route")).PATCH(request(`/api/presets/${id}`, "PATCH", body), { params: Promise.resolve({ id: String(id) }) }));
const remove = async (id: unknown) => read(await (await import("../../app/api/presets/[id]/route")).DELETE(request(`/api/presets/${id}`, "DELETE"), { params: Promise.resolve({ id: String(id) }) }));
const wageIn = (p: Row) => (p.snapshotJson as Row).dailyWage;
const names = () => db.presets.map((p) => p.name);

const factory = FACTORY_DEFAULTS as unknown as PricingSettings;
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(db, { settings: { ...structuredClone(FACTORY_DEFAULTS), userId: "u1", companyName: "가상지붕", activePresetId: null, estimateNumberStart: 1, recentRequests: [], updatedAt: new Date(0) }, presets: [], clock: 0 });
});

describe("앱 기본값에서 내 단가표로", () => {
  it("단가 하나만 고쳐 저장해도 '내 단가표'가 생기고, 다음 저장은 거기 쌓인다", async () => {
    const first = await save({ dailyWage: 280_000 });
    expect(first).toMatchObject({ status: 200, body: { dailyWage: 280_000, activePresetId: "p1", lists: [{ id: "p1", name: FIRST_PRESET_NAME, canUndo: false, prices: { dailyWage: 280_000 } }] } });
    const second = await save({ defaultWorkerCount: 4 });
    expect(second.body.lists).toMatchObject([{ id: "p1", canUndo: true }]);
    expect(names()).toEqual([FIRST_PRESET_NAME]);
    expect(db.presets[0].snapshotJson).toMatchObject({ dailyWage: 280_000, defaultWorkerCount: 4 });
    expect(db.presets[0].snapshotJson).not.toHaveProperty("companyName");
  });

  it("회사 정보만 저장하면 단가표를 만들지 않는다 · 아무것도 안 고친 '내 단가표 만들기'는 만든다", async () => {
    expect((await save({ bankAccount: "신한 1" })).body).toMatchObject({ bankAccount: "신한 1", activePresetId: null, lists: [] });
    expect(names()).toEqual([]);
    expect(list(await save({ saveList: {} }))).toMatchObject({ name: FIRST_PRESET_NAME });
    expect(db.settings.activePresetId).toBe("p1");
  });

  it("이름 없는 내 단가에서도 — 회사 정보만 저장하면 만들지 않고, 단가를 고치면 만든다", async () => {
    db.settings.dailyWage = 250_000;
    expect((await save({ bankAccount: "신한 1" })).body).toMatchObject({ bankAccount: "신한 1", activePresetId: null, lists: [] });
    expect((await save({ defaultWorkerCount: 4 })).body).toMatchObject({ activePresetId: "p1", lists: [{ id: "p1", prices: { dailyWage: 250_000, defaultWorkerCount: 4 } }] });
  });

  it("품목 칸의 못 쓰는 값은 거절한다 — 저장했다고 하고 옛 값으로 되돌리지 않는다", async () => {
    await save({ dailyWage: 280_000 });
    for (const mapChanges of [{ materialWidths: { slate: -7 } }, { catalogPrices: { x: 1e12 } }, { catalogDefaults: { finishing: { simpleValue: -1 } } }]) {
      expect(await save({ mapChanges })).toEqual({ status: 400, body: { error: expect.stringContaining("범위를 벗어났습니다") } });
    }
    expect(db.settings.materialWidths).toEqual(FACTORY_DEFAULTS.materialWidths);
  });

  it("늦게 안 결과 — 그새 다른 화면에서 지웠거나 다른 단가표를 쓰면 그렇게 말한다", () => {
    const state = { ...factory, activePresetId: "b", lists: [{ id: "a", name: "표준" }, { id: "b", name: "겨울" }] } as unknown as SettingsState;
    expect(sinceThen(state, "b")).toBeUndefined();
    expect(sinceThen(state, "a")).toBe("다른 화면에서 바꿔 지금은 '겨울' 단가를 씁니다");
    expect(sinceThen(state, "c")).toBe("그 뒤 다른 화면에서 그 단가표를 지웠습니다 — 지금은 '겨울' 단가를 씁니다");
    const none = { ...state, activePresetId: null };
    expect(sinceThen(none, null)).toBeUndefined();
    expect(sinceThen(none, "a")).toContain("'앱 기본값'");
    expect(sinceThen({ ...none, dailyWage: 1 }, "a")).toContain("'이름 없는 내 단가'");
  });

  it("회사 정보 창(단가표를 모르는 저장)은 그대로 된다", async () => {
    const { POST } = await import("../../app/api/settings/route");
    const res = await POST(request("/api/settings", "POST", { companyName: "한빛지붕", companyPhone: "010-1234-5678" }));
    expect(res.status).toBe(200);
    expect(db.settings.companyName).toBe("한빛지붕");
    expect(names()).toEqual([]);
  });

  it("칸에 남은 빈칸 하나가 단가 저장을 막지 않는다 — 있던 회사명을 지우는 건 막는다", async () => {
    db.settings.companyName = "";
    expect(await save({ companyName: " ", dailyWage: 280_000 })).toMatchObject({ status: 200, body: { companyName: "", dailyWage: 280_000 } });
    db.settings.companyName = "가상지붕";
    expect(await save({ companyName: " ", dailyWage: 290_000 })).toEqual({ status: 400, body: { error: "회사명을 입력해 주세요" } });
    const { POST } = await import("../../app/api/settings/route"); // 견적을 만들 때 회사명을 묻는 창은 언제나 진짜 이름이 필요하다
    db.settings.companyName = "";
    expect((await POST(request("/api/settings", "POST", { companyName: " " }))).status).toBe(400);
  });

  it("앱 기본값 판정 — 기본값과 같은 빈 항목은 고친 것이 아니다", () => {
    expect(isAppDefault({ ...FACTORY_DEFAULTS, companyName: "가", catalogPrices: {} })).toBe(true);
    expect(isAppDefault({ ...FACTORY_DEFAULTS, thicknessMultipliers: { "0.45": 1 } })).toBe(true);
    expect(isAppDefault({ ...FACTORY_DEFAULTS, dailyWage: 1 })).toBe(false);
  });

  it("예시 견적은 고친 단가를 따라 움직이고, 계산할 수 없으면 이유를 돌려준다", () => {
    const base = sampleEstimate(factory, "roof", 30);
    const higher = sampleEstimate({ ...factory, dailyWage: factory.dailyWage + 50_000 }, "roof", 30);
    if (!base.ok || !higher.ok) throw new Error("예시가 계산되지 않음");
    expect(base.totalCost + base.marginAmount).toBe(base.supplyPrice);
    expect(higher.totalCost - base.totalCost).toBeGreaterThanOrEqual(50_000 * base.workerCount * base.workDays);
    expect(sampleEstimate({ ...factory, dailyWage: 2_000_000_000 }, "roof", 60)).toMatchObject({ ok: false, error: expect.stringMatching(/[가-힣]/) });
  });
});

describe("새 이름으로 저장", () => {
  it("쓰던 단가표는 저장된 값 그대로, 새 단가표를 쓴다", async () => {
    await save({ dailyWage: 280_000 });
    const res = await save({ dailyWage: 300_000, saveList: { name: " 겨울 " } });
    expect(res.body).toMatchObject({ dailyWage: 300_000, activePresetId: "p2", lists: [{ name: FIRST_PRESET_NAME }, { name: "겨울" }] });
    expect(db.presets.map(wageIn)).toEqual([280_000, 300_000]);
  });
  it.each([["", "이름을 입력"], [FIRST_PRESET_NAME, "이미 있습니다"], ["가".repeat(31), "지금 31자"]])("못 쓰는 이름(%j)이면 단가도 그대로다", async (name, why) => {
    await save({ dailyWage: 280_000 });
    const res = await save({ dailyWage: 300_000, saveList: { name } });
    expect([res.status, res.body.error]).toEqual([400, expect.stringContaining(why)]);
    expect([db.settings.dailyWage, names()]).toEqual([280_000, [FIRST_PRESET_NAME]]);
  });
  it("저절로 붙는 이름은 겹치지 않고 한도를 넘지 않는다", () => {
    const of = (...n: string[]) => n.map((name) => ({ name }));
    expect(autoPresetName([])).toBe("내 단가표");
    expect(autoPresetName(of("내 단가표", "내 단가표 2"))).toBe("내 단가표 3");
    expect(autoPresetName(of("겨울", "겨울 2"), "겨울 2")).toBe("겨울 3");
    const long = "가".repeat(MAX_PRESET_NAME);
    expect(autoPresetName(of(long), long).length).toBeLessThanOrEqual(MAX_PRESET_NAME);
  });
});

const A = "3f0c1b52-8a3e-4d7f-9b61-2c5d8e7f9a10";
const B = "7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

describe("응답이 끊긴 요청 (lib/settings-request)", () => {
  beforeEach(async () => { await save({ dailyWage: 280_000, saveList: { name: "표준" } }); await copy({ from: "p1", name: "겨울" }); });

  const requests: [string, () => Promise<Reply>][] = [
    ["저장", () => save({ dailyWage: 300_000 })], ["빈칸이 붙은 회사명", () => save({ companyName: "한빛  지붕 ", companyPhone: "010-1234-5678 " })],
    ["새 단가표", () => save({ dailyWage: 300_000, saveList: { name: "여름" } })], ["저장하고 쓰기", () => use("p2", { changes: { values: { dailyWage: 300_000 } } })],
    ["앱 기본값", () => use(null)], ["이름", () => patch("p2", { action: "rename", name: "겨울 비수기" })], ["복사", () => copy({ from: "p1", name: "봄" })], ["지우기", () => remove("p2")],
  ];
  it.each(requests)("%s — 됐으면 됐다고 하고, 저절로 한 번 더 와도 두 번 하지 않는다", async (_, run) => {
    const reply = await as(A, run);
    expect(reply.status).toBeLessThan(300);
    expect(await check(A)).toEqual({ done: true, state: reply.body });
    const before = structuredClone(db);
    expect((await as(A, () => run())).body).toEqual(reply.body);
    expect(structuredClone(db)).toEqual(before);
  });
  it.each(requests)("%s — 안 됐다고 답한 뒤에는 늦게 도착해도 하지 않는다", async (_, run) => {
    const { settings, presets } = structuredClone(db);
    const answer = await check(A);
    expect(answer).toMatchObject({ done: false, state: { dailyWage: 280_000, activePresetId: "p1" } });
    expect((await as(A, run)).status).toBe(409);
    expect(await check(A)).toEqual(answer);
    expect(structuredClone(db)).toMatchObject({ settings: { ...settings, recentRequests: [`-${A}`], updatedAt: expect.any(Date) }, presets });
  });
  it("거절된 요청은 된 것이 아니다", async () => {
    expect((await as(A, () => save({ dailyWage: 300_000, saveList: { name: "표준" } }))).status).toBe(400);
    expect((await check(A)).done).toBe(false);
  });
  it("그 뒤 다른 화면에서 또 바꿨어도 됐는지 안다", async () => {
    await as(A, () => use("p2", { changes: { values: { dailyWage: 300_000 } } }));
    await as(B, () => use(null));
    await save({ dailyWage: 500_000 });
    expect((await check(A)).done).toBe(true);
    expect((await check(B)).done).toBe(true);
  });
  it("새로 생기는 단가표의 번호는 요청 번호다", async () => {
    expect((await as(A, () => save({ saveList: { name: "여름" } }))).body.activePresetId).toBe(A);
    expect(list(await as(B, () => copy({ from: A, name: "봄" })), B)).toMatchObject({ name: "봄" });
  });
  it("번호를 쌓아 두지 않는다 · 견적 번호를 정하는 저장도 그대로 둔다", async () => {
    await as(A, () => save({ dailyWage: 300_000 }));
    for (let i = 0; i < 60; i++) await as(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, () => save({ dailyWage: 300_001 + i }));
    expect(db.settings.recentRequests).toHaveLength(50);
  });
  it("번호 없이는 묻지 못한다", async () => {
    expect((await (await import("../../app/api/settings/check/route")).POST(request("/api/settings/check", "POST"))).status).toBe(400);
  });
});

describe("다른 단가표 쓰기", () => {
  beforeEach(async () => {
    await save({ dailyWage: 280_000, saveList: { name: "표준" } });      // p1
    await save({ dailyWage: 330_000, saveList: { name: "겨울" } });      // p2 (쓰는 중)
    vi.clearAllMocks();
  });

  it("단가만 바뀌고 회사 정보는 그대로, 쓰던 단가표도 그대로", async () => {
    const res = await use("p1");
    expect(res.body).toMatchObject({ dailyWage: 280_000, activePresetId: "p1", companyName: "가상지붕", lists: [{ id: "p1" }, { id: "p2", canUndo: false }] });
    expect(db.presets.map(wageIn)).toEqual([280_000, 330_000]);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1); // 설정 행을 잠그고
  });

  it("고친 단가를 쓰던 단가표에 저장하고 바꾼다 — 회사 정보가 섞여 와도 저장하지 않는다", async () => {
    const res = await use("p1", { changes: { values: { dailyWage: 340_000, companyName: "딴이름" }, mapChanges: { catalogPrices: { multiRidge: 15_000 } } } });
    expect(res.body).toMatchObject({ dailyWage: 280_000, catalogPrices: {}, companyName: "가상지붕", lists: [{ id: "p1" }, { id: "p2", canUndo: true, prices: { dailyWage: 340_000 } }] });
    expect(db.presets[1].snapshotJson).toMatchObject({ dailyWage: 340_000, catalogPrices: { multiRidge: 15_000 } });
    expect(wageIn(db.presets[0])).toBe(280_000);
  });

  it("앱 기본값으로 갔다가 다시 돌아올 수 있다", async () => {
    const off = await use(null);
    expect(off.body).toMatchObject({ dailyWage: FACTORY_DEFAULTS.dailyWage, activePresetId: null });
    expect(names()).toEqual(["표준", "겨울"]);
    expect((await use("p2")).body).toMatchObject({ dailyWage: 330_000, activePresetId: "p2" });
  });

  it("이름 없이 쓰던 단가는 사라지지 않고 '내 단가표'로 남는다", async () => {
    db.settings = { ...db.settings, activePresetId: null, dailyWage: 999_000 };
    expect(list(await as(A, () => use("p1")), A)).toMatchObject({ name: FIRST_PRESET_NAME });
    expect(db.presets.map((p) => [p.name, wageIn(p)])).toEqual([["표준", 280_000], ["겨울", 330_000], [FIRST_PRESET_NAME, 999_000]]);
  });

  it("다른 화면에서 이미 바꿨거나, 없는 단가표면 아무것도 바꾸지 않는다", async () => {
    const before = structuredClone(db);
    expect(await use("p1", { basePresetId: "p9", changes: { values: { dailyWage: 1 } } })).toEqual({ status: 409, body: { error: PRESET_CHANGED_USE, code: "settings_stale" } });
    expect(await use("gone", { changes: { values: { dailyWage: 1 } } })).toEqual({ status: 404, body: { error: PRESET_NOT_FOUND, code: "settings_stale" } });
    expect((await use("p1", { changes: { values: { dailyWage: "x" } } })).status).toBe(400);
    db.presets.push({ id: "other", userId: "u2", name: "남의 것", snapshotJson: { dailyWage: 1 }, prevSnapshotJson: null });
    expect((await use("other")).status).toBe(404);
    db.presets.pop();
    expect(structuredClone(db)).toEqual(before);
  });

  it("옛 단가표의 빈 칸은 앱 기본값으로 채우고, 없어진 칸은 버린다", async () => {
    db.presets[0].snapshotJson = { dailyWage: 1_000, companyName: "옛이름", goneColumn: 5 };
    const { body } = await use("p1");
    expect(body).toMatchObject({ dailyWage: 1_000, defaultMarginRate: FACTORY_DEFAULTS.defaultMarginRate, companyName: "가상지붕" });
    expect(body).not.toHaveProperty("goneColumn");
  });

  it("검증이 없던 때 저장된 못 쓰는 값은 앱 기본값으로 — 앞 단가표의 값이 남거나 옮겨 담기지 않는다", async () => {
    await save({ defaultWorkerCount: 5, workDaysAreaDivisor: 200 }); // 겨울
    db.presets[0].snapshotJson = { ...(db.presets[0].snapshotJson as Row), defaultWorkerCount: 0, workDaysAreaDivisor: 0 };
    const { defaultWorkerCount, workDaysAreaDivisor } = FACTORY_DEFAULTS;
    expect((await use("p1")).body).toMatchObject({ defaultWorkerCount, workDaysAreaDivisor });
    await use("p2");
    expect((await use("p1")).body).toMatchObject({ defaultWorkerCount, workDaysAreaDivisor });
  });

  it("고치지 않고 쓰기만 한 옛 단가표는 저장 시각도 되돌리기도 그대로다", async () => {
    const old = { ...(db.presets[0].snapshotJson as Row) };
    delete old.workDaysAreaDivisor;
    db.presets[0].snapshotJson = old;
    const savedAt = db.presets[0].updatedAt;
    await use("p1");
    expect(list(await use("p2"), "p1")).toMatchObject({ canUndo: false, savedAt: (savedAt as Date).toISOString() });
    expect(db.presets[0].snapshotJson).toEqual(old);
  });

  it("이미 쓰는 단가표를 다시 고르면 고친 단가를 담고 그 단가표를 돌려준다", async () => {
    const res = await use("p2", { changes: { values: { dailyWage: 290_000 } } });
    expect(res.body).toMatchObject({ activePresetId: "p2", dailyWage: 290_000, lists: [{}, { id: "p2", canUndo: true, prices: { dailyWage: 290_000 } }] });
  });
});

describe("저장 전으로 · 이름 · 복사 · 지우기", () => {
  let saved: Row;
  beforeEach(async () => {
    await save({ dailyWage: 280_000 });
    saved = list(await save({ dailyWage: 300_000 }))!;
  });

  it("지금 단가와 단가표가 함께 돌아가고, 두 번은 안 된다", async () => {
    const res = await patch("p1", { action: "undo", savedAt: saved.savedAt });
    expect(res.body).toMatchObject({ dailyWage: 280_000, lists: [{ id: "p1", canUndo: false, prices: { dailyWage: 280_000 } }] });
    expect(wageIn(db.presets[0])).toBe(280_000);
    expect((await patch("p1", { action: "undo", savedAt: saved.savedAt })).body).toEqual({ error: UNDO_DONE, code: "settings_stale" });
  });
  it("그 뒤에 또 저장했으면 앞 저장은 되돌리지 않는다", async () => {
    await save({ dailyWage: 310_000 });
    expect((await patch("p1", { action: "undo", savedAt: saved.savedAt })).body).toEqual({ error: UNDO_OUTDATED, code: "settings_stale" });
    expect(db.settings.dailyWage).toBe(310_000);
  });
  it("계좌만 고친 저장과 이름 바꾸기는 되돌리기를 살려 둔다", async () => {
    expect(list(await save({ bankAccount: "신한 1" }))).toEqual(saved);
    expect(list(await patch("p1", { action: "rename", name: "표준" }))).toEqual({ ...saved, name: "표준" });
    const res = await patch("p1", { action: "undo", savedAt: saved.savedAt });
    expect(res.body).toMatchObject({ dailyWage: 280_000, bankAccount: "신한 1", lists: [{ name: "표준" }] });
  });
  it("앱 기본값을 직접 친 칸(유효폭 700)은 바뀐 것이 아니다 — 계좌만 저장해도 되돌리기가 남는다", async () => {
    const res = await save({ bankAccount: "가상 1", mapChanges: { materialWidths: { slate: 700 } } });
    expect(list(res)).toMatchObject({ savedAt: saved.savedAt, canUndo: true });
    expect((await patch("p1", { action: "undo", savedAt: saved.savedAt })).body).toMatchObject({ dailyWage: 280_000, bankAccount: "가상 1" });
  });
  it("복사는 쓰는 단가표를 바꾸지 않고, 못 쓰는 이름은 거절한다", async () => {
    expect(await copy({ from: "p1", name: "겨울" })).toMatchObject({ status: 201, body: { activePresetId: "p1", lists: [{}, { name: "겨울" }] } });
    expect([db.settings.activePresetId, db.presets.map(wageIn)]).toEqual(["p1", [300_000, 300_000]]);
    expect((await copy({ from: "p1", name: "겨울" })).status).toBe(400);
    expect((await copy({ from: "none", name: "봄" })).status).toBe(404);
    expect((await copy({ name: "봄" })).body).toEqual({ error: SCREEN_OUTDATED, code: "settings_stale" });
    expect((await patch("p1", { action: "rename", name: "겨울" })).status).toBe(400);
  });
  it("쓰는 단가표를 복사하면 화면에 보이는 지금 단가로 — 예전에 저장이 반만 된 단가표", async () => {
    db.settings.dailyWage = 330_000;
    const made = await copy({ from: "p1", name: "겨울" });
    expect(db.presets.map(wageIn)).toEqual([300_000, 330_000]);
    expect(made.body.lists[1]).toMatchObject({ prices: { dailyWage: 330_000 } }); // 화면도 서버가 담은 값으로
  });
  it("쓰는 단가표는 못 지우고, 다른 것은 지운다", async () => {
    await copy({ from: "p1", name: "겨울" });
    expect(await remove("p1")).toEqual({ status: 409, body: { error: PRESET_IN_USE, code: "settings_stale" } });
    expect(await remove(db.presets[1].id)).toMatchObject({ status: 200, body: { lists: [{ id: "p1" }] } });
    expect((await remove("none")).status).toBe(404);
    expect(names()).toEqual([FIRST_PRESET_NAME]);
  });
  it.each([["activate"], ["overwrite"]])("배포 전에 열어 둔 화면의 %s 는 거절한다", async (action) => {
    expect((await patch("p1", { action })).body).toEqual({ error: SCREEN_OUTDATED, code: "settings_stale" });
  });
});

describe("서버가 돌려주는 상태", () => {
  it("다시 물은 것과 언제나 같고, 바꿀 때마다 시각이 커진다 — 화면이 옛 상태로 새 상태를 덮지 않는다", async () => {
    let last = 0;
    const at = (n: number) => String(db.presets[n].id);
    const steps: [string, () => Promise<Reply>][] = [
      ["저장", () => save({ dailyWage: 280_000 })], ["회사 정보만", () => save({ bankAccount: "신한 1" })],
      ["새 단가표", () => save({ dailyWage: 300_000, saveList: { name: "겨울" } })], ["쓰기", () => use(at(0), { changes: { values: { dailyWage: 310_000 } } })],
      ["이름", () => patch(at(1), { action: "rename", name: "겨울 비수기" })], ["복사", () => copy({ from: at(0), name: "봄" })],
      ["지우기", () => remove(at(1))], ["또 저장", () => save({ dailyWage: 320_000 })], ["되돌리기", () => patch(at(0), { action: "undo", savedAt: (db.presets[0].updatedAt as Date).toISOString() })], ["앱 기본값", () => use(null)],
    ];
    for (const [i, [step, run]] of steps.entries()) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const reply = await as(id, run);
      const time = Date.parse(String(reply.body.updatedAt));
      expect([step, reply.status < 300, time > last]).toEqual([step, true, true]);
      expect([step, await check(id)]).toEqual([step, { done: true, state: reply.body }]);
      last = time;
    }
  });
  it("물을 때 설정 행을 잠근다 — 끊긴 저장이 아직 진행 중이면 끝난 뒤에 답한다", async () => {
    await check(A);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});

describe("설정의 칸 목록 (lib/setting-boxes)", () => {
  it("저장되는 칸은 모두 화면의 칸이거나, 안 쓰는 옛 칸이다 — 새 칸을 더하면 여기서 걸린다", () => {
    const covered = new Set(SETTING_BOXES.flatMap((b) => b.keys.map((k) => k.split(".")[0])));
    const all = [...Object.keys(FACTORY_DEFAULTS), ...COMPANY_KEYS];
    expect(all.filter((k) => !covered.has(k) && !(UNUSED_SETTING_KEYS as readonly string[]).includes(k))).toEqual([]);
    expect(new Set(SETTING_BOXES.map((b) => b.id)).size).toBe(SETTING_BOXES.length);
    for (const b of SETTING_BOXES) expect([b.id, b.inList]).toEqual([b.id, !PRESET_EXCLUDE.has(b.keys[0].split(".")[0])]);
  });
  it("화면의 칸으로 세고, 옛 값 → 새 값을 보여 준다", () => {
    const changes = boxChanges(FACTORY_DEFAULTS, { ...FACTORY_DEFAULTS, dailyWage: 310_000, defaultMarginRate: 0.255, substructureMode: "steel", catalogDefaults: { accessory: { simpleValue: 0.1 } } });
    expect(changes.map((c) => [c.box.id, c.to])).toEqual([
      ["defaultMarginRate", "25.5%"], ["substructureMode", "철재"], ["catalogDefaults.accessory", "10%"], ["dailyWage", "310,000원"],
    ]);
    expect(changes.every((c) => c.from !== c.to)).toBe(true);
  });
  it("봉지 개수를 고치면 한 칸 — 되돌리면 봉지 가격까지 처음 그대로", () => {
    const v = { ...FACTORY_DEFAULTS } as Row;
    const bag = Math.round(Number(v.screwLargePrice) * Number(v.screwLargePerBag));
    const edited = { ...v, screwLargePerBag: 500, screwLargePrice: bag / 500 };
    const changes = boxChanges(v, edited);
    expect(changes.map((c) => c.box.id)).toEqual(["screwLargePerBag"]);
    expect(copyKeys(edited, v, changes[0].box.keys)).toEqual(v);
    // 가격만 고쳐도, 둘 다 고쳐도 한 줄 — 한 줄을 되돌리면 둘 다 돌아간다고 이름이 말해 준다
    expect(boxChanges(v, { ...v, screwLargePerBag: 500, screwLargePrice: 120 })).toMatchObject([{ box: { label: "스크류 (대) 봉지" }, from: expect.stringContaining("100개 · "), to: "500개 · 60,000원" }]);
  });
  it("묶음 이름이 두 번 나오지 않는다", () => {
    const runs = SETTING_BOXES.map((b) => b.group).filter((g, i, all) => g !== all[i - 1]);
    expect(runs).toEqual([...new Set(runs)]);
  });
  it("규격당 값을 보여 주는 칸의 '저장된 값'은 기준을 같이 적는다", () => {
    const changes = boxChanges(FACTORY_DEFAULTS, { ...FACTORY_DEFAULTS, gutterPricePerM: 6_000, insulationPriceEps: 1 });
    expect(changes.map((c) => c.from)).toEqual(["m당 5,000원", expect.stringMatching(/^㎡당 [\d,]+원$/)]);
  });
  it("버린 칸을 다시 넣어도 그 뒤에 적거나 저장한 칸은 그대로다", () => {
    const known = { wage: 1, lift: 5, account: "", catalogPrices: { a: 1 } };
    const discarded = { ...known, wage: 2, catalogPrices: { a: 9 } };
    const now = { wage: 1, lift: 6, account: "신한", catalogPrices: { a: 1, b: 3 } };
    expect(rebaseSettings(discarded as Row, known, now, ["catalogPrices"])).toEqual({ wage: 2, lift: 6, account: "신한", catalogPrices: { a: 9, b: 3 } });
  });
  it("맵의 한 칸만 저장된 값으로", () => {
    const saved = { ...FACTORY_DEFAULTS, catalogPrices: { a: 1 } } as Row;
    const mine = { ...saved, catalogPrices: { a: 2, b: 3 } };
    expect(copyKeys(mine, saved, ["catalogPrices.a"]).catalogPrices).toEqual({ a: 1, b: 3 });
    expect(copyKeys(mine, saved, ["catalogPrices.b"]).catalogPrices).toEqual({ a: 2 });
  });
  it("보내는 건 바꾼 칸만, 저장하는 사이 더 친 칸은 남는다", () => {
    const base = { wage: 1, note: "", catalogPrices: { a: 1, b: 2 } };
    const sent = { wage: 2, note: "", catalogPrices: { a: 9, b: 2 } };
    expect(changedSettings(sent, base, SETTING_MAPS)).toEqual({ values: { wage: 2 }, mapChanges: { catalogPrices: { a: 9 } } });
    const typed = { wage: 2, note: "더 친 글", catalogPrices: { a: 9, b: 2, c: 3 } };
    const server = { wage: 2, note: "", catalogPrices: { a: 9, b: 7 } };
    expect(rebaseSettings(typed as Row, sent, server, ["catalogPrices"])).toEqual({ wage: 2, note: "더 친 글", catalogPrices: { a: 9, b: 7, c: 3 } });
  });
  it("앱 기본값과 비교하면 단가표에 담기는 칸만", () => {
    expect(boxChanges({ ...FACTORY_DEFAULTS, companyName: "가" }, { ...FACTORY_DEFAULTS, companyName: "나" }, LIST_BOXES)).toEqual([]);
  });
});

describe("저장 시각 (한국 시각)", () => {
  const now = Date.parse("2026-12-26T00:30:00Z"); // 09:30
  it.each([
    ["2026-12-25T15:05:00Z", "오늘 00:05"], ["2026-12-25T14:59:00Z", "12월 25일"], ["2025-12-31T14:59:00Z", "2025년 12월 31일"], ["2025-12-31T15:00:00Z", "1월 1일"],
  ])("%s → %s", (iso, text) => expect(savedAtText(iso, now)).toBe(text));
  it("하루 안의 저장만 되돌리기를 보여 준다", () => {
    expect([isRecentSave("2026-12-25T00:31:00Z", now), isRecentSave("2026-12-25T00:29:00Z", now)]).toEqual([true, false]);
  });
});
