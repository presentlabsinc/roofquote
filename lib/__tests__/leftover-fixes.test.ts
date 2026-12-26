/**
 * 남은 버그 정리 (2026-12-25) — 겹친 현장의 사진 파일, 단가표 이름, 견적 번호, 금액 한도, 부가세 1원, 0원 단가 등.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma, type PricingSettings } from "@prisma/client";
import { calcFromFinalPrice, getMaterialPriceSqm, percentLine } from "../calculations";
import { FACTORY_DEFAULTS } from "../defaults";
import { defaultEstimatePayload } from "../estimate-defaults";
import { computeEstimate, InputError, MONEY_TOO_LARGE_MESSAGE, parseEstimateBody, parseMarginRate, previewMaterialBase } from "../estimate-input";
import { LOSS_RATE_RANGE, MARGIN_RATE_RANGE, TOO_MANY_PHOTOS } from "../messages";
import { newPresetNameProblem } from "../preset-name";
import { keepPrice, priceBasisBody } from "../price-basis";
import { sanitizeSettingsData } from "../settings-input";
import { siteText, siteTextProblem } from "../site-input";
import { NEGATIVE_EXTRA_COST } from "../types";

type Row = Record<string, unknown>;
type Photo = { url: string; memo?: string };
const { db, tx, removed, uuidTaken } = vi.hoisted(() => {
  const db = { settings: {} as Row, sites: [] as Row[], presets: [] as Row[], estimates: [] as Row[], failLookup: false };
  const uuidTaken = { error: null as unknown };
  const mine = (where: Row) => db.sites.filter((s) => (!where.id || s.id === where.id) && s.userId === where.userId);
  const tx = {
    $queryRaw: vi.fn(async () => []),
    pricingSettings: {
      findUniqueOrThrow: vi.fn(async () => ({ ...db.settings })),
      update: vi.fn(async ({ data }: { data: Row }) => (db.settings = { ...db.settings, ...data })),
    },
    pricingPreset: {
      findMany: vi.fn(async () => db.presets.map((p) => ({ name: p.name }))),
      create: vi.fn(async ({ data }: { data: Row }) => { const p = { ...data, id: `p${db.presets.length + 1}` }; db.presets.push(p); return p; }),
    },
    site: {
      findFirst: vi.fn(async ({ where }: { where: Row }) => { const s = mine(where)[0]; return s ? { ...s, estimates: [] } : null; }),
      findMany: vi.fn(async ({ where }: { where: Row & { OR: { photos: { array_contains: Photo[] } }[] } }) => {
        if (db.failLookup) throw new Error("db down");
        const wanted = where.OR.map((o) => o.photos.array_contains[0].url);
        return mine(where).filter((s) => (s.photos as Photo[]).some((p) => wanted.includes(p.url)));
      }),
      create: vi.fn(async ({ data }: { data: Row }) => {
        if (db.sites.some((s) => s.id === data.id)) throw uuidTaken.error;
        const s = { id: `s${db.sites.length + 1}`, ...data };
        db.sites.push(s);
        return s;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => { const rows = mine(where); rows.forEach((s) => Object.assign(s, data)); return { count: rows.length }; }),
      deleteMany: vi.fn(async ({ where }: { where: Row }) => { const rows = mine(where); db.sites = db.sites.filter((s) => !rows.includes(s)); return { count: rows.length }; }),
    },
    estimate: {
      findFirst: vi.fn(async ({ where }: { where: Row }) => db.estimates.find((e) => e.id === where.id) ?? null),
      findMany: vi.fn(async ({ where }: { where: { estimateNumber: { startsWith: string } } }) =>
        db.estimates.filter((e) => (e.estimateNumber as string | null)?.startsWith(where.estimateNumber.startsWith)).map((e) => ({ estimateNumber: e.estimateNumber }))),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const now = new Date();
        const e = { id: `e${db.estimates.length + 1}`, pdfSentAt: null, createdAt: now, updatedAt: now, ...data };
        db.estimates.push(e);
        return e;
      }),
      delete: vi.fn(async ({ where }: { where: Row }) => { db.estimates = db.estimates.filter((e) => e.id !== where.id); }),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => Object.assign(db.estimates.find((e) => e.id === where.id)!, data)),
    },
    estimateLineItem: { findMany: vi.fn(async () => [{ total: 5_000_000 }]) },
  };
  return { db, tx, removed: [] as string[], uuidTaken };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { ...tx, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: "u1" }),
  requireUserAndSettings: async () => ({ user: { id: "u1" }, settings: db.settings }),
}));
vi.mock("@/lib/sent-pdf", () => ({ removeForEstimates: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ PHOTO_BUCKET: "site-photos" }));
vi.mock("@/lib/supabase-server", () => ({
  supabaseAdmin: () => ({ storage: { from: () => ({ remove: async (paths: string[]) => { removed.push(...paths); return { error: null }; } }) } }),
}));

const settings = { ...FACTORY_DEFAULTS, userId: "u1", companyName: "가상지붕", activePresetId: null, estimateNumberStart: 1, lastEstimateNumber: null } as unknown as PricingSettings;
const url = (n: string) => `https://x.supabase.co/storage/v1/object/public/site-photos/u1/${n}.jpg`;
const send = (path: string, method: string, body?: unknown) => new Request("http://localhost" + path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const ctx = <K extends string>(key: K, id: string) => ({ params: Promise.resolve({ [key]: id } as Record<K, string>) });

beforeEach(() => {
  vi.clearAllMocks();
  removed.length = 0;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  uuidTaken.error = new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "test" });
  Object.assign(db, { settings: { ...settings }, sites: [], presets: [], estimates: [], failLookup: false });
});

const requestId = "0b8f4d1e-6a2c-4f3b-9d7e-1c2b3a4d5e6f";

describe("현장 등록 — 응답이 끊겨 다시 눌러도 하나", () => {
  const create = async (body: Row) => (await import("../../app/api/sites/route")).POST(send("/api/sites", "POST", body));
  const form = { requestId, customerName: "홍길동", siteAddress: "수원", photos: [{ url: url("a"), memo: "정면" }] };

  it("두 번째 요청은 같은 현장을 고친 내용으로 돌려준다 — 그새 더한 사진은 남고, 그새 적은 사진 메모도 들어간다", async () => {
    expect((await create(form)).status).toBe(201);
    (db.sites[0].photos as Photo[]).push({ url: url("phone") });
    const again = await create({ ...form, customerName: "홍길동 사장님", photos: [{ url: url("a"), memo: "뒷면" }, { url: url("b") }] });
    expect(again.status).toBe(200);
    expect(db.sites).toHaveLength(1);
    expect(await again.json()).toMatchObject({ id: requestId, customerName: "홍길동 사장님" });
    expect(db.sites[0].photos).toEqual([{ url: url("a"), memo: "뒷면" }, { url: url("b") }, { url: url("phone") }]);
  });

  it("다시 보낸 사진까지 100장이 넘으면 저장한 척하지 않는다", async () => {
    await create(form);
    db.sites[0].photos = Array.from({ length: 60 }, (_, i) => ({ url: url(`old${i}`) }));
    const res = await create({ ...form, customerName: "바뀜", photos: Array.from({ length: 41 }, (_, i) => ({ url: url(`new${i}`) })) });
    expect([res.status, (await res.json()).error]).toEqual([400, TOO_MANY_PHOTOS]);
    expect([db.sites[0].customerName, (db.sites[0].photos as Photo[]).length]).toEqual(["홍길동", 60]);
  });

  it("남의 현장 번호로는 아무것도 바꾸지 못한다", async () => {
    db.sites = [{ id: requestId, userId: "u2", customerName: "남", photos: [] }];
    expect((await create(form)).status).toBe(404);
    expect(db.sites).toEqual([{ id: requestId, userId: "u2", customerName: "남", photos: [] }]);
  });

  it("형식이 다른 번호는 무시하고, 다른 DB 오류는 삼키지 않는다", async () => {
    expect((await create({ ...form, requestId: "s1'; --" })).status).toBe(201);
    expect(db.sites[0].id).toBe("s1");
    tx.site.create.mockRejectedValueOnce(new Error("db down"));
    await expect(create(form)).rejects.toThrow("db down");
  });

  it("너무 긴 글은 자르지 않고 몇 자인지 알려 준다", async () => {
    const res = await create({ ...form, generalMemo: "가".repeat(2300) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("현장 메모: 2,000자까지 저장할 수 있습니다 (지금 2,300자)");
    expect(db.sites).toHaveLength(0);
    expect(siteTextProblem({ photos: [{ url: url("a"), memo: "가".repeat(501) }] })).toContain("사진 메모");
    expect(siteTextProblem({ generalMemo: ` ${"가".repeat(2000)}\n`, customerPhone: "010-1111-2222 (사모님) 010-3333-4444 (사장님) 저녁에만" })).toBeNull();
  });

  it("DB 가 받지 못하는 글자(반쪽 이모지·NUL)를 고친다", () => {
    expect(siteText("홍\ud83d길\u0000동 ")).toBe("홍\ufffd길동");
    expect(siteText("  ")).toBeNull();
  });
});

describe("사진 파일 — 다른 현장이 쓰면 남긴다", () => {
  const route = () => import("../../app/api/sites/[id]/route");
  beforeEach(() => {
    db.sites = [
      { id: "s1", userId: "u1", photos: [{ url: url("a"), memo: "정면" }, { url: url("only1") }] },
      { id: "s2", userId: "u1", photos: [{ url: url("a") }] },
    ];
  });

  it("겹친 현장을 지워도 남은 현장의 사진은 산다, 마지막 현장까지 지우면 파일도 지운다", async () => {
    const { DELETE } = await route();
    await DELETE(send("/", "DELETE"), ctx("id", "s1"));
    expect(removed).toEqual(["u1/only1.jpg"]);
    await DELETE(send("/", "DELETE"), ctx("id", "s2"));
    expect(removed).toEqual(["u1/only1.jpg", "u1/a.jpg"]);
  });

  it("한 현장에서 사진을 빼도 같다", async () => {
    const { PATCH } = await route();
    await PATCH(send("/", "PATCH", { removePhotoUrl: url("a") }), ctx("id", "s1"));
    expect(removed).toEqual([]);
    expect(db.sites[0].photos).toEqual([{ url: url("only1") }]);
  });

  it("확인에 실패하면 지우지 않는다", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    db.failLookup = true;
    const res = await (await route()).DELETE(send("/", "DELETE"), ctx("id", "s1"));
    expect([res.status, removed]).toEqual([200, []]);
    log.mockRestore();
  });
});

describe("'다른 이름으로' — 못 쓰는 이름이면 지금 단가도 그대로", () => {
  const save = async (body: Row) => (await import("../../app/api/settings/route")).POST(send("/api/settings", "POST", body));
  it.each([
    ["이미 있는 이름", "표준", /이미 있습니다/],
    ["30자 초과", "가".repeat(31), /30자까지/],
    ["빈 이름", "  ", /이름을 입력/],
  ])("%s", async (_n, newPresetName, message) => {
    db.presets = [{ id: "p1", name: "표준" }];
    const res = await save({ dailyWage: 1, basePresetId: null, newPresetName });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(message);
    expect(db.settings.dailyWage).toBe(FACTORY_DEFAULTS.dailyWage);
  });

  it("쓸 수 있는 이름이면 저장하고, 이름은 설정에 남지 않는다", async () => {
    expect((await save({ dailyWage: 310_000, basePresetId: null, newPresetName: "겨울" })).status).toBe(200);
    expect(db.settings.dailyWage).toBe(310_000);
    expect(db.settings).not.toHaveProperty("newPresetName");
    const res = await (await import("../../app/api/presets/route")).POST(send("/api/presets", "POST", { name: "겨울", basePresetId: null }));
    expect([res.status, db.presets.length]).toEqual([201, 1]);
    const dup = await (await import("../../app/api/presets/route")).POST(send("/api/presets", "POST", { name: " 겨울 ", basePresetId: "p1" }));
    expect([dup.status, db.presets.length]).toEqual([400, 1]);
  });

  it("50개면 더 만들 수 없다", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ name: `표${i}` }));
    expect(newPresetNameProblem("새 표", many)).toContain("50개");
    expect(newPresetNameProblem("새 표", many.slice(1))).toBeNull();
  });
});

describe("견적 번호 — 한 번 내준 번호는 다시 쓰지 않는다", () => {
  const at = async (iso: string) => {
    vi.useFakeTimers({ now: new Date(iso), toFake: ["Date"] });
    try {
      const { createEstimate } = await import("../estimate-create");
      const input = parseEstimateBody(defaultEstimatePayload(settings, "roof", 100));
      const site = { id: "s1", userId: "u1", customerName: "홍", siteAddress: "수원" } as unknown as Parameters<typeof createEstimate>[0]["site"];
      return (await createEstimate({ userId: "u1", settings: db.settings as unknown as PricingSettings, site, input })).estimateNumber;
    } finally {
      vi.useRealTimers();
    }
  };

  it("가장 최근 견적을 지워도 다음 번호로, 해가 바뀌면 시작값부터", async () => {
    expect(await at("2026-12-25T03:00:00Z")).toBe("2026-001");
    expect(await at("2026-12-25T03:00:00Z")).toBe("2026-002");
    db.estimates.pop(); // 보낸 뒤 지운 002
    expect(await at("2026-12-25T03:00:00Z")).toBe("2026-003");
    db.estimates = [];
    db.settings.estimateNumberStart = 7;
    expect(await at("2026-12-31T16:00:00Z")).toBe("2027-007"); // 한국은 1월 1일
    expect(tx.$queryRaw).toHaveBeenCalledTimes(4); // 매번 설정 행을 잠근다 — 동시에 만들어도 번호가 겹치지 않게
  });

  it("칼럼이 비어 있는 기존 계정은 지금 있는 견적에서 이어 간다", async () => {
    db.estimates = [{ id: "old", estimateNumber: "2026-041" }, { id: "none", estimateNumber: null }];
    expect(await at("2026-12-25T03:00:00Z")).toBe("2026-042");
    expect(db.settings.lastEstimateNumber).toBe("2026-042");
  });

  const save = async (body: Row) => (await import("../../app/api/settings/route")).POST(send("/api/settings", "POST", { basePresetId: null, ...body }));

  it("잘못 만든 견적을 지우기 전에 시작값부터 낮춰도 된다 — 앞 번호를 이어 가고, 남아 있는 번호는 건너뛴다", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-25T03:00:00Z"), toFake: ["Date"] });
    try {
      for (const n of ["001", "002", "003"]) db.estimates.push({ id: n, estimateNumber: `2026-${n}` });
      await save({ estimateNumberStart: 1000 });
      expect(await at("2026-12-25T03:00:00Z")).toBe("2026-1000");
      vi.useFakeTimers({ now: new Date("2026-12-25T03:00:00Z"), toFake: ["Date"] });
      await save({ estimateNumberStart: 999 });
      expect(await at("2026-12-25T03:00:00Z")).toBe("2026-999");
      expect(await at("2026-12-25T03:00:00Z")).toBe("2026-1001"); // 1000 은 아직 있다
      vi.useFakeTimers({ now: new Date("2026-12-25T03:00:00Z"), toFake: ["Date"] });
      await save({ estimateNumberStart: 1 });
      expect(await at("2026-12-25T03:00:00Z")).toBe("2026-004");
    } finally {
      vi.useRealTimers();
    }
  });

  it("시작값을 올렸다가 그냥 되돌려도, 지운 견적의 번호를 다시 쓰지 않는다", async () => {
    for (const n of [1, 2, 3]) expect(await at("2026-12-25T03:00:00Z")).toBe(`2026-00${n}`);
    db.estimates.pop(); // 고객에게 보낸 003 을 지움
    vi.useFakeTimers({ now: new Date("2026-12-25T03:00:00Z"), toFake: ["Date"] });
    try {
      await save({ estimateNumberStart: 1000 });
      await save({ estimateNumberStart: 1 });
    } finally {
      vi.useRealTimers();
    }
    expect(await at("2026-12-25T03:00:00Z")).toBe("2026-004");
  });

  it("전화·사업자번호는 저장할 때도 정리한다 (가운데를 고치고 바로 저장)", async () => {
    await save({ companyPhone: "010-123-45678", businessRegistrationNumber: "123-4-567890" });
    expect([db.settings.companyPhone, db.settings.businessRegistrationNumber]).toEqual(["010-1234-5678", "123-45-67890"]);
  });

  it("설정의 단가 맵에 잘못된 값이 오면 500 이 아니라 이유를", async () => {
    const res = await save({ mapChanges: { roofShapeLossRates: { gable: 1.5 } } });
    expect([res.status, (await res.json()).error]).toEqual([400, `지붕 형태별 ${LOSS_RATE_RANGE}`]);
  });

  it("잘못 넣은 시작값은 낮출 수 있다 — 그대로 저장하면 내준 번호를 잊지 않는다", async () => {
    await save({ estimateNumberStart: 1000 });
    expect(await at("2026-12-25T03:00:00Z")).toBe("2026-1000");
    db.estimates = [];
    await save({ estimateNumberStart: 1000 });
    expect(db.settings.lastEstimateNumber).toBe("2026-1000");
    await save({ estimateNumberStart: 100 });
    expect(await at("2026-12-25T03:00:00Z")).toBe("2026-100");
  });
});

describe("견적 만들기 — 응답이 끊겨 다시 눌러도 하나", () => {
  const body = (areaM2: number) => ({ requestId, ...defaultEstimatePayload(settings, "roof", areaM2) });
  const create = async (areaM2: number, extra: Row = {}) =>
    (await import("../../app/api/sites/[id]/estimates/route")).POST(send("/", "POST", { ...body(areaM2), ...extra }), ctx("id", "s1"));
  const quick = async (pyeongPrice: number) =>
    (await import("../../app/api/sites/[id]/estimates/quick/route")).POST(send("/", "POST", { requestId, constructionType: "roof", areaM2: 100, pyeongPrice }), ctx("id", "s1"));
  beforeEach(() => { db.sites = [{ id: "s1", userId: "u1", customerName: "홍", siteAddress: "수원", photos: [] }]; });

  it("그새 고친 입력으로 바꾸고 번호는 그대로", async () => {
    expect(await (await create(100)).json()).toMatchObject({ id: requestId, estimateNumber: "2026-001", areaM2: 100 });
    expect(await (await create(120)).json()).toMatchObject({ id: requestId, estimateNumber: "2026-001", areaM2: 120 });
    expect(db.estimates).toHaveLength(1);
    expect(db.settings.lastEstimateNumber).toBe("2026-001");
  });

  it("번개 견적도", async () => {
    await quick(300_000);
    expect(await (await quick(350_000)).json()).toEqual({ id: requestId, siteId: "s1" });
    expect(db.estimates).toHaveLength(1);
    expect(db.estimates[0]).toMatchObject({ estimateNumber: "2026-001", marginMode: "pyeong", supplyPrice: Math.round(350_000 * 30.25) });
  });

  it.each([
    ["고객에게 보낸", { pdfSentAt: new Date() }],
    ["그새 고친", { updatedAt: new Date(Date.now() + 60_000) }],
    ["30분이 지난", { createdAt: new Date(Date.now() - 31 * 60_000), updatedAt: new Date(Date.now() - 31 * 60_000) }],
  ])("%s 견적은 건드리지 않고 새로 만든다", async (_n, change) => {
    await create(100);
    Object.assign(db.estimates[0], change);
    const second = await (await create(120)).json();
    expect(second).toMatchObject({ estimateNumber: "2026-002", areaM2: 120 });
    expect(second.id).not.toBe(requestId);
    expect(db.estimates[0]).toMatchObject({ id: requestId, areaM2: 100, estimateNumber: "2026-001" });
  });

  it("번호가 없거나 형식이 다르면 서버가 id 를 정한다", async () => {
    for (const bad of [undefined, null, "e1", 3]) expect((await (await create(100, { requestId: bad })).json()).id).toMatch(/^e\d$/);
  });
});

describe("견적 상세의 가격 변경", () => {
  const patch = async (body: Row) => (await import("../../app/api/estimates/[eid]/route")).PATCH(send("/", "PATCH", body), ctx("eid", "e1"));
  beforeEach(() => {
    db.estimates = [{
      id: "e1", lineItems: [], site: {}, totalCost: 5_000_000, marginRate: 0.3, marginAmount: 2_142_857, supplyPrice: 7_142_857,
      vat: 714_286, finalPrice: 7_857_143, vatIncluded: true, marginMode: "percent", areaM2: 100,
    }];
  });

  it.each([
    ["마진 금액", { marginAmount: 2_000_000_000 }],
    ["평당가", { supplyPrice: 2_000_000_000 }],
    ["최종가", { finalPrice: 2_200_000_000 }],
  ])("%s 이 21억을 넘으면 500 대신 이유를 알려 주고 저장하지 않는다", async (_n, body) => {
    const res = await patch(body);
    expect([res.status, (await res.json()).error]).toEqual([400, MONEY_TOO_LARGE_MESSAGE]);
    expect(tx.estimate.update).not.toHaveBeenCalled();
  });

  it("마진율·부가세로 넘을 때도", async () => {
    tx.estimateLineItem.findMany.mockResolvedValueOnce([{ total: 100_000_000 }]);
    expect((await patch({ marginRate: 0.99 })).status).toBe(400);
    Object.assign(db.estimates[0], { supplyPrice: 2_000_000_000, vat: 200_000_000, finalPrice: 2_000_000_000, vatIncluded: false });
    expect((await patch({ vatIncluded: true })).status).toBe(400);
    expect(tx.estimate.update).not.toHaveBeenCalled();
  });

  it("부가세를 끈 채 최종가를 다시 넣거나 되돌려도, 켜면 정했던 500만원", async () => {
    const made = calcFromFinalPrice(2_000_000, 5_000_000, true);
    expect(made.vat).not.toBe(Math.round(made.supplyPrice * 0.1)); // 1원 다른 값이라야 뜻이 있는 확인
    const off = { ...made, totalCost: 2_000_000, marginMode: "finalPrice", vatIncluded: false, finalPrice: made.supplyPrice };
    Object.assign(db.estimates[0], off);
    await patch({ finalPrice: made.supplyPrice });
    await patch({ vatIncluded: true });
    expect(db.estimates[0].finalPrice).toBe(5_000_000);

    Object.assign(db.estimates[0], off, { marginMode: "percent", marginRate: 0.2, supplyPrice: 2_500_000, vat: 250_000, finalPrice: 2_500_000 }); // [기본 마진으로]를 누른 뒤
    await patch(priceBasisBody({ ...off, marginRate: 0, areaM2: 100 }));
    await patch({ vatIncluded: true });
    expect(db.estimates[0].finalPrice).toBe(5_000_000);
    await patch({ vatIncluded: false });
    await patch({ finalPrice: 3_000_000, vat: 999 }); // 10% 와 다른 부가세는 받지 않는다
    expect(db.estimates[0].vat).toBe(300_000);
  });

  it("마진율 범위는 화면처럼 % 로 말한다", () => {
    for (const v of [0.995, 1, -1.01]) expect(() => parseMarginRate(v)).toThrow(MARGIN_RATE_RANGE);
    expect([parseMarginRate(0.99), parseMarginRate(-1)]).toEqual([0.99, -1]);
  });

  it("500만원 견적: 부가세 끔 → 항목 고침 → 켬 = 다시 500만원", () => {
    for (let price = 3_000_000; price <= 9_000_000; price += 100_000) {
      const made = { marginMode: "finalPrice", finalPrice: price, vatIncluded: true, areaM2: 100, ...calcFromFinalPrice(2_000_000, price, true) };
      const off = { ...made, vatIncluded: false, finalPrice: made.supplyPrice }; // 부가세 끄기는 저장된 부가세를 그대로 둔다
      const edited = { ...off, ...keepPrice(off, 2_300_000) };
      expect(edited.finalPrice).toBe(made.supplyPrice);
      expect(edited.supplyPrice + edited.vat).toBe(price);
      const viaForm = keepPrice(edited, 2_300_000, { vatIncluded: true });
      expect(viaForm.finalPrice).toBe(price);
    }
  });
});

describe("계산", () => {
  const compute = (over: Row, s: Row = {}) => computeEstimate({ ...settings, ...s } as PricingSettings, parseEstimateBody({ ...defaultEstimatePayload(settings, "roof", 100), ...over }));

  it("0원으로 정한 강판·단열재는 0원 줄, 템바만 '단가 미정 자재' 단가로", () => {
    const s = (over: Row) => ({ ...settings, ...over }) as PricingSettings;
    expect(getMaterialPriceSqm(s({ materialPriceSlatePerM: 0 }), "slate", "0.45")).toBe(0);
    expect(getMaterialPriceSqm(settings, "tambour", "0.45")).toBe(FACTORY_DEFAULTS.materialPricePerSqm);
    const lines = compute({ insulationTypes: ["eps", "xps"] }, { insulationPriceEps: 0 }).lineItemDrafts.filter((l) => l.name.startsWith("단열재"));
    expect(lines.map((l) => [l.unitPrice, l.total > 0])).toEqual([[0, false], [FACTORY_DEFAULTS.insulationPriceXps, true]]);
  });

  it("로스율·큰 수 안내는 화면의 단위로", () => {
    expect(() => compute({ lossRate: 1.5 })).toThrow(LOSS_RATE_RANGE);
    expect(() => compute({ lossRate: -0.1 })).toThrow(LOSS_RATE_RANGE);
    expect(() => compute({ areaM2: 200_000 })).toThrow("100,000");
    expect(() => sanitizeSettingsData({ defaultLossRate: 1.5 })).toThrow(LOSS_RATE_RANGE);
    expect(() => sanitizeSettingsData({ roofShapeLossRates: { gable: 1.2 } })).toThrow(LOSS_RATE_RANGE);
    expect(sanitizeSettingsData({ defaultLossRate: 0.1, roofShapeLossRates: { gable: 0.08 } })).toEqual({ defaultLossRate: 0.1, roofShapeLossRates: { gable: 0.08 } });
  });

  it("3명 × 2.1일 = 6.3명·일 (6.300000000000001 아님)", () => {
    const drafts = compute({ workerCount: 3, workDays: 2.1 }).lineItemDrafts;
    expect(drafts.filter((l) => l.unit === "명·일").map((l) => l.quantity)).toEqual([6.3, 6.3]);
  });

  it("'자재비 %' 미리보기 = 실제 라인 금액 (유형·단열재·견적별 단가를 바꿔도)", () => {
    for (const type of ["roof", "rooftopRoof", "steelWaterproof"] as const) {
      for (const over of [{}, { insulationTypes: ["pir"], pricingOverrides: { bendingPricePerMmPer3m: 60 } }]) {
        const payload = { ...defaultEstimatePayload(settings, type, 145.46), ...over, catalogModes: { accessory: { enabled: true, mode: "simple", simpleType: "percent", simpleValue: 0.08 } } };
        const { lineItemDrafts } = computeEstimate(settings, parseEstimateBody(payload));
        const line = lineItemDrafts.find((l) => l.unit === "%")!;
        expect(percentLine(previewMaterialBase(settings, payload), 0.08).total).toBe(line.total);
      }
    }
    expect(previewMaterialBase(settings, { areaM2: 0 })).toBe(0); // 아직 면적이 없음
  });

  it("모든 자동 라인의 금액 = 수량 × 단가 ('원래대로'가 처음 금액으로 돌아간다)", () => {
    for (const type of ["roof", "rooftopRoof", "steelWaterproof"] as const) {
      for (const area of [46.5, 100, 145.46, 330.58]) {
        for (const buildingShape of ["rectangle", "ushape"]) {
          const s = { ...settings, bendingPricePerMmPer3m: 40 }; // 3 으로 나누어떨어지지 않는 단가
          const body = { ...defaultEstimatePayload(s, type, area), buildingShape, parapetHeightCm: 30, rooftopDoorCount: 1, rooftopWindowCount: 1 };
          const { lineItemDrafts } = computeEstimate(s, parseEstimateBody({ ...body, scopeFlags: { ...body.scopeFlags, rooftopStructure: true } }));
          expect(lineItemDrafts.some((l) => l.name.includes("절곡 (2"))).toBe(type === "steelWaterproof" || buildingShape === "ushape");
          expect(lineItemDrafts.filter((l) => l.total !== Math.round(l.quantity * l.unitPrice)).map((l) => [type, area, l.name])).toEqual([]);
        }
      }
    }
  });

  it("마이너스 기타 비용은 말없이 빼지 않고 어디서 할인할지 알려 준다", () => {
    expect(() => compute({ extraCosts: [{ name: "할인", amount: -100_000 }] })).toThrow(new InputError(NEGATIVE_EXTRA_COST));
  });
});
