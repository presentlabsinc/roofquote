/**
 * 돈 계산 엔진 핵심 테스트 — 2026-06-12 외부 감사 백로그 2번.
 * 절곡 OPEN DECISION 확정(절곡 단가 = 자재+가공 포함, finishingMethods 부재별)
 * 기준의 수식을 고정한다. 이 테스트가 깨지면 과거 견적과 다른 숫자가 나온다는 뜻.
 */
import { describe, expect, it } from "vitest";
import type { PricingSettings } from "@prisma/client";
import {
  buildLineItems,
  bendingLine,
  calcFromFinalPrice,
  calcTotals,
  distributeMarginForDisplay,
  resolveEffectiveLossRate,
  type BuildLineItemsInput,
} from "../calculations";

// ─── 픽스처 ──────────────────────────────────────────────────────────

const baseSettings = {
  id: "s1",
  userId: "u1",
  companyName: "테스트지붕",
  companyPhone: null,
  companyAddress: null,
  businessRegistrationNumber: null,
  sealImageUrl: null,
  bankAccount: null,
  noticeText: null,
  materialPricePerSqm: 30000,
  accessoryRate: 0.15,
  materialPriceSlatePerM: 8100,
  materialPriceV250PerM: 8100,
  materialPriceZinc250PerM: 8100,
  materialPriceGeneralTilePerM: 8600,
  materialPriceTraditionalTilePerM: 8600,
  materialPriceRealZincPerM: 12000,
  materialPriceParapetPerM: 12200,
  materialPriceOverlayPanelPerM: 13300,
  materialPriceTambourPerM: 0,
  materialWidths: {},
  accessoryLengths: {},
  ridgePricePerM: 25000,
  eavePricePerM: 20000,
  gutterPricePerM: 5000,
  removalPricePerSqm: 8000,
  wasteDisposalCost: 1000000,
  dailyWage: 300000,
  defaultWorkerCount: 3,
  skyliftDailyCost: 500000,
  ladderTruckDailyCost: 300000,
  scaffoldDailyCost: 150000,
  scaffoldPricePerSqmDay: 3000,
  baseTransportCost: 100000,
  parapetMultiplier: 1.4,
  defaultLossRate: 0.15,
  useLossRateByDefault: false,
  lossRateMode: "auto",
  substructureMode: "wood",
  substructureWoodPricePerSqm: 30000,
  substructureSteelPricePerSqm: 40000,
  substructureWoodPricePerPiece: 3333,
  substructureWoodPiecesPerSqm: 1.4,
  substructureSteelPricePerPiece: 14000,
  substructureSteelPiecesPerSqm: 0.76,
  drainHolePrice: 200000,
  stainlessDrainPricePerM: 50000,
  capBendingPricePerM: 5000,
  denjoPricePerUnit: 700000,
  endCapPrice: 3500,
  peFoamPricePerSqm: 1000,
  downspoutUnitPrice: 50000,
  bendingPricePerMmPer3m: 36,
  bendingWidthRidge: 350,
  bendingWidthEave: 250,
  bendingWidthCap: 200,
  bendingWidthMishi: 150,
  bendingWidthFlashing: 200,
  bendingWidthValley: 300,
  bendingWidthSnowGuard: 180,
  bendingWidthFascia: 200,
  screwLargePrice: 300,
  screwSmallPrice: 100,
  screwLargePerBag: 100,
  screwSmallPerBag: 100,
  siliconePrice: 5000,
  screwLargePerSqm: 2,
  screwSmallPerBendM: 3.3,
  siliconeCoverageM: 6,
  insulationPricePerSqm: 15000,
  insulationPriceEps: 4000,
  insulationPriceXps: 11000,
  insulationPricePir: 16000,
  insulationPriceThermalReflect: 6000,
  insulationUnitAreas: {},
  baselineData: null,
  catalogDefaults: {},
  mealCostPerPersonMeal: 20000,
  lodgingCostPerPersonNight: 35000,
  teamExpenseAmount: 150000,
  insuranceRateOfLabor: 0.05,
  defaultMarginRate: 0.25,
  vatIncludedByDefault: false,
  marginMaterialRatio: 0.5,
  marginLaborRatio: 0.25,
  marginProfitRatio: 0.25,
  estimateNumberStart: 1,
  updatedAt: new Date(),
} as unknown as PricingSettings;

function baseInput(over: Partial<BuildLineItemsInput> = {}): BuildLineItemsInput {
  return {
    settings: baseSettings,
    constructionType: "roof",
    materialType: "zinc250",
    thickness: "0.45",
    areaM2: 100,
    scope: {},
    workerCount: 3,
    workDays: 2,
    gutterLengthM: 0,
    skyliftDays: 0,
    ladderTruckDays: 0,
    scaffoldDays: 0,
    ...over,
  };
}

// ─── calcTotals — 매출 대비 마진 ─────────────────────────────────────

describe("calcTotals (매출 대비 마진)", () => {
  it("원가 800만 + 마진율 20% → 공급가 1,000만 / 마진 200만", () => {
    const t = calcTotals([{ total: 8_000_000 }], 0.2, false);
    expect(t.totalCost).toBe(8_000_000);
    expect(t.supplyPrice).toBe(10_000_000);
    expect(t.marginAmount).toBe(2_000_000);
    expect(t.vat).toBe(1_000_000);
    expect(t.finalPrice).toBe(10_000_000); // VAT 별도
  });

  it("VAT 포함이면 finalPrice = 공급가 + VAT", () => {
    const t = calcTotals([{ total: 8_000_000 }], 0.2, true);
    expect(t.finalPrice).toBe(11_000_000);
  });

  it("마진율 99% 클램프 — 공급가 폭발 방지", () => {
    const t = calcTotals([{ total: 1_000_000 }], 1.5, false);
    expect(t.supplyPrice).toBe(Math.round(1_000_000 / 0.01));
  });

  it("라인 없으면 전부 0", () => {
    const t = calcTotals([], 0.25, false);
    expect(t.totalCost).toBe(0);
    expect(t.supplyPrice).toBe(0);
  });
});

// ─── calcFromFinalPrice — 최종가 역산 ────────────────────────────────

describe("calcFromFinalPrice (최종가 역산)", () => {
  it("VAT 별도: 원가 800만 / 최종가 1,000만 → 마진율 20%", () => {
    const r = calcFromFinalPrice(8_000_000, 10_000_000, false);
    expect(r.supplyPrice).toBe(10_000_000);
    expect(r.marginAmount).toBe(2_000_000);
    expect(r.marginRate).toBeCloseTo(0.2, 10);
  });

  it("VAT 포함: 최종가 1,100만 → 공급가 1,000만 + VAT 100만", () => {
    const r = calcFromFinalPrice(8_000_000, 11_000_000, true);
    expect(r.supplyPrice).toBe(10_000_000);
    expect(r.vat).toBe(1_000_000);
    expect(r.marginRate).toBeCloseTo(0.2, 10);
  });

  it("손해 견적 (최종가 < 원가) — 음수 마진율 허용", () => {
    const r = calcFromFinalPrice(10_000_000, 9_000_000, false);
    expect(r.marginAmount).toBe(-1_000_000);
    expect(r.marginRate).toBeLessThan(0);
  });

  it("calcTotals 와 왕복 일관성: rate → final → rate", () => {
    const t = calcTotals([{ total: 7_777_777 }], 0.23, true);
    const back = calcFromFinalPrice(t.totalCost, t.finalPrice, true);
    expect(back.marginRate).toBeCloseTo(0.23, 2);
  });
});

// ─── bendingLine — 절곡 공식 (자재비+가공비 포함 단가) ───────────

describe("bendingLine", () => {
  it("넓이mm × 단가(원/mm·3m) × 길이/3 — 금액은 수량 × 단가", () => {
    expect(bendingLine(350, 10, 36)).toEqual({ quantity: 10, unitPrice: 4_200, total: 42_000 });
    expect(bendingLine(350, 12, 40)).toEqual({ quantity: 12, unitPrice: 4_667, total: 56_004 });
    expect(bendingLine(200, 0.6, 36)).toEqual({ quantity: 0.6, unitPrice: 2_400, total: 1_440 });
  });
  it("값이 0 이면 0", () => {
    expect([bendingLine(0, 10, 36), bendingLine(350, 0, 36), bendingLine(350, 10, 0)].map((l) => l.total)).toEqual([0, 0, 0]);
  });
});

// ─── resolveEffectiveLossRate ────────────────────────────────────────

describe("resolveEffectiveLossRate", () => {
  it("auto + 박공 → 형태별 7%", () => {
    expect(resolveEffectiveLossRate("auto", "gable", 0.15)).toBe(0.07);
  });

  it("auto + 지붕형태 없음 → manual 폴백", () => {
    expect(resolveEffectiveLossRate("auto", null, 0.15)).toBe(0.15);
  });

  it("manual 모드는 형태 무시", () => {
    expect(resolveEffectiveLossRate("manual", "gable", 0.2)).toBe(0.2);
  });
});

// ─── distributeMarginForDisplay — 고객 PDF 마진 분배 ─────────────────

const ratios = { material: 0.5, labor: 0.25, profit: 0.25 };

function li(category: string, total: number, name = category) {
  return { category, name, quantity: 1, unit: "식", unitPrice: total, total };
}

describe("distributeMarginForDisplay", () => {
  it("합계 불변식: 분배 후 합 === 원가 + 마진 (라운딩 스윕 ±1원 보정)", () => {
    const items = [li("material", 3_333_333), li("labor", 1_111_111), li("equipment", 777_777)];
    const margin = 1_234_567; // 일부러 안 나눠떨어지는 값
    const out = distributeMarginForDisplay(items, margin, ratios);
    const target = 3_333_333 + 1_111_111 + 777_777 + margin;
    expect(out.reduce((s, i) => s + i.total, 0)).toBe(target);
    expect(out.find((i) => i.synthetic)?.name).toBe("이윤");
  });

  it("자재 라인 없으면 자재 몫이 인건비로 spill — 합계 불변", () => {
    const items = [li("labor", 2_000_000), li("equipment", 500_000)];
    const margin = 900_000;
    const out = distributeMarginForDisplay(items, margin, ratios);
    expect(out.reduce((s, i) => s + i.total, 0)).toBe(2_500_000 + margin);
    // 장비 라인은 분배 대상 아님 — 원금 그대로
    expect(out.find((i) => i.category === "equipment")?.total).toBe(500_000);
  });

  it("자재·인건비 둘 다 없으면 전액 이윤 라인으로", () => {
    const items = [li("equipment", 1_000_000)];
    const margin = 300_000;
    const out = distributeMarginForDisplay(items, margin, ratios);
    const profit = out.find((i) => i.synthetic);
    expect(profit?.total).toBe(300_000);
  });

  it("비율 합 ≠ 100% (60/30/30) 도 정규화되어 합계 불변", () => {
    const items = [li("material", 1_000_000), li("labor", 1_000_000)];
    const margin = 600_000;
    const out = distributeMarginForDisplay(items, margin, { material: 0.6, labor: 0.3, profit: 0.3 });
    expect(out.reduce((s, i) => s + i.total, 0)).toBe(2_000_000 + margin);
  });

  it("내부 라인 원본은 수정하지 않음 (새 배열 반환)", () => {
    const items = [li("material", 1_000_000)];
    distributeMarginForDisplay(items, 500_000, ratios);
    expect(items[0].total).toBe(1_000_000);
  });
});

// ─── buildLineItems — finishingMethods (절곡/기성품, 2026-06-12 확정) ─

describe("buildLineItems — 용마루 마감 방식", () => {
  // areaM2 100, 건물형태 미선택 → ㅁ자 기본 (2026-07-07): 둘레 35.5 + 처마 4 = 39.5m,
  // 장변 11.9m → 용마루(박공 기본) = 11.9m

  it("징크250 기본 = 절곡: 용마루 절곡 라인 하나만 (마감 m당 라인 없음 — 이중 계산 회귀 방지)", () => {
    const items = buildLineItems(baseInput({ scope: { ridge: true } }));
    const ridgeBend = items.find((i) => i.name.startsWith("용마루 절곡"));
    expect(ridgeBend).toBeDefined();
    // 350mm × 36원 × (11.9m/3) = 49,980원
    expect(ridgeBend?.quantity).toBe(11.9);
    expect(ridgeBend?.total).toBe(49_980);
    expect(items.find((i) => i.name === "용마루 마감")).toBeUndefined();
    expect(items.find((i) => i.name.startsWith("용마루 (기성품"))).toBeUndefined();
  });

  it("일반기와 기본 = 기성품: 3m 규격 개수 환산 (11.9m → 4개 × 고전 14,300원)", () => {
    const items = buildLineItems(baseInput({ materialType: "generalTile", scope: { ridge: true } }));
    const ready = items.find((i) => i.name.startsWith("용마루 (기성품"));
    expect(ready).toBeDefined();
    expect(ready?.quantity).toBe(4); // ceil(11.9 / 3)
    expect(ready?.unitPrice).toBe(14_300); // 카탈로그 용마루 (고전)
    expect(ready?.total).toBe(57_200);
    expect(items.find((i) => i.name.startsWith("용마루 절곡"))).toBeUndefined();
  });

  it("건물형태 ㄱ자 선택 시 둘레·용마루가 ㅁ자 기본보다 커짐 (형태가 계산에 반영)", () => {
    const rect = buildLineItems(baseInput({ scope: { ridge: true } }));
    const lshape = buildLineItems(baseInput({ scope: { ridge: true }, buildingShape: "lshape" }));
    const rectRidge = rect.find((i) => i.name.startsWith("용마루 절곡"))!;
    const lRidge = lshape.find((i) => i.name.startsWith("용마루 절곡"))!;
    expect(lRidge.total).toBeGreaterThan(rectRidge.total); // ㄱ자 둘레계수 5.0 > ㅁ자 4.2
    // ㄱ자는 프래싱 절곡도 생김 (꺾임 2곳), ㅁ자는 없음
    expect(lshape.find((i) => i.name.startsWith("프래싱 절곡"))).toBeDefined();
    expect(rect.find((i) => i.name.startsWith("프래싱 절곡"))).toBeUndefined();
  });

  it("명시적 override 가 자재 default 를 이김 (기와 + 절곡 지정)", () => {
    const items = buildLineItems(baseInput({
      materialType: "generalTile",
      scope: { ridge: true },
      finishingMethods: { ridge: "bending" },
    }));
    expect(items.find((i) => i.name.startsWith("용마루 절곡"))).toBeDefined();
    expect(items.find((i) => i.name.startsWith("용마루 (기성품"))).toBeUndefined();
  });

  it("징크250 + 기성품 지정 → 멀티용마루 (혼용 케이스)", () => {
    const items = buildLineItems(baseInput({
      scope: { ridge: true },
      finishingMethods: { ridge: "ready" },
    }));
    const ready = items.find((i) => i.name.startsWith("용마루 (기성품"));
    expect(ready?.name).toContain("멀티용마루");
    expect(ready?.unitPrice).toBe(13_200);
  });

  it("카탈로그 상세에서 이미 용마루를 골랐으면 자동 기성품 라인 생략 (중복 방지 가드)", () => {
    const items = buildLineItems(baseInput({
      scope: { ridge: true },
      finishingMethods: { ridge: "ready" },
      catalogModes: { finishing: { enabled: true, mode: "detailed" } },
      catalogSelections: [{
        category: "finishing", key: "multiRidge", label: "멀티용마루",
        unit: "개", quantity: 2, unitPrice: 13_200,
      }],
    }));
    expect(items.find((i) => i.name.startsWith("용마루 (기성품"))).toBeUndefined();
    expect(items.find((i) => i.name === "멀티용마루")?.total).toBe(26_400); // 선택 라인은 그대로
  });

  it("마감재 그룹이 심플/꺼짐이면 남은 용마루 선택은 무시되고 자동 라인이 나온다 (용마루 통째 누락 회귀)", () => {
    const sel = [{ category: "finishing" as const, key: "multiRidge", label: "멀티용마루", unit: "개", quantity: 2, unitPrice: 13_200 }];
    for (const finishing of [{ enabled: true, mode: "simple" as const }, { enabled: false, mode: "detailed" as const }]) {
      const items = buildLineItems(baseInput({
        scope: { ridge: true }, finishingMethods: { ridge: "ready" },
        catalogModes: { finishing }, catalogSelections: sel,
      }));
      expect(items.find((i) => i.name.startsWith("용마루 (기성품"))).toBeDefined();
    }
  });

  it("scope.ridge 꺼져 있으면 어떤 용마루 라인도 없음", () => {
    const items = buildLineItems(baseInput({ scope: {} }));
    expect(items.find((i) => i.name.includes("용마루"))).toBeUndefined();
  });
});

describe("buildLineItems — 파라펫 분리 (스틸방수 난간)", () => {
  // 사용자 측정 관행: 시공면적에 난간(벽 양면) 면적 포함. 안쪽 절반 = 파라펫 자재로 분리.
  const steelInput = () => baseInput({
    constructionType: "steelWaterproof", materialType: "parapet",
    areaM2: 100, scope: { handrail: true, cap: true },
    railPerimeterM: 20, parapetHeightCm: 100, // 안쪽 면 = 20 × 1.0 = 20㎡
  });

  it("본 강판 = 시공면적 − 난간 안쪽 절반, 파라펫 라인 = 그 절반 (합계 = 시공면적, 추가 아님)", () => {
    const items = buildLineItems(steelInput());
    const main = items.find((i) => i.name.includes("스틸방수 시공"));
    const parapet = items.find((i) => i.name === "파라펫 (난간 안쪽)");
    expect(main?.quantity).toBe(80);       // 100 − 20
    expect(parapet?.quantity).toBe(20);    // 분리된 안쪽 면
    expect((main?.quantity ?? 0) + (parapet?.quantity ?? 0)).toBe(100); // 이중 없음
  });

  it("난간 미선택이면 파라펫 라인 없음 + 본 강판 전체 면적", () => {
    const items = buildLineItems(baseInput({
      constructionType: "steelWaterproof", materialType: "parapet", areaM2: 100,
    }));
    expect(items.find((i) => i.name === "파라펫 (난간 안쪽)")).toBeUndefined();
    expect(items.find((i) => i.name.includes("스틸방수 시공"))?.quantity).toBe(100);
  });
});

describe("buildLineItems — 미시 마감 방식 (스틸방수)", () => {
  const steelInput = (finishing?: BuildLineItemsInput["finishingMethods"]) => baseInput({
    constructionType: "steelWaterproof",
    materialType: "parapet",
    scope: { handrail: true, cap: true },
    railPerimeterM: 20,
    parapetHeightCm: 60,
    finishingMethods: finishing,
  });

  it("기본 = 절곡: 미시 절곡 라인 생성", () => {
    const items = buildLineItems(steelInput());
    expect(items.find((i) => i.name.startsWith("미시 절곡"))).toBeDefined();
  });

  it("기성품 지정 → 미시 절곡 생략, 두겁 절곡은 유지", () => {
    const items = buildLineItems(steelInput({ mishi: "ready" }));
    expect(items.find((i) => i.name.startsWith("미시 절곡"))).toBeUndefined();
    expect(items.find((i) => i.name.startsWith("두겁 절곡"))).toBeDefined();
  });
});

describe("buildLineItems — 카탈로그 3그룹 (마감재/부자재/물받이 부속)", () => {
  it("지붕 기본값: 부자재 8% + 절곡 3,000원/㎡ > 기성품 1,000원/㎡ (둘 다 체크, 절곡이 더 많이 듦)", () => {
    const items = buildLineItems(baseInput());
    const accessory = items.find((i) => i.name.includes("부자재"));
    expect(accessory).toBeDefined();
    expect(accessory?.name).toContain("(심플)");
    // 부자재 % base: 강판 1,160,000 (100㎡ × 11,600) + 스크류 대 60,000 (200개 × 300) = 1,220,000
    // 절곡 ㎡당 3,000 (샘플 후레싱 고객가 3,200~9,300원/㎡ → 원가 근사, 2026-07-07 %→㎡당 전환)
    const finishing = items.find((i) => i.name.includes("마감재"));
    const bending = items.find((i) => i.name === "절곡 (심플)");
    expect(finishing?.total).toBe(100_000); // 100㎡ × 1,000
    expect(bending?.total).toBe(300_000);   // 100㎡ × 3,000
    expect(accessory?.total).toBe(97_600);  // 1,220,000 × 8%
    expect(bending!.total).toBeGreaterThan(finishing!.total);
    expect(items.find((i) => i.total === 0)).toBeUndefined(); // 0원 라인 금지
  });

  it("% 기준은 전체 자재 라인 합 — 하지 포함 시 부자재(%) 금액도 커짐", () => {
    const withSub = buildLineItems(baseInput({ substructureType: "wood" }));
    const withoutSub = buildLineItems(baseInput());
    const accWith = withSub.find((i) => i.name.includes("부자재"))!.total;
    const accWithout = withoutSub.find((i) => i.name.includes("부자재"))!.total;
    // base = 강판 1,160,000 + 스크류 대 60,000 + 하지 목재(140개 × 3,333 = 466,620)
    expect(accWith).toBe(8 * Math.round((1_160_000 + 60_000 + 140 * 3333) / 100));
    expect(accWith).toBeGreaterThan(accWithout);
  });

  it("스틸방수 기본값: 절곡 3,000원/㎡ 체크, 마감재(기성품) 해제", () => {
    const items = buildLineItems(baseInput({
      constructionType: "steelWaterproof", materialType: "parapet",
    }));
    const bending = items.find((i) => i.name === "절곡 (심플)");
    expect(bending?.total).toBe(300_000); // 100㎡ × 3,000
    expect(items.find((i) => i.name.includes("마감재"))).toBeUndefined();
    // 물받이 부속도 스틸방수에선 기본 해제 (배수로는 시공 범위에서 별도)
    expect(items.find((i) => i.name.includes("물받이 부속"))).toBeUndefined();
  });

  it("마감재 상세 모드: 기성품(용마루) 항목 선택 (절곡은 별도 그룹)", () => {
    const items = buildLineItems(baseInput({
      catalogModes: { finishing: { enabled: true, mode: "detailed" } },
      catalogSelections: [
        { category: "finishing", key: "multiRidge", label: "멀티용마루", unit: "개", quantity: 2, unitPrice: 13_200 },
      ],
    }));
    expect(items.find((i) => i.name === "멀티용마루")?.total).toBe(26_400);
  });

  it("절곡 그룹 상세 = 총 넓이(mm) × 절곡단가 (횟수별 아이템 아님)", () => {
    const items = buildLineItems(baseInput({
      catalogModes: { bending: { enabled: true, mode: "detailed", simpleQty: 700 } },
    }));
    const bend = items.find((i) => i.name.startsWith("절곡"));
    expect(bend).toBeDefined();
    expect(bend?.total).toBe(700 * 36); // 넓이 700mm × 36원 = 25,200
    expect(bend?.unit).toBe("mm");
  });

  it("절곡 그룹 넓이 0 → 라인 없음", () => {
    const items = buildLineItems(baseInput({
      catalogModes: { bending: { enabled: true, mode: "detailed", simpleQty: 0 } },
    }));
    expect(items.find((i) => i.name.startsWith("절곡"))).toBeUndefined();
  });

  it("그룹 체크 해제 시 상세 선택 항목도 전부 제외", () => {
    const items = buildLineItems(baseInput({
      catalogModes: { accessory: { enabled: false, mode: "detailed" } },
      catalogSelections: [
        { category: "fastener", key: "custom_fastener_1", label: "피스", unit: "개", quantity: 100, unitPrice: 300 },
      ],
    }));
    expect(items.find((i) => i.name === "피스")).toBeUndefined();
    expect(items.find((i) => i.name.includes("부자재"))).toBeUndefined();
  });

  it("물받이 부속 심플 perM — 물받이 길이 없으면 라인 없음, 있으면 길이 × 단가", () => {
    const without = buildLineItems(baseInput());
    expect(without.find((i) => i.name.includes("물받이 부속"))).toBeUndefined();
    const withGutter = buildLineItems(baseInput({ gutterMode: "front", gutterLengthM: 10 }));
    const line = withGutter.find((i) => i.name.includes("물받이 부속"));
    expect(line?.total).toBe(20_000); // 10m × 2,000원
  });
});

describe("buildLineItems — 하지 (개수 × 개당단가 × 계수)", () => {
  it("목재: 100㎡ × 1.4개/㎡ = 140개 × 3,333원", () => {
    const items = buildLineItems(baseInput({ substructureType: "wood" }));
    const sub = items.find((i) => i.name === "목재 하지");
    expect(sub).toBeDefined();
    expect(sub?.quantity).toBe(140); // ceil(100 × 1.4)
    expect(sub?.unit).toBe("개");
    expect(sub?.unitPrice).toBe(3333);
    expect(sub?.total).toBe(140 * 3333);
  });

  it("철재: 100㎡ × 0.76개/㎡ = 76개 × 14,000원 (업자용 단가)", () => {
    const items = buildLineItems(baseInput({ substructureType: "steel" }));
    const sub = items.find((i) => i.name === "철재 하지");
    expect(sub?.quantity).toBe(76); // ceil(100 × 0.76)
    expect(sub?.unitPrice).toBe(14000);
    expect(sub?.total).toBe(76 * 14000);
  });

  it("개수는 올림 (발주 단위) — 50㎡ × 1.4 = 70개", () => {
    const items = buildLineItems(baseInput({ areaM2: 50, substructureType: "wood" }));
    expect(items.find((i) => i.name === "목재 하지")?.quantity).toBe(70);
  });

  it("로스율은 하지 개수에 영향 없음 (계수가 곧 소비 규칙)", () => {
    const withLoss = buildLineItems(baseInput({ substructureType: "wood", applyLossRate: true, lossRate: 0.2 }));
    expect(withLoss.find((i) => i.name === "목재 하지")?.quantity).toBe(140); // 로스 무관
  });

  it("substructureType 없으면 하지 라인 없음", () => {
    const items = buildLineItems(baseInput());
    expect(items.find((i) => i.name.includes("하지"))).toBeUndefined();
  });

  it("override 로 개당 단가 변경 시 반영", () => {
    const items = buildLineItems(baseInput({
      substructureType: "wood",
      pricingOverrides: { substructureWoodPricePerPiece: 4000 },
    }));
    expect(items.find((i) => i.name === "목재 하지")?.unitPrice).toBe(4000);
  });
});

describe("buildLineItems — 소모품 계수 (설정값에서 읽음)", () => {
  // 소모품은 buildingShape 있을 때만 자동 생성.
  it("스크류 대 = 면적 × screwLargePerSqm (설정값)", () => {
    const items = buildLineItems(baseInput({
      buildingShape: "rectangle",
      settings: { ...baseSettings, screwLargePerSqm: 5 } as typeof baseSettings,
    }));
    // 100㎡ × 5 = 500개
    expect(items.find((i) => i.name === "스크류 (대)")?.quantity).toBe(500);
  });

  it("실리콘 = ceil(접합부 ÷ siliconeCoverageM)", () => {
    // 절곡 라인이 있어야 접합부 길이가 생김 — ridge bending (8m) 사용
    const items = buildLineItems(baseInput({
      buildingShape: "rectangle",
      scope: { ridge: true },
      settings: { ...baseSettings, siliconeCoverageM: 4 } as typeof baseSettings,
    }));
    const silicone = items.find((i) => i.name === "실리콘");
    // 용마루 절곡 8m ÷ 4 = 2개 (다른 절곡 없으면)
    expect(silicone).toBeDefined();
    expect(silicone!.quantity).toBeGreaterThan(0);
  });

  it("buildingShape 없어도 소모품 자동 생성 — 면적만으로 근사 견적 (2026-06-17)", () => {
    const items = buildLineItems(baseInput());
    // 스크류 대 = 면적 기반: 100㎡ × 2개/㎡ = 200개
    expect(items.find((i) => i.name === "스크류 (대)")?.quantity).toBe(200);
    // 접합부 길이 0 (절곡·물받이 없음) → 실리콘 라인 없음 (0개 라인 금지)
    expect(items.find((i) => i.name === "실리콘")).toBeUndefined();
  });
});

describe("buildLineItems — 부대비용 (경비 토글)", () => {
  // baseInput: workerCount 3, workDays 2 → 인건비 1,800,000.

  it("제경비(산재·고용) 기본 ON = 노무비 × 5%", () => {
    const items = buildLineItems(baseInput());
    const ins = items.find((i) => i.name.startsWith("제경비"));
    expect(ins).toBeDefined();
    expect(ins?.total).toBe(90000); // 1,800,000 × 0.05
  });

  it("제경비 OFF → 라인 없음", () => {
    const items = buildLineItems(baseInput({ includeInsurance: false }));
    expect(items.find((i) => i.name.startsWith("제경비"))).toBeUndefined();
  });

  it("숙박 기본 OFF → 다일 작업이라도 숙박 없음", () => {
    const items = buildLineItems(baseInput({ workDays: 3 }));
    expect(items.find((i) => i.name === "숙박비")).toBeUndefined();
  });

  it("숙박 ON + 다일 → 숙박 라인 (인원 × 박수 × 35,000)", () => {
    const items = buildLineItems(baseInput({ workDays: 3, includeLodging: true }));
    const lodging = items.find((i) => i.name === "숙박비");
    // 3명 × floor(3-1)=2박 × 35,000 = 210,000
    expect(lodging?.total).toBe(210000);
  });

  it("팀 경비 ON → 150,000 라인", () => {
    const items = buildLineItems(baseInput({ includeTeamExpense: true }));
    expect(items.find((i) => i.name === "팀 경비")?.total).toBe(150000);
  });

  it("팀 경비 OFF (기본) → 라인 없음", () => {
    const items = buildLineItems(baseInput());
    expect(items.find((i) => i.name === "팀 경비")).toBeUndefined();
  });

  it("식비는 항상 — 인원 × 일수 × 20,000", () => {
    const items = buildLineItems(baseInput());
    const meal = items.find((i) => i.name === "식비");
    expect(meal?.total).toBe(120000); // 3 × 2 × 20,000
  });
});

describe("buildLineItems — 선홈통/숙박 박수/그룹 체크 근사값 (2026-07-08)", () => {
  it("선홈통은 지붕에도 나옴 — 개수 × 단가 (모든 유형)", () => {
    const items = buildLineItems(baseInput({ downspoutCount: 4 }));
    const ds = items.find((i) => i.name === "선홈통");
    expect(ds?.quantity).toBe(4);
    expect(ds?.total).toBe(4 * 50000);
  });

  it("숙박 박수 직접 입력이 자동(작업일수−1)을 이김", () => {
    const auto = buildLineItems(baseInput({ workDays: 3, includeLodging: true }));
    const manual = buildLineItems(baseInput({ workDays: 3, includeLodging: true, lodgingNights: 5 }));
    expect(auto.find((i) => i.name === "숙박비")?.quantity).toBe(6);   // 3명 × 2박
    expect(manual.find((i) => i.name === "숙박비")?.quantity).toBe(15); // 3명 × 5박
  });

  it("스틸방수 기성품: 기본 해제지만 체크하는 순간 면적 × 1,000 근사가 바로 뜸", () => {
    const items = buildLineItems(baseInput({
      constructionType: "steelWaterproof", materialType: "parapet",
      catalogModes: { finishing: { enabled: true, mode: "simple" } }, // 체크만 켬 — 값은 기본 상속
    }));
    expect(items.find((i) => i.name.includes("마감재"))?.total).toBe(100_000); // 100㎡ × 1,000
  });
});

describe("설정 노브 개방 (2026-07-09) — 모든 계수가 settings 로 override 가능", () => {
  it("두께 배수 override — thicknessMultipliers JSON", () => {
    const s = { ...baseSettings, thicknessMultipliers: { "0.5": 1.2 } } as typeof baseSettings;
    const items = buildLineItems(baseInput({ settings: s, thickness: "0.5" }));
    const main = items.find((i) => i.name.includes("시공"))!;
    // 8,100 × 1.2 = 9,720/m ÷ 0.7 = 13,885.7 → 100원 올림 13,900 × 100㎡
    expect(main.total).toBe(1_390_000);
  });

  it("기성품 용마루 단가 override — catalogPrices JSON", () => {
    const s = { ...baseSettings, catalogPrices: { ridgeClassic: 20_000 } } as typeof baseSettings;
    const items = buildLineItems(baseInput({
      settings: s, materialType: "generalTile", scope: { ridge: true },
    }));
    const ready = items.find((i) => i.name.startsWith("용마루 (기성품"))!;
    expect(ready.unitPrice).toBe(20_000); // 천보 14,300 대신 내 단가
  });

  it("지붕형태별 로스율 override — roofShapeLossRates", () => {
    expect(resolveEffectiveLossRate("auto", "gable", 0.15, { gable: 0.09 })).toBe(0.09);
    expect(resolveEffectiveLossRate("auto", "hip", 0.15, { gable: 0.09 })).toBe(0.12); // 없는 형태는 코드 기본
  });

  it("배수구 처리 독립 단가 — drainageWorkCost (구 폐기물×0.5 폐기)", () => {
    const s = { ...baseSettings, drainageWorkCost: 300_000 } as typeof baseSettings;
    const items = buildLineItems(baseInput({
      settings: s, constructionType: "steelWaterproof", materialType: "parapet",
      scope: { drainage: true },
    }));
    expect(items.find((i) => i.name === "배수구 처리")?.total).toBe(300_000);
  });

  it("그룹 심플 기본값 override — settings.catalogDefaults 의 simpleValue", () => {
    const s = { ...baseSettings, catalogDefaults: { bending: { simpleValue: 5000 } } } as typeof baseSettings;
    const items = buildLineItems(baseInput({ settings: s }));
    expect(items.find((i) => i.name === "절곡 (심플)")?.total).toBe(500_000); // 100㎡ × 5,000
  });

  it("시공÷건물 비 override — 비율 낮추면 둘레·용마루 커짐", () => {
    const s = { ...baseSettings, constructionToBuildingRatio: 1.0 } as typeof baseSettings;
    const withRatio = buildLineItems(baseInput({ settings: s, scope: { ridge: true } }));
    const stock = buildLineItems(baseInput({ scope: { ridge: true } }));
    const a = withRatio.find((i) => i.name.startsWith("용마루 절곡"))!;
    const b = stock.find((i) => i.name.startsWith("용마루 절곡"))!;
    expect(a.total).toBeGreaterThan(b.total); // ÷1.0 → 건물면적 = 시공면적 → 둘레 ↑
  });
});

describe("buildLineItems — 로스율", () => {
  it("로스율 적용 시 강판 면적 = 면적 × (1 + 로스율)", () => {
    const items = buildLineItems(baseInput({ applyLossRate: true, lossRate: 0.1 }));
    const main = items.find((i) => i.name.includes("시공"));
    expect(main?.quantity).toBeCloseTo(110, 5);
    expect(main?.name).toContain("로스율 10%");
  });

  it("로스율 미적용 시 면적 그대로", () => {
    const items = buildLineItems(baseInput());
    const main = items.find((i) => i.name.includes("시공"));
    expect(main?.quantity).toBe(100);
  });
});
