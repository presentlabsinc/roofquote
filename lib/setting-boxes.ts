/**
 * 설정 화면의 칸 목록 (순수, 서버·화면 공용 — 2026-12-26).
 *
 * "3개 고침", "지금과 12개 다름" 은 저장 칸(컬럼)이 아니라 **화면의 칸**을 센다. 컬럼으로 세면 화면에 없는 옛 컬럼이나
 * 기본값과 같은 빈 항목까지 다르다고 나오고, 봉지 개수 하나를 고쳐도 두 개가 된다.
 *   - 값은 화면에 보이는 값으로 비교한다 (맵에 없는 품목 = 앱 기본값).
 *   - 설정 카드의 줄 정의도 여기 것을 쓴다 — 카드에만 칸을 더하면 고친 것이 세어지지 않는다 (테스트가 빠진 컬럼을 잡는다).
 */
import { lossRateForRoofShape, THICKNESS_MULT } from "./calculations";
import { DEFAULT_CATALOG, defaultGroupModes, type CatalogGroup } from "./catalog";
import { FACTORY_DEFAULTS } from "./defaults";
import { MATERIAL_EFFECTIVE_WIDTH_MM, ROOF_SHAPES, type MaterialType } from "./types";

/** 품목별로 바꾼 값만 담는 JSON 맵 — 비면 앱 기본값. */
export const SETTING_MAPS = [
  "materialWidths", "accessoryLengths", "insulationUnitAreas",
  "catalogDefaults", "catalogPrices", "thicknessMultipliers", "roofShapeLossRates",
] as const;
export type SettingMap = (typeof SETTING_MAPS)[number];

/** 단가표에 담기지 않는 칸 — 회사 정보·안내 문구·견적 번호. */
export const COMPANY_KEYS = [
  "companyName", "companyPhone", "companyAddress", "businessRegistrationNumber",
  "bankAccount", "sealImageUrl", "noticeText", "estimateNumberStart",
] as const;

/** 화면에 칸이 없고 계산에도 쓰지 않는 옛 컬럼. */
export const UNUSED_SETTING_KEYS = [
  "accessoryRate", "ridgePricePerM", "eavePricePerM", "capBendingPricePerM",
  "substructureWoodPricePerSqm", "substructureSteelPricePerSqm", "parapetMultiplier",
] as const;

// ─── 설정 카드의 줄 ─────────────────────────────────────────────────────

export const STEEL_ROWS: { type: MaterialType; label: string; key: string }[] = [
  { type: "slate",           label: "S골 / 슬레이트",   key: "materialPriceSlatePerM" },
  { type: "zinc250",         label: "징크250",          key: "materialPriceZinc250PerM" },
  { type: "v250",            label: "V250",             key: "materialPriceV250PerM" },
  { type: "generalTile",     label: "일반기와형",       key: "materialPriceGeneralTilePerM" },
  { type: "traditionalTile", label: "전통기와형",       key: "materialPriceTraditionalTilePerM" },
  { type: "realZinc",        label: "징크 / 리얼징크",  key: "materialPriceRealZincPerM" },
  { type: "parapet",         label: "파라펫",           key: "materialPriceParapetPerM" },
  { type: "overlayPanel",    label: "덧방용 강판",      key: "materialPriceOverlayPanelPerM" },
  { type: "tambour",         label: "템바징크 (미정)",  key: "materialPriceTambourPerM" },
];

// 부자재 — 규격(3m/5m) 기성품은 [규격 길이]+[규격당 가격] → m당 환산 (컬럼엔 m당 저장), 나머지는 단가 그대로.
// 용마루·처마 m당 단가 줄은 없다 (2026-06-12 finishingMethods 도입 — 절곡 단가나 기성품 단가로 계산).
export const ACCESSORY_SPEC_ROWS: { lenKey: string; priceKey: string; label: string; defaultLenMm: number }[] = [
  { lenKey: "gutter", priceKey: "gutterPricePerM", label: "물받이", defaultLenMm: 5000 },
];
export const ACCESSORY_FLAT_ROWS: { priceKey: string; label: string; unit: string }[] = [
  { priceKey: "endCapPrice", label: "엔드캡", unit: "원/개" },
];

export const THICKNESS_ROWS = (["0.4", "0.5", "0.6"] as const).map((t) => ({ t, base: THICKNESS_MULT[t] }));

export const SUBSTRUCTURE_ROWS: { priceKey: string; coeffKey: string; label: string; spec: string }[] = [
  { priceKey: "substructureWoodPricePerPiece",  coeffKey: "substructureWoodPiecesPerSqm",  label: "목재 하지", spec: "40×50×3.6m 낙송" },
  { priceKey: "substructureSteelPricePerPiece", coeffKey: "substructureSteelPiecesPerSqm", label: "철재 하지", spec: "아연각관 40×40×6m" },
];

/** 추가 자재 4그룹의 기본값 — 지붕 기준 (스틸방수와 다른 것은 체크 여부뿐). */
export const GROUP_DEFAULT_ROWS: { group: CatalogGroup; label: string; unit: string; pct?: boolean; base: number }[] = ([
  { group: "bending",   label: "절곡 (㎡당)",          unit: "원/㎡" },
  { group: "finishing", label: "마감재 기성품 (㎡당)", unit: "원/㎡" },
  { group: "accessory", label: "부자재 (자재비 대비)", unit: "%", pct: true },
  { group: "gutter",    label: "물받이 부속 (m당)",    unit: "원/m" },
] as const).map((r) => ({ ...r, base: defaultGroupModes(null)[r.group].simpleValue ?? 0 }));

// 넓이mm → 3m당 가격 = 넓이 × 절곡 단가 (절곡은 3m 단위 가공).
export const BENDING_ROWS: { key: string; label: string }[] = [
  { key: "bendingWidthRidge",     label: "용마루" },
  { key: "bendingWidthEave",      label: "처마" },
  { key: "bendingWidthCap",       label: "두겁" },
  { key: "bendingWidthMishi",     label: "미시" },
  { key: "bendingWidthFlashing",  label: "프래싱" },
  { key: "bendingWidthFascia",    label: "페이샤/후레싱" },
  { key: "bendingWidthValley",    label: "회침" },
  { key: "bendingWidthSnowGuard", label: "눈방지턱" },
];

// 판재(EPS/XPS/PIR)는 장 단위(보통 0.72㎡=600×1200), 열반사는 롤(보통 36㎡=1.2×30).
export const INSULATION_ROWS: { typeKey: string; priceKey: string; label: string; unitLabel: string }[] = [
  { typeKey: "eps",            priceKey: "insulationPriceEps",            label: "스티로폼 (EPS)",     unitLabel: "장" },
  { typeKey: "xps",            priceKey: "insulationPriceXps",            label: "아이소핑크 (XPS)",   unitLabel: "장" },
  { typeKey: "pir",            priceKey: "insulationPricePir",            label: "경질우레탄폼 (PIR)", unitLabel: "장" },
  { typeKey: "thermalReflect", priceKey: "insulationPriceThermalReflect", label: "열반사단열재",       unitLabel: "롤" },
];

export const ROOF_LOSS_ROWS = ROOF_SHAPES.filter((s) => s.value !== "other")
  .map((s) => ({ ...s, base: lossRateForRoofShape(s.value) ?? 0 }));

export type FieldDef = { key: string; label: string; unit?: string; step?: number; pct?: boolean };
/** 구분선으로 나뉘는 세 묶음 — 회사 정보(한 번) · 견적 기본 정책(자주) · 자재·인건비·장비 단가(거의 고정). */
export type Tier = "company" | "policy" | "price";
/** 이름+입력칸 한 줄짜리 카드들. 전용 카드(강판·하지·절곡 등)는 SettingsForm 이 이 사이에 끼워 넣는다. */
export const FIELD_SECTIONS: { section: string; emoji: string; tier: Tier; items: FieldDef[] }[] = [
  {
    section: "회사 정보", emoji: "🏢", tier: "company",
    items: [
      { key: "companyName", label: "회사명" },
      { key: "companyPhone", label: "대표 연락처" },
      { key: "companyAddress", label: "회사 주소" },
      { key: "businessRegistrationNumber", label: "사업자등록번호" },
      { key: "bankAccount", label: "입금 계좌" },
    ],
  },
  {
    section: "마진", emoji: "💰", tier: "policy",
    items: [{ key: "defaultMarginRate", label: "기본 마진율 (매출 대비)", unit: "%", step: 0.01, pct: true }],
  },
  {
    section: "견적 기본값", emoji: "📋", tier: "policy",
    items: [
      { key: "defaultLossRate", label: "기본 자재 로스율", unit: "%", step: 0.01, pct: true },
      { key: "defaultWorkerCount", label: "기본 작업 인원", unit: "명" },
      // 작업일수 자동 제안: max(2, ceil(면적 ÷ N)) — 샘플 실측 90㎡/일 기준.
      { key: "workDaysAreaDivisor", label: "작업일수 자동 기준 (㎡/일)", unit: "㎡" },
      // 지붕 둘레 역산용: 시공면적 ÷ 이 비율 = 건물면적 (경사+처마 몫).
      { key: "constructionToBuildingRatio", label: "시공면적 ÷ 건물면적 비", unit: "", step: 0.1 },
      // 새 견적 번호 = max(시작값, 올해 마지막으로 내준 번호 + 1).
      { key: "estimateNumberStart", label: "견적 번호 시작값 (연도-번호)", unit: "" },
    ],
  },
  // 강판·부자재·두께·하지·추가 자재·기성품 전용 카드가 들어가는 자리.
  { section: "하지 작업 단가", emoji: "🪵", tier: "price", items: [] },
  // 이 앞에 절곡·소모품·단열재 전용 카드.
  {
    section: "스틸방수 단가", emoji: "🟦", tier: "price",
    items: [
      { key: "stainlessDrainPricePerM", label: "스테인리스 배수로 m당", unit: "원" },
      { key: "downspoutUnitPrice", label: "선홈통 (개당)", unit: "원" },
      { key: "drainHolePrice", label: "새 배수구 타공 (개당)", unit: "원" },
      { key: "drainageWorkCost", label: "배수구 처리 (식)", unit: "원" },
    ],
  },
  {
    // 엔진이 폴백으로 쓰는 단가 — 화면에 없어서 바꿀 수 없던 것 (2026-09-28).
    section: "기타 자재 단가", emoji: "🧱", tier: "price",
    items: [
      { key: "materialPricePerSqm", label: "템바징크 (㎡당 — m당 단가가 0일 때)", unit: "원" },
      { key: "insulationPricePerSqm", label: "기타 단열재 (㎡당)", unit: "원" },
    ],
  },
  {
    section: "노무비", emoji: "👷", tier: "price",
    items: [
      { key: "dailyWage", label: "1인 1일 인건비", unit: "원" },
      { key: "mealCostPerPersonMeal", label: "식대·간식 (1인 1일)", unit: "원" },
      { key: "lodgingCostPerPersonNight", label: "숙박 (1인 1박)", unit: "원" },
      { key: "teamExpenseAmount", label: "팀 경비 (잡비)", unit: "원" },
      { key: "insuranceRateOfLabor", label: "제경비 (노무비 대비)", unit: "%", step: 0.01, pct: true },
      // 철거는 인건이라 노무비. (폐기물은 트럭 운반이라 장비·운송으로.)
      { key: "removalPricePerSqm", label: "철거 ㎡당", unit: "원" },
      { key: "denjoPricePerUnit", label: "처마/덴조 시공 (건당)", unit: "원" },
    ],
  },
  {
    section: "장비·운송 단가", emoji: "🚚", tier: "price",
    items: [
      { key: "skyliftDailyCost", label: "스카이차 1일", unit: "원" },
      { key: "ladderTruckDailyCost", label: "사다리차 1일", unit: "원" },
      { key: "scaffoldPricePerSqmDay", label: "비계 ㎡·일당", unit: "원" },
      // 비계 면적을 비워 두면 일당 고정가로 계산 (엔진 폴백).
      { key: "scaffoldDailyCost", label: "비계 1일 (면적 미입력 시)", unit: "원" },
      { key: "baseTransportCost", label: "기본 운송비", unit: "원" },
      { key: "wasteDisposalCost", label: "폐기물 처리비 (트럭 1차당)", unit: "원" },
    ],
  },
];

// ─── 칸 ────────────────────────────────────────────────────────────────

/** 단가가 든 납작한 객체 — PricingSettings 행, 단가표에 담긴 값, 화면의 값. */
export type SettingValues = Record<string, unknown>;

export type SettingBox = {
  /** 저장 위치 — "dailyWage", 맵의 한 품목이면 "materialWidths.slate". */
  id: string;
  /** 이 칸만 원래대로 돌릴 때 같이 돌릴 위치들. */
  keys: string[];
  group: string;
  label: string;
  /** 단가표에 담기는 칸인가. */
  inList: boolean;
  /** 화면에 보이는 값. */
  read: (v: SettingValues) => unknown;
  text: (value: unknown) => string;
};

const FACTORY = FACTORY_DEFAULTS as SettingValues;
const num = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);
const n = (unit: string) => (v: unknown) => `${num(v).toLocaleString("ko-KR", { maximumFractionDigits: 4 })}${unit}`;
const pct = (v: unknown) => `${Math.round(num(v) * 1e6) / 1e4}%`;
const oneOf = (names: Record<string, string>) => (v: unknown) => names[String(v)] ?? String(v);

function field(group: string, key: string, label: string, text: SettingBox["text"], extra: Partial<SettingBox> = {}): SettingBox {
  return { id: key, keys: [key], group, label, inList: true, read: (v) => v[key] ?? FACTORY[key], text, ...extra };
}
function entry(group: string, map: SettingMap, key: string, label: string, base: number, text: SettingBox["text"]): SettingBox {
  const id = `${map}.${key}`;
  return {
    id, keys: [id], group, label, inList: true, text,
    read: (v) => {
      const saved = (v[map] as Record<string, unknown> | null | undefined)?.[key];
      return (map === "catalogDefaults" ? (saved as { simpleValue?: number } | undefined)?.simpleValue : saved) ?? base;
    },
  };
}
/**
 * 스크류 — 봉지당 개수와 봉지 가격은 한 칸으로 센다. 저장은 1개당 단가라 하나를 고치면 다른 하나도 다시 계산돼, 둘을 따로 되돌릴 수 없다
 * (가격만 되돌렸는데 고친 개수까지 사라졌다).
 */
function screwBoxes(size: string, priceKey: string, bagKey: string, coeffKey: string, coeffUnit: string): SettingBox[] {
  return [
    field("소모품 단가", bagKey, `스크류 (${size}) 봉지`, String, {
      keys: [bagKey, priceKey],
      read: (v) => {
        const [bag, piece] = [num(v[bagKey] ?? FACTORY[bagKey]), num(v[priceKey] ?? FACTORY[priceKey])];
        return bag > 0 ? `${n("개")(bag)} · ${n("원")(Math.round(piece * bag))}` : `0개 · 1개당 ${n("원")(piece)}`;
      },
    }),
    field("소모품 단가", coeffKey, `스크류 (${size}) 쓰는 양`, n(coeffUnit)),
  ];
}
function sectionBoxes(which: (s: (typeof FIELD_SECTIONS)[number]) => boolean): SettingBox[] {
  return FIELD_SECTIONS.filter(which).flatMap((s) =>
    s.items.map((f) => field(s.section, f.key, f.label, f.pct ? pct : n(f.unit ?? ""), { inList: f.key !== "estimateNumberStart" })));
}
const words = (v: unknown) => (typeof v === "string" && v.trim() ? v : "(빈 칸)");

/** 설정 화면의 칸 전부 — 화면에 나오는 순서. */
export const SETTING_BOXES: SettingBox[] = [
  ...FIELD_SECTIONS[0].items.map((f) => field("회사 정보", f.key, f.label, words, { inList: false, read: (v) => v[f.key] ?? "" })),
  field("회사 정보", "sealImageUrl", "직인 이미지", (v) => (v ? "이미지 있음" : "없음"), { inList: false, read: (v) => v.sealImageUrl ?? "" }),
  field("회사 정보", "noticeText", "안내 문구", words, { inList: false, read: (v) => v.noticeText ?? "" }),

  ...sectionBoxes((s) => s.section === "마진"),
  field("마진", "marginMaterialRatio", "마진 분배 — 자재", pct),
  field("마진", "marginLaborRatio", "마진 분배 — 인건비", pct),
  field("마진", "marginProfitRatio", "마진 분배 — 이윤", pct),
  ...sectionBoxes((s) => s.section === "견적 기본값"),
  field("견적 기본값", "vatIncludedByDefault", "부가세", (v) => (v ? "포함" : "별도")),
  field("견적 기본값", "useLossRateByDefault", "자재 로스율 기본 적용", (v) => (v ? "켬" : "끔")),
  field("견적 기본값", "lossRateMode", "로스율 적용 방식", oneOf({ auto: "지붕 형태별 자동", manual: "기본 로스율 항상" })),
  field("견적 기본값", "substructureMode", "기본 하지 자재", oneOf({ wood: "목재", steel: "철재" })),
  ...ROOF_LOSS_ROWS.map((r) => entry("지붕 형태별 자동 로스율", "roofShapeLossRates", r.value, `${r.label} 로스율`, r.base, pct)),

  ...STEEL_ROWS.flatMap((r) => [
    entry("강판 자재별 단가", "materialWidths", r.type, `${r.label} 유효폭`, MATERIAL_EFFECTIVE_WIDTH_MM[r.type] ?? 700, n("mm")),
    field("강판 자재별 단가", r.key, `${r.label} m당`, n("원")),
  ]),
  field("강판 자재별 단가", "peFoamPricePerSqm", "PE폼 ㎡당", n("원")),
  ...ACCESSORY_SPEC_ROWS.flatMap((r) => [
    entry("부자재 단가", "accessoryLengths", r.lenKey, `${r.label} 규격 길이`, r.defaultLenMm, n("mm")),
    field("부자재 단가", r.priceKey, `${r.label} 단가`, (v) => `m당 ${n("원")(v)}`), // 칸에는 규격당 값이 보인다 — 기준을 값에 적는다
  ]),
  ...ACCESSORY_FLAT_ROWS.map((r) => field("부자재 단가", r.priceKey, `${r.label} 개당`, n("원"))),
  ...THICKNESS_ROWS.map((r) => entry("강판 두께 배수", "thicknessMultipliers", r.t, `${r.t}t 배수`, r.base, n("배"))),
  ...SUBSTRUCTURE_ROWS.flatMap((r) => [
    field("하지 작업 단가", r.priceKey, `${r.label} 개당`, n("원")),
    field("하지 작업 단가", r.coeffKey, `${r.label} ㎡당 개수`, n("개")),
  ]),
  ...GROUP_DEFAULT_ROWS.map((r) => entry("추가 자재 기본값", "catalogDefaults", r.group, r.label, r.base, r.pct ? pct : n("원"))),
  ...DEFAULT_CATALOG.map((c) => entry("기성품 단가", "catalogPrices", c.key, c.label, c.price, n("원"))),

  field("절곡 단가", "bendingPricePerMmPer3m", "절곡 단가 (1mm × 3m)", n("원")),
  ...BENDING_ROWS.map((r) => field("절곡 단가", r.key, `${r.label} 절곡 넓이`, n("mm"))),
  ...screwBoxes("대", "screwLargePrice", "screwLargePerBag", "screwLargePerSqm", "개/㎡"),
  ...screwBoxes("소", "screwSmallPrice", "screwSmallPerBag", "screwSmallPerBendM", "개/m"),
  field("소모품 단가", "siliconePrice", "실리콘 개당", n("원")),
  field("소모품 단가", "siliconeCoverageM", "실리콘 1개로 쓰는 길이", n("m")),
  ...INSULATION_ROWS.flatMap((r) => [
    entry("단열재 단가", "insulationUnitAreas", r.typeKey, `${r.label} ${r.unitLabel}당 면적`, 0, n("㎡")),
    field("단열재 단가", r.priceKey, `${r.label} 단가`, (v) => `㎡당 ${n("원")(v)}`),
  ]),
  ...sectionBoxes((s) => s.tier === "price"),
];

/** 단가표에 담기는 칸. */
export const LIST_BOXES = SETTING_BOXES.filter((b) => b.inList);

export type BoxChange = { box: SettingBox; from: string; to: string };

function sameBoxValue(a: unknown, b: unknown): boolean {
  return typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b;
}

/** `from` → `to` 로 가면 바뀌는 칸들. */
export function boxChanges(from: SettingValues, to: SettingValues, boxes: readonly SettingBox[] = SETTING_BOXES): BoxChange[] {
  return boxes.flatMap((box) => {
    const [a, b] = [box.read(from), box.read(to)];
    return sameBoxValue(a, b) ? [] : [{ box, from: box.text(a), to: box.text(b) }];
  });
}

/** 단가가 전부 앱 기본값 그대로인가. */
export function isAppDefault(v: SettingValues): boolean {
  return boxChanges(FACTORY, v, LIST_BOXES).length === 0;
}

/** 설정에 저장된 위치를 `from` 의 값으로 되돌린 새 객체 (맵 품목이면 그 품목만, `from` 에 없으면 지움). */
export function copyKeys<T extends SettingValues>(target: T, from: SettingValues, keys: readonly string[]): T {
  const out: SettingValues = { ...target };
  for (const id of keys) {
    const [key, item] = id.includes(".") ? [id.slice(0, id.indexOf(".")), id.slice(id.indexOf(".") + 1)] : [id, null];
    if (item === null) { out[key] = from[key]; continue; }
    const map = { ...(out[key] as Record<string, unknown> | undefined) };
    const saved = (from[key] as Record<string, unknown> | undefined)?.[item];
    if (saved === undefined) delete map[item];
    else map[item] = saved;
    out[key] = map;
  }
  return out as T;
}
