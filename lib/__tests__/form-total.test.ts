import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PricingSettings } from "@prisma/client";
import { FACTORY_DEFAULTS } from "../defaults";
import { defaultEstimatePayload } from "../estimate-defaults";
import { formTotal, formTotalChange, formTotalLabel, type FormPrice } from "../form-total";
import type { ConstructionType } from "../types";

/** 견적 입력 화면의 예상 금액 (2026-12-28) — 라우트가 실제로 저장하는 최종가와 1원도 다르면 안 된다. */

const { auth, db } = vi.hoisted(() => {
  const db = {
    site: { findFirst: vi.fn() },
    estimate: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    estimateLineItem: { deleteMany: vi.fn(), createMany: vi.fn() },
    pricingSettings: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  return { db, auth: { settings: null as unknown } };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: "user-1", email: null }),
  requireUserAndSettings: async () => ({ user: { id: "user-1", email: null }, settings: auth.settings }),
}));
vi.mock("@/lib/sent-pdf", () => ({ removeForEstimates: vi.fn(async () => {}) }));

const factory = {
  ...FACTORY_DEFAULTS, id: "s", userId: "user-1", companyName: "테스트지붕", companyPhone: null, companyAddress: null,
  businessRegistrationNumber: null, sealImageUrl: null, bankAccount: null, noticeText: null,
  estimateNumberStart: 1, lastEstimateNumber: null, activePresetId: null, baselineData: null, updatedAt: new Date(0),
} as unknown as PricingSettings;
const custom = { ...factory, defaultMarginRate: 0.275, vatIncludedByDefault: false, defaultWorkerCount: 5, substructureMode: "steel" } as PricingSettings;

const TYPES: ConstructionType[] = ["roof", "rooftopRoof", "steelWaterproof"];
const site = { id: "site1", userId: "user-1", customerName: "김고객", siteAddress: "서울", photos: [] };

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (fn: (t: typeof db) => unknown) => fn(db));
  db.$queryRaw.mockResolvedValue([]);
  db.pricingSettings.findUniqueOrThrow.mockImplementation(async () => auth.settings);
  db.site.findFirst.mockResolvedValue(site);
  db.estimate.findMany.mockResolvedValue([]);
  db.estimate.create.mockImplementation(async ({ data }: { data: unknown }) => data);
});

async function savedNew(body: unknown) {
  const { POST } = await import("../../app/api/sites/[id]/estimates/route");
  const res = await POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "site1" }) });
  return { status: res.status, data: db.estimate.create.mock.calls.at(-1)?.[0].data };
}
async function savedEdit(existing: FormPrice & Record<string, unknown>, body: object) {
  db.estimate.findFirst.mockResolvedValue({ id: "e1", site, lineItems: [], paymentTerms: "", validityDays: 30, totalCost: 5_000_000, ...existing });
  const { PATCH } = await import("../../app/api/estimates/[eid]/route");
  const res = await PATCH(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ action: "replace", ...body }) }), { params: Promise.resolve({ eid: "e1" }) });
  return { status: res.status, data: db.estimate.update.mock.calls.at(-1)?.[0].data };
}

describe("formTotal — 저장되는 값과 같다", () => {
  it("새 견적: 유형 3 × 면적 3 × 설정 2", async () => {
    for (const settings of [factory, custom]) {
      auth.settings = settings;
      for (const type of TYPES) for (const area of [57.3, 148.76, 330.58]) {
        const payload = { ...defaultEstimatePayload(settings, type, area), workerCount: 4, extraCosts: [{ name: "사다리", amount: 123_457 }] };
        const { status, data } = await savedNew(payload);
        expect(status).toBe(201);
        expect(formTotal(settings, payload)).toMatchObject({
          ok: true, finalPrice: data.finalPrice, marginRate: data.marginRate, marginMode: "percent", vatIncluded: data.vatIncluded,
        });
        expect(data.finalPrice).toBeGreaterThan(1_000_000);
      }
    }
  });

  it("수정: 정한 기준 4가지 × 면적 그대로/바뀜 × 부가세", async () => {
    auth.settings = custom;
    for (const marginMode of ["percent", "amount", "finalPrice", "pyeong"]) {
      for (const vatIncluded of [true, false]) for (const area of [148.76, 200]) {
        const existing = {
          marginMode, marginRate: 0.2, marginAmount: 2_000_000, supplyPrice: 10_000_000, vat: 1_000_000,
          finalPrice: vatIncluded ? 11_000_000 : 10_000_000, vatIncluded, areaM2: 148.76,
        };
        const payload = { ...defaultEstimatePayload(custom, "roof", area), workerCount: 6 };
        const { status, data } = await savedEdit(existing, payload);
        expect(status).toBe(200);
        expect(formTotal(custom, payload, existing)).toMatchObject({
          ok: true, finalPrice: data.finalPrice, marginRate: data.marginRate, marginMode, vatIncluded,
        });
      }
    }
  });

  it("아직 낼 수 없으면 무엇이 필요한지", () => {
    const p = defaultEstimatePayload(factory, "roof", 100);
    expect(formTotal(factory, { ...p, constructionType: null })).toMatchObject({ ok: false, needs: "type", materialBase: 0 });
    expect(formTotal(factory, { ...p, areaM2: 0 })).toMatchObject({ ok: false, needs: "area" });
  });

  it("서버가 거절할 입력이면 금액을 보여 주지 않는다", async () => {
    auth.settings = factory;
    const p = defaultEstimatePayload(factory, "roof", 100);
    for (const bad of [{ ...p, workDays: 9_999 }, { ...p, extraCosts: [{ name: "오타", amount: 2_000_000_000 }] }]) {
      expect((await savedNew(bad)).status).toBe(400);
      expect(formTotal(factory, bad)).toMatchObject({ ok: false, needs: "fix" });
    }
  });
});

describe("아래 막대의 글", () => {
  const price = (over: Partial<FormPrice>): FormPrice => ({ finalPrice: 10_000_000, marginRate: 0.3, marginMode: "percent", vatIncluded: true, ...over });

  it("부가세 여부, 정한 가격이 있으면 무엇이 고정인지", () => {
    expect(formTotalLabel(price({}))).toBe("예상 금액 · 부가세 포함");
    expect(formTotalLabel(price({ vatIncluded: false }))).toBe("예상 금액 · 부가세 별도");
    expect(formTotalLabel(price({ marginMode: "pyeong" }))).toBe("평당가 고정");
    expect(formTotalLabel(price({ marginMode: "finalPrice" }))).toBe("최종 견적가 고정");
  });

  it("가격이 달라지면 차이, 가격이 고정이면 마진", () => {
    expect(formTotalChange(price({}), price({ finalPrice: 11_052_857 }))).toEqual({ text: "▲ 1,052,857원 늘었어요", worse: false });
    expect(formTotalChange(price({}), price({ finalPrice: 9_650_000 }))).toEqual({ text: "▼ 350,000원 줄었어요", worse: false });
    expect(formTotalChange(price({ marginRate: 0.51 }), price({ marginRate: 0.452 }))).toEqual({ text: "마진 51% → 45.2%", worse: true });
    expect(formTotalChange(price({ marginRate: 0.02 }), price({ marginRate: -0.05 }))).toEqual({ text: "마진 2% → -5%", worse: true });
    expect(formTotalChange(price({}), price({ marginRate: 0.3001 }))).toBeNull();
  });

  it("100원 미만 차이는 알리지 않는다", () => {
    for (const d of [-99, -3, 3, 99]) expect(formTotalChange(price({}), price({ finalPrice: 10_000_000 + d }))).toBeNull();
    expect(formTotalChange(price({}), price({ finalPrice: 9_999_900 }))?.text).toBe("▼ 100원 줄었어요");
    expect(formTotalChange(price({ marginRate: 0.3 }), price({ finalPrice: 10_000_003, marginRate: 0.25 }))?.text).toBe("마진 30% → 25%");
  });
});
