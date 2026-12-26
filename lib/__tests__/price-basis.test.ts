import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PricingSettings } from "@prisma/client";
import { FACTORY_DEFAULTS } from "../defaults";
import { calcFromSupplyPrice, calcTotals } from "../calculations";
import { computeEstimate, parseEstimateBody } from "../estimate-input";
import { defaultEstimatePayload } from "../estimate-defaults";
import { describeKeptPrice, keepPrice, priceBasisBody, pyeongPriceOf, type PriceBasis } from "../price-basis";

/** 정한 가격은 그대로 두고 마진이 바뀐다 (2026-12-24 사용자 결정). */

const AREA = 145.46; // 44평
function basis(over: Partial<PriceBasis>): PriceBasis {
  return { marginMode: "percent", marginRate: 0.3, marginAmount: 0, supplyPrice: 0, vat: 0, finalPrice: 0, vatIncluded: true, areaM2: AREA, ...over };
}

describe("keepPrice — 원가만 바뀔 때", () => {
  it("최종가: 850만원은 1원도 안 움직이고 마진만 바뀐다", () => {
    const prev = basis({ marginMode: "finalPrice", finalPrice: 8_500_000, supplyPrice: 7_727_273 });
    for (const cost of [5_000_000, 6_656_889, 9_000_000]) {
      const r = keepPrice(prev, cost);
      expect(r.finalPrice).toBe(8_500_000);
      expect(r.supplyPrice + r.vat).toBe(8_500_000);
      expect(r.totalCost + r.marginAmount).toBe(r.supplyPrice);
      expect(r.marginMode).toBe("finalPrice");
    }
    expect(keepPrice(prev, 9_000_000).marginAmount).toBeLessThan(0); // 손해가 되면 손해로 보인다
  });

  it("평당가: 공급가·최종가 그대로", () => {
    const prev = basis({ marginMode: "pyeong", ...calcFromSupplyPrice(6_000_000, 14_520_000, true) });
    const r = keepPrice(prev, 6_700_000);
    expect(r).toMatchObject({ marginMode: "pyeong", supplyPrice: 14_520_000, finalPrice: 15_972_000, marginAmount: 7_820_000 });
    expect(pyeongPriceOf({ ...r, areaM2: AREA })).toBe(330_000);
  });

  it("마진율: 이 견적의 마진율 그대로", () => {
    const r = keepPrice(basis({ marginRate: 0.2 }), 8_000_000);
    expect(r).toMatchObject({ marginMode: "percent", marginRate: 0.2, supplyPrice: 10_000_000, marginAmount: 2_000_000 });
  });

  it("마진 금액: 그대로, 공급가가 0 이하가 되면 마진율로 떨어진다", () => {
    const prev = basis({ marginMode: "amount", marginAmount: 2_000_000, marginRate: 0.2 });
    expect(keepPrice(prev, 8_500_000)).toMatchObject({ marginMode: "amount", marginAmount: 2_000_000, supplyPrice: 10_500_000 });
    const loss = basis({ marginMode: "amount", marginAmount: -2_000_000, marginRate: -0.25 });
    expect(keepPrice(loss, 1_000_000)).toMatchObject({ supplyPrice: 800_000, marginRate: -0.25 });
  });

  it("모르는 모드(옛 값)는 마진율 기준", () => {
    expect(keepPrice(basis({ marginMode: "" }), 7_000_000)).toMatchObject({ marginMode: "percent", supplyPrice: 10_000_000 });
  });

  it("금액 항등식 — 모든 모드에서 공급가 = 원가 + 마진, 최종가 = 공급가(+부가세)", () => {
    for (const marginMode of ["percent", "amount", "finalPrice", "pyeong"]) {
      for (const vatIncluded of [true, false]) {
        for (const cost of [1_234_567, 7_000_001, 25_000_003]) {
          const start = calcFromSupplyPrice(7_000_000, 10_000_000, vatIncluded);
          const r = keepPrice(basis({ marginMode, vatIncluded, ...start }), cost, { areaM2: 200 });
          expect(r.totalCost).toBe(cost);
          expect(r.supplyPrice).toBe(cost + r.marginAmount);
          expect(r.finalPrice).toBe(vatIncluded ? r.supplyPrice + r.vat : r.supplyPrice);
        }
      }
    }
  });
});

describe("keepPrice — 면적·부가세도 바뀔 때", () => {
  it("평당가: 33만원 × 새 평수", () => {
    const prev = basis({ marginMode: "pyeong", ...calcFromSupplyPrice(6_000_000, 14_520_000, true) });
    const r = keepPrice(prev, 7_000_000, { areaM2: 165.29 }); // 50평
    expect(r.supplyPrice).toBe(16_500_000);
    expect(pyeongPriceOf({ ...r, areaM2: 165.29 })).toBe(330_000);
  });

  it("최종가: 면적이 바뀌어도 그대로", () => {
    const prev = basis({ marginMode: "finalPrice", finalPrice: 8_500_000, supplyPrice: 7_727_273 });
    expect(keepPrice(prev, 7_000_000, { areaM2: 300 }).finalPrice).toBe(8_500_000);
  });

  it("부가세를 별도로 바꾸면 공급가를 지킨다 (상세 화면 토글과 같은 규칙)", () => {
    const prev = basis({ marginMode: "finalPrice", finalPrice: 8_500_000, supplyPrice: 7_727_273 });
    expect(keepPrice(prev, 5_000_000, { vatIncluded: false })).toMatchObject({ supplyPrice: 7_727_273, finalPrice: 7_727_273 });
  });

  it("이전 면적이 0이면 평당가를 알 수 없으니 공급가 그대로", () => {
    const prev = basis({ marginMode: "pyeong", supplyPrice: 5_000_000, areaM2: 0 });
    expect(keepPrice(prev, 3_000_000, { areaM2: 100 }).supplyPrice).toBe(5_000_000);
  });
});

it("priceBasisBody — 되돌리기는 정했던 기준만 보낸다 (최종가는 그때의 부가세와 함께)", () => {
  const e = basis({ finalPrice: 8_500_000, supplyPrice: 7_727_273, marginAmount: 1_000_000, marginRate: 0.129 });
  expect(priceBasisBody({ ...e, marginMode: "finalPrice" })).toEqual({ finalPrice: 8_500_000, vat: e.vat });
  expect(priceBasisBody({ ...e, marginMode: "pyeong" })).toEqual({ supplyPrice: 7_727_273 });
  expect(priceBasisBody({ ...e, marginMode: "amount" })).toEqual({ marginAmount: 1_000_000 });
  expect(priceBasisBody({ ...e, marginMode: "percent" })).toEqual({ marginRate: 0.129 });
});

describe("describeKeptPrice — 저장 뒤 안내", () => {
  const before = { ...basis({ marginMode: "finalPrice", finalPrice: 8_500_000, supplyPrice: 7_727_273, marginRate: 0.246 }), totalCost: 5_824_778 };
  it("최종가가 그대로면 그렇게 말하고 원가·마진 변화를 붙인다", () => {
    const after = { ...before, ...keepPrice(before, 6_656_889) };
    const d = describeKeptPrice(before, after);
    expect(d.title).toBe("최종가 그대로 8,500,000원");
    expect(d.detail).toBe("원가 +832,111원 · 마진 24.6% → 13.9%");
  });
  it("손해가 되면 손해라고 적는다", () => {
    const after = { ...before, ...keepPrice(before, 9_000_000) };
    expect(describeKeptPrice(before, after).detail).toContain("(손해)");
  });
  it("마진율 기준이면 바뀐 최종가를 보여 준다", () => {
    const p = { ...basis({ marginRate: 0.2, finalPrice: 11_000_000 }), totalCost: 8_000_000 };
    const d = describeKeptPrice(p, { ...p, ...keepPrice(p, 8_800_000) });
    expect(d.title).toBe("마진율 그대로 · 최종가 12,100,000원");
    expect(d.detail).toBe("원가 +800,000원 · 마진 20%");
  });
});

// ─── 라우트 ──────────────────────────────────────────────────────────────
const { auth, prismaMock, tx } = vi.hoisted(() => {
  const tx = {
    estimateLineItem: { deleteMany: vi.fn(), createMany: vi.fn() },
    estimate: { update: vi.fn() },
  };
  return {
    tx,
    auth: { settings: null as unknown },
    prismaMock: {
      estimate: { findFirst: vi.fn(), update: vi.fn() },
      estimateLineItem: { findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
    },
  };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: "user-1", email: null }),
  requireUserAndSettings: async () => ({ user: { id: "user-1", email: null }, settings: auth.settings }),
}));
vi.mock("@/lib/sent-pdf", () => ({ removeForEstimates: vi.fn(async () => {}) }));

const settings = {
  ...FACTORY_DEFAULTS, id: "s", userId: "user-1", companyName: "테스트지붕", companyPhone: null, companyAddress: null,
  businessRegistrationNumber: null, sealImageUrl: null, bankAccount: null, noticeText: null,
  estimateNumberStart: 1, activePresetId: null, baselineData: null, updatedAt: new Date(),
} as unknown as PricingSettings;
const EID = "est_1";
const ctx = { params: Promise.resolve({ eid: EID }) };

async function patch(body: unknown) {
  const { PATCH } = await import("../../app/api/estimates/[eid]/route");
  return PATCH(new Request(`http://localhost/api/estimates/${EID}`, { method: "PATCH", body: JSON.stringify(body) }), ctx);
}
function stored(over: Record<string, unknown>) {
  return {
    id: EID, lineItems: [], site: { customerName: "김고객", siteAddress: "서울" }, totalCost: 5_000_000,
    paymentTerms: "계약금 10% / 잔금 90%", validityDays: 30, ...basis({}), ...over,
  };
}

beforeEach(() => { vi.resetAllMocks(); prismaMock.$transaction.mockImplementation(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)); auth.settings = settings; });

describe("PATCH replace — 입력값 수정 저장", () => {
  const payload = { ...defaultEstimatePayload(settings, "roof", AREA), workerCount: 5 };
  const cost = computeEstimate(settings, parseEstimateBody(payload)).lineItemDrafts.reduce((s, l) => s + l.total, 0);
  const run = async (over: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    prismaMock.estimate.findFirst.mockResolvedValue(stored(over));
    const res = await patch({ action: "replace", ...payload, ...extra });
    expect(res.status).toBe(200);
    return tx.estimate.update.mock.calls[0][0].data;
  };

  it("850만원으로 정한 견적은 인원을 바꿔도 850만원", async () => {
    const data = await run({ marginMode: "finalPrice", finalPrice: 8_500_000, supplyPrice: 7_727_273 });
    expect(data).toMatchObject({ marginMode: "finalPrice", finalPrice: 8_500_000, totalCost: cost, marginAmount: 7_727_273 - cost });
  });

  it("평당가로 정한 견적은 공급가 그대로", async () => {
    const data = await run({ marginMode: "pyeong", supplyPrice: 14_520_000, finalPrice: 15_972_000 });
    expect(data).toMatchObject({ marginMode: "pyeong", supplyPrice: 14_520_000, finalPrice: 15_972_000 });
  });

  it("마진율 20% 견적은 설정 기본(30%)이 아니라 20% 로", async () => {
    const data = await run({ marginMode: "percent", marginRate: 0.2 });
    expect(data).toMatchObject({ marginMode: "percent", marginRate: 0.2, ...calcTotals([{ total: cost }], 0.2, true) });
  });

  it("본문에 marginRate 를 주면 그 마진율로 (percent)", async () => {
    const data = await run({ marginMode: "finalPrice", finalPrice: 8_500_000, supplyPrice: 7_727_273 }, { marginRate: 0.25 });
    expect(data).toMatchObject({ marginMode: "percent", marginRate: 0.25, ...calcTotals([{ total: cost }], 0.25, true) });
  });

  it("회사명이 없으면 저장하지 않고 code 를 돌려준다", async () => {
    auth.settings = { ...settings, companyName: "회사명을 설정에서 입력하세요가상지붕" };
    prismaMock.estimate.findFirst.mockResolvedValue(stored({}));
    const res = await patch({ action: "replace", ...payload });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("company_name_required");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});

describe("PATCH 라인 수정 — 같은 규칙", () => {
  it("평당가로 정한 견적은 라인을 +30만원 해도 최종가 그대로", async () => {
    prismaMock.estimate.findFirst.mockResolvedValue(stored({
      marginMode: "pyeong", supplyPrice: 14_520_000, finalPrice: 15_972_000,
      lineItems: [{ id: "l1", quantity: 1, unitPrice: 5_000_000, total: 5_000_000, sortOrder: 0 }],
    }));
    prismaMock.estimateLineItem.findMany.mockResolvedValue([{ total: 5_300_000 }]);
    prismaMock.estimate.update.mockResolvedValue({ id: EID });
    const res = await patch({ lineItemId: "l1", total: 5_300_000 });
    expect(res.status).toBe(200);
    expect(prismaMock.estimate.update.mock.calls[0][0].data).toMatchObject({
      marginMode: "pyeong", totalCost: 5_300_000, supplyPrice: 14_520_000, finalPrice: 15_972_000, marginAmount: 9_220_000,
    });
  });
});

describe("PATCH 부가세 토글 — 최종가로 정한 가격", () => {
  it("껐다 켜면 원래 최종가로 정확히 돌아온다 (300만~3,000만원, 10만원 단위)", async () => {
    // 저장소 흉내 — update 의 data 를 그대로 반영한다
    let row: Record<string, unknown> = stored({ totalCost: 2_000_000 });
    prismaMock.estimate.findFirst.mockImplementation(async () => row);
    prismaMock.estimate.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => (row = { ...row, ...data }));
    for (let price = 3_000_000; price <= 30_000_000; price += 100_000) {
      await patch({ finalPrice: price });
      await patch({ vatIncluded: false });
      expect(row.finalPrice).toBe(row.supplyPrice);
      await patch({ vatIncluded: true });
      expect(row.finalPrice).toBe(price); // 이전엔 271개 중 24개가 1원 어긋났다 (500만 → 5,000,001)
    }
  });
});

describe("PATCH 라인 변경 — DB 범위를 넘으면 아무것도 저장하지 않는다", () => {
  const big = () => stored({ marginRate: 0.3, lineItems: [{ id: "l1", quantity: 1, unitPrice: 5_000_000, total: 5_000_000, sortOrder: 0 }] });
  it.each([
    ["금액 수정", { lineItemId: "l1", total: 1_500_000_000 }],
    ["항목 추가", { action: "add", newLineItem: { name: "오타", quantity: 1, unitPrice: 1_500_000_000, unit: "식", category: "other" } }],
  ])("%s → 400, 라인도 합계도 그대로", async (_n, body) => {
    prismaMock.estimate.findFirst.mockResolvedValue(big());
    const res = await patch(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/[가-힣]/);
    expect(prismaMock.estimateLineItem.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.estimateLineItem.create).not.toHaveBeenCalled();
    expect(prismaMock.estimate.update).not.toHaveBeenCalled();
  });
});
