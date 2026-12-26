/**
 * 말없이 사라지던 금액·사진 (2026-12-25) — 이름 없는 비용, 겹친 사진 저장, 먼저 열어 둔 설정 화면.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildLineItems } from "../calculations";
import { parseEstimateBody } from "../estimate-input";
import { FACTORY_DEFAULTS } from "../defaults";
import { SCREEN_OUTDATED, PRESET_CHANGED } from "../messages";
import { changedEntries, rebaseEntries } from "../settings-diff";
import type { PricingSettings } from "@prisma/client";

type Row = Record<string, unknown>;
const { db, tx, removed } = vi.hoisted(() => {
  const db: { settings: Row; site: Row | null; presets: Row[] } = { settings: {}, site: null, presets: [] };
  let clock = 0;
  const preset = (id: unknown) => db.presets.find((p) => p.id === id);
  const tx = {
    $queryRaw: vi.fn(async () => []),
    pricingSettings: {
      findUniqueOrThrow: vi.fn(async () => ({ ...db.settings })),
      update: vi.fn(async ({ data }: { data: Row }) => (db.settings = { ...db.settings, ...data })),
    },
    pricingPreset: {
      findFirst: vi.fn(async ({ where }: { where: Row }) => (preset(where.id) ? { ...preset(where.id) } : null)),
      findMany: vi.fn(async () => db.presets.map((p) => ({ ...p }))),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: Row }) => ({ ...preset(where.id) })),
      create: vi.fn(async ({ data }: { data: Row }) => { const p = { ...data, id: `p${db.presets.length + 1}`, prevSnapshotJson: null, updatedAt: new Date(++clock) }; db.presets.push(p); return { ...p }; }),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const p = Object.assign(preset(where.id)!, data, { updatedAt: new Date(++clock) });
        if (String(p.prevSnapshotJson) === "Prisma.DbNull") p.prevSnapshotJson = null; // DB 에서 다시 읽으면 null
        return { ...p };
      }),
    },
    site: {
      findFirst: vi.fn(async () => (db.site ? { ...db.site } : null)),
      findMany: vi.fn(async () => (db.site ? [{ photos: db.site.photos }] : [])),
      updateMany: vi.fn(async ({ data }: { data: Row }) => { db.site = { ...db.site, ...data }; return { count: 1 }; }),
    },
  };
  return { db, tx, removed: [] as string[] };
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

beforeEach(() => {
  vi.clearAllMocks();
  removed.length = 0;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  db.settings = { ...FACTORY_DEFAULTS, userId: "u1", companyName: "가상지붕", activePresetId: null, updatedAt: new Date(0) };
  db.site = { id: "s1", userId: "u1", photos: [] };
  db.presets = [];
});

describe("이름을 비운 비용도 견적에 들어간다", () => {
  const body = {
    constructionType: "roof", areaM2: 100, workerCount: 3, workDays: 2,
    extraCosts: [{ name: "  ", amount: 500_000 }, { name: "크레인", amount: 300_000 }, { name: "", amount: 0 }],
    catalogModes: { accessory: { enabled: true, mode: "detailed" } },
    catalogSelections: [{ category: "fastener", key: "custom_fastener_1", label: "", unit: "개", quantity: 2, unitPrice: 40_000 }],
  };
  it("금액이 있으면 정해진 이름으로, 금액 없는 줄은 뺀다", () => {
    const i = parseEstimateBody(body);
    expect(i.extraCosts).toEqual([{ name: "기타 비용", amount: 500_000 }, { name: "크레인", amount: 300_000 }]);
    expect(i.catalogSelections[0].label).toBe("추가 자재");
    const lines = buildLineItems({ ...i, scope: i.scopeFlags, settings: FACTORY_DEFAULTS as unknown as PricingSettings } as unknown as Parameters<typeof buildLineItems>[0]);
    expect(lines.find((l) => l.name === "기타 비용")?.total).toBe(500_000);
    expect(lines.find((l) => l.name.includes("추가 자재"))?.total).toBe(80_000);
  });
});

describe("현장 사진 — 바뀐 것만 저장", () => {
  const url = (n: string) => `https://x.supabase.co/storage/v1/object/public/site-photos/u1/${n}.jpg`;
  const patch = async (body: unknown) => {
    const { PATCH } = await import("../../app/api/sites/[id]/route");
    return PATCH(new Request("http://localhost/api/sites/s1", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "s1" }) });
  };
  const saved = () => (db.site!.photos as { url: string }[]).map((p) => p.url);

  it("늦게 끝난 업로드가 그새 추가된 사진을 지우지 않는다", async () => {
    db.site!.photos = [{ url: url("a"), memo: "정면" }];
    expect((await patch({ addPhotos: [{ url: url("b"), memo: "" }] })).status).toBe(200); // 다시 연 화면
    expect((await patch({ addPhotos: [{ url: url("c"), memo: "" }] })).status).toBe(200); // 먼저 시작한 업로드
    expect(saved()).toEqual([url("a"), url("b"), url("c")]);
    expect((db.site!.photos as { memo?: string }[])[0].memo).toBe("정면");
    expect(removed).toEqual([]);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2); // 행 잠금
  });

  it("삭제는 그 사진만 — 목록에 없는 주소로는 파일을 지우지 않는다", async () => {
    db.site!.photos = [{ url: url("a") }, { url: url("b") }, { url: url("c") }];
    await patch({ removePhotoUrl: url("b") });
    expect(saved()).toEqual([url("a"), url("c")]);
    expect(removed).toEqual(["u1/b.jpg"]);
    expect((await patch({ removePhotoUrl: url("zzz") })).status).toBe(200);
    expect(removed).toEqual(["u1/b.jpg"]);
  });

  it("같은 사진을 두 번 보내도 한 장, 100장을 넘으면 거절하고 그대로 둔다", async () => {
    await patch({ addPhotos: [{ url: url("a") }] });
    await patch({ addPhotos: [{ url: url("a") }] });
    expect(saved()).toEqual([url("a")]);
    db.site!.photos = Array.from({ length: 99 }, (_, i) => ({ url: url(`p${i}`) }));
    const res = await patch({ addPhotos: [{ url: url("x") }, { url: url("y") }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("100장");
    expect(saved()).toHaveLength(99);
  });

  it("목록을 통째로 보내는 예전 화면은 거절한다", async () => {
    db.site!.photos = [{ url: url("a") }];
    const res = await patch({ photos: [] });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(SCREEN_OUTDATED);
    expect(saved()).toEqual([url("a")]);
    expect(removed).toEqual([]);
  });

  it("고객 정보만 고칠 때는 사진을 건드리지 않는다 · 없는 현장은 404", async () => {
    db.site!.photos = [{ url: url("a") }];
    await patch({ customerName: "홍길동" });
    expect(tx.site.updateMany).toHaveBeenCalledWith({ where: { id: "s1", userId: "u1" }, data: { customerName: "홍길동" } });
    db.site = null;
    expect((await patch({ addPhotos: [{ url: url("b") }] })).status).toBe(404);
  });
});

describe("설정 — 바꾼 칸만 저장", () => {
  const post = async (body: unknown) => {
    const { POST } = await import("../../app/api/settings/route");
    return POST(new Request("http://localhost/api/settings", { method: "POST", body: JSON.stringify(body) }));
  };

  it("먼저 열어 둔 화면에서 계좌만 저장해도 그새 바뀐 단가가 남는다", async () => {
    db.settings = { ...db.settings, dailyWage: 350_000, catalogPrices: { a: 111 }, activePresetId: "p1" };
    const res = await post({ bankAccount: "신한 1", mapChanges: { catalogPrices: { b: 222 } }, basePresetId: "p1", saveList: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ dailyWage: 350_000, bankAccount: "신한 1", catalogPrices: { a: 111, b: 222 } });
  });

  it("맵에서 null 은 지움(앱 기본값), 모르는 맵은 버린다", async () => {
    db.settings.catalogPrices = { a: 1, b: 2 };
    db.settings.catalogDefaults = { finishing: { simpleValue: 10 }, gutter: { simpleValue: 20 } };
    await post({ basePresetId: null, saveList: true, mapChanges: { catalogPrices: { a: null }, catalogDefaults: { gutter: { simpleValue: 30 } }, baselineData: { x: 1 } } });
    expect(db.settings.catalogPrices).toEqual({ b: 2 });
    expect(db.settings.catalogDefaults).toEqual({ finishing: { simpleValue: 10 }, gutter: { simpleValue: 30 } });
    expect(tx.pricingSettings.update.mock.calls[0][0].data).not.toHaveProperty("baselineData");
  });

  it("다른 화면에서 단가표를 바꿨으면 저장하지 않는다 ('표준'에 '겨울' 단가가 들어가지 않게)", async () => {
    db.settings.activePresetId = "winter";
    const res = await post({ dailyWage: 1, basePresetId: "standard", saveList: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: PRESET_CHANGED, code: "settings_stale" });
    expect(tx.pricingSettings.update).not.toHaveBeenCalled();
  });

  it.each([
    ["단가를 통째로 보내는 화면", { companyName: "가상지붕", dailyWage: 300_000 }],
    ["단가표를 따로 저장하는 화면", { dailyWage: 310_000, basePresetId: null, newPresetName: "겨울" }],
  ])("배포 전에 열어 둔 화면은 거절한다 — %s", async (_n, body) => {
    const res = await post(body);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: SCREEN_OUTDATED, code: "settings_stale" });
    expect(tx.pricingSettings.update).not.toHaveBeenCalled();
  });
});

describe("설정 비교·합치기 (lib/settings-diff)", () => {
  it("바꾼 칸만, 지운 칸은 null", () => {
    expect(changedEntries({ a: 1, b: 3, d: 4 }, { a: 1, b: 2, c: 9 })).toEqual({ b: 3, c: null, d: 4 });
    expect(changedEntries({ g: { simpleValue: 1 } }, { g: { simpleValue: 1 } })).toEqual({});
  });
  it("저장하는 사이 더 친 칸은 남고 나머지는 서버 값", () => {
    const sent = { wage: 300, van: 10, note: "가" };
    const server = { wage: 350, van: 10, note: "가", extra: 5 };
    expect(rebaseEntries<Record<string, unknown>>({ wage: 300, van: 20, note: "가" }, sent, server)).toEqual({ wage: 350, van: 20, note: "가", extra: 5 });
    expect(rebaseEntries<Record<string, unknown>>({ wage: 300, note: "가" }, sent, server)).toEqual({ wage: 350, note: "가", extra: 5 }); // 그새 지운 칸
  });
});
