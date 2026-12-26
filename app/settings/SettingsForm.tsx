"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Check, Upload, X } from "lucide-react";
import type { PricingSettings } from "@prisma/client";
import { MATERIAL_EFFECTIVE_WIDTH_MM, ROOF_SHAPES, type MaterialType } from "@/lib/types";
import { convertMPriceToSqmPrice, lossRateForRoofShape } from "@/lib/calculations";
import { CATALOG_CATEGORIES, DEFAULT_CATALOG, defaultGroupModes, groupCatalog } from "@/lib/catalog";
import { cleanCompanyName, formatBizNo, formatPhone, formatWhileTyping, isCompanyNameFilled } from "@/lib/company";
import { DEFAULT_NOTICE_TEXT, FACTORY_DEFAULTS } from "@/lib/defaults";
import { BufferedNumberInput } from "@/components/ui/buffered-number-input";
import { ApiError, apiFetch, jsonInit, toastError } from "@/lib/api-client";
import { newPresetNameProblem } from "@/lib/preset-name";
import { changedEntries, rebaseEntries } from "@/lib/settings-diff";
import { uploadSeal } from "@/lib/upload-photo";

// 강판 자재별 단가 카드에 표시할 자재 + 해당 m당 단가 키 매핑.
const STEEL_PRICE_KEYS: { type: MaterialType; label: string; key: string }[] = [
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

// 부자재 단가 — 한 카드에 통합.
//  - spec: 규격(3m/5m) 기성품. [규격 길이]+[규격당 가격] → m당 환산. priceKey 엔 m당 저장.
//  - flat: 규격 없는 단순 단가 (처마 m당, 엔드캡 개당). priceKey 단가 그대로.
// 용마루 규격 단가 행 제거 (2026-06-12): finishingMethods 도입으로 ridgePricePerM 은
// 엔진 미사용 — 절곡 모드는 절곡 단가, 기성품 모드는 카탈로그(천보가) 사용.
// 처마 마감(eavePricePerM) 행도 제거 — 처마는 건당 시공(denjo)으로 재정의되어 미사용.
const ACCESSORY_SPEC_KEYS: { lenKey: string; priceKey: string; label: string; defaultLenMm: number }[] = [
  { lenKey: "gutter", priceKey: "gutterPricePerM", label: "물받이",  defaultLenMm: 5000 },
];
const ACCESSORY_FLAT_KEYS: { priceKey: string; label: string; unit: string }[] = [
  { priceKey: "endCapPrice",   label: "엔드캡",   unit: "원/개" },
];

// 절곡 부재 — 넓이mm 입력 → 3m당 가격 = 넓이 × 절곡단가 미리보기. (절곡은 3m 단위 가공이라 3m당이 직관적.)
const BENDING_PART_KEYS: { key: string; label: string }[] = [
  { key: "bendingWidthRidge",     label: "용마루" },
  { key: "bendingWidthEave",      label: "처마" },
  { key: "bendingWidthCap",       label: "두겁" },
  { key: "bendingWidthMishi",     label: "미시" },
  { key: "bendingWidthFlashing",  label: "프래싱" },
  { key: "bendingWidthFascia",    label: "페이샤/후레싱" },
  { key: "bendingWidthValley",    label: "회침" },
  { key: "bendingWidthSnowGuard", label: "눈방지턱" },
];

// 공장 기본값 — lib/defaults.ts FACTORY_DEFAULTS 가 유일한 출처 (신규 계정 생성·프리셋 복원과 공유).
// JSON override 맵들은 values 가 아니라 별도 state 로 관리하므로 여기선 뺀다.
/** 객체에서 키 하나를 뺀 사본 (빈 칸 = 공장 기본으로 되돌릴 때). */
function omitKey<T extends Record<string, unknown>>(obj: T, key: string): T {
  const next = { ...obj };
  delete next[key];
  return next;
}

const JSON_OVERRIDE_KEYS = [
  "materialWidths", "accessoryLengths", "insulationUnitAreas",
  "catalogDefaults", "catalogPrices", "thicknessMultipliers", "roofShapeLossRates",
] as const;
const SCALAR_FACTORY_DEFAULTS = Object.fromEntries(
  Object.entries(FACTORY_DEFAULTS).filter(([k]) => !(JSON_OVERRIDE_KEYS as readonly string[]).includes(k)),
) as Omit<typeof FACTORY_DEFAULTS, (typeof JSON_OVERRIDE_KEYS)[number]>;

const DEFAULTS = {
  companyName: "",
  companyPhone: "",
  companyAddress: "",
  businessRegistrationNumber: "",
  sealImageUrl: "",
  bankAccount: "",
  noticeText: DEFAULT_NOTICE_TEXT,
  estimateNumberStart: 1,
  ...SCALAR_FACTORY_DEFAULTS,
  // 로스율 적용 모드 — "auto" (지붕형태별 자동) | "manual" (디폴트값 항상)
  lossRateMode: "auto" as "auto" | "manual",
};

/** 단가표(프리셋)에 속하지 않는 값 — 회사 정보·안내 문구·견적번호. */
const NON_PRICING_KEYS = new Set([
  "companyName", "companyPhone", "companyAddress", "businessRegistrationNumber",
  "sealImageUrl", "bankAccount", "noticeText", "estimateNumberStart",
]);
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-9;
  return a === b;
}

type MapKey = (typeof JSON_OVERRIDE_KEYS)[number];
/** 설정 화면이 다루는 값 전부 — 칸 하나짜리(values)와 품목별 단가 맵(maps). */
type FormSnapshot = { values: Record<string, unknown>; maps: Record<MapKey, Record<string, unknown>> };

/** PricingSettings 행 → 화면 값 (처음 열 때와 저장한 뒤에 같은 규칙으로). */
function snapshotOf(row: PricingSettings | null): FormSnapshot {
  // 저장된 값 우선, 없는 필드(새로 생긴 컬럼)는 공장 기본값.
  const dv = (row ?? {}) as unknown as Record<string, unknown>;
  const values: Record<string, unknown> = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    if (dv[k] !== null && dv[k] !== undefined) values[k] = dv[k];
  }
  if (row) {
    // 선택 입력 문자열은 빈 칸으로. 안내 문구도 비운 상태를 존중 — 기본 문구로 되살리지 않는다
    // (이전엔 지운 A/S 문구가 다음 저장 때 조용히 부활했다).
    for (const k of ["companyPhone", "companyAddress", "businessRegistrationNumber", "sealImageUrl", "bankAccount", "noticeText"]) {
      values[k] = (dv[k] as string | null | undefined) ?? "";
    }
    // 예전 계정의 회사명 칸에는 안내 문장이 진짜 글자로 들어 있다 — 빈 칸 + 회색 예시로 보여 준다.
    values.companyName = cleanCompanyName(row.companyName);
    values.lossRateMode = dv.lossRateMode === "manual" ? "manual" : "auto";
  }
  // JSON 맵 — 비면 코드 기본값.
  const maps = Object.fromEntries(JSON_OVERRIDE_KEYS.map((k) => [k, dv[k] ?? {}])) as FormSnapshot["maps"];
  return { values, maps };
}

type FieldDef = { key: keyof typeof DEFAULTS; label: string; unit?: string; step?: number; pct?: boolean };

/**
 * 설정 섹션 — 변경 빈도 3계층으로 정렬.
 *   tier 1 회사 정보 (1회 설정) — 맨 위 (정체성)
 *   tier 2 견적 기본 정책 (자주 조정) — 마진/로스율/VAT/견적번호
 *   tier 3 단가표 (거의 고정) — 자재/하지/절곡/소모품/스틸방수/노무·장비·운송
 *
 * `tier` 값이 바뀌는 첫 섹션 앞에 구분선이 렌더링됨.
 * 특수 카드(직인+안내문구 / 마진분배 / 정책토글)는 특정 섹션 뒤에 끼워넣음 (render 참고).
 */
type Tier = "company" | "policy" | "price";
const FIELDS: { section: string; emoji: string; tier: Tier; items: FieldDef[] }[] = [
  // ─── tier 1: 회사 정보 ───
  {
    section: "회사 정보",
    emoji: "🏢",
    tier: "company",
    items: [
      { key: "companyName", label: "회사명" },
      { key: "companyPhone", label: "대표 연락처" },
      { key: "companyAddress", label: "회사 주소" },
      { key: "businessRegistrationNumber", label: "사업자등록번호" },
      { key: "bankAccount", label: "입금 계좌" },
    ],
  },
  // ─── tier 2: 견적 기본 정책 ───
  {
    section: "마진",
    emoji: "💰",
    tier: "policy",
    items: [
      { key: "defaultMarginRate", label: "기본 마진율 (매출 대비)", unit: "%", step: 0.01, pct: true },
    ],
  },
  {
    section: "견적 기본값",
    emoji: "📋",
    tier: "policy",
    items: [
      { key: "defaultLossRate", label: "기본 자재 로스율", unit: "%", step: 0.01, pct: true },
      { key: "defaultWorkerCount", label: "기본 작업 인원", unit: "명" },
      // 작업일수 자동 제안: max(2, ceil(면적 ÷ N)) — 샘플 실측 90㎡/일 기준.
      { key: "workDaysAreaDivisor", label: "작업일수 자동 기준 (㎡/일)", unit: "㎡" },
      // 지붕 둘레 역산용: 시공면적 ÷ 이 비율 = 건물면적 (경사+처마 몫).
      { key: "constructionToBuildingRatio", label: "시공면적 ÷ 건물면적 비", unit: "", step: 0.1 },
      // 견적 번호 시작값 — 새 견적 번호 = max(시작값, 올해 가장 큰 번호 + 1). 삭제해도 번호 재사용 안 함.
      { key: "estimateNumberStart", label: "견적 번호 시작값 (연도-번호)", unit: "" },
    ],
  },
  // ─── tier 3: 단가표 ───
  // 단가표 첫 섹션("하지 작업 단가") 직전에 전용 카드 2개 렌더 (render 참고):
  //   ① 강판 자재별 단가 (SteelSheetPricingCard, PE폼 포함)
  //   ② 부자재 단가 (AccessoryPricingCard — 용마루/물받이 규격환산 + 처마/엔드캡 단순단가 통합)
  {
    // items 비움 — 하지는 SubstructurePricingCard(개당단가 × 개/㎡ 환산)로 렌더.
    // 이 섹션은 단가표 tier 의 첫 항목이라 tier 구분선 + 강판/부자재/하지 카드의 앵커.
    section: "하지 작업 단가",
    emoji: "🪵",
    tier: "price",
    items: [],
  },
  // 절곡(단가+부재 넓이) + 소모품(스크류+실리콘) + 단열재는 전용 카드로 "스틸방수 단가" 섹션 직전 렌더 (render 참고).
  {
    section: "스틸방수 단가",
    emoji: "🟦",
    tier: "price",
    items: [
      { key: "stainlessDrainPricePerM", label: "스테인리스 배수로 m당", unit: "원" },
      { key: "downspoutUnitPrice", label: "선홈통 (개당)", unit: "원" },
      { key: "drainHolePrice", label: "새 배수구 타공 (개당)", unit: "원" },
      { key: "drainageWorkCost", label: "배수구 처리 (식)", unit: "원" },
      // 두겁 절곡은 절곡 단가 그룹(bendingWidthCap)으로 계산 — capBendingPricePerM 은 레거시라 UI에서 제거.
    ],
  },
  {
    // 엔진이 폴백으로 쓰는 단가 — 화면에 없어서 바꿀 수 없던 것 (2026-09-28).
    section: "기타 자재 단가",
    emoji: "🧱",
    tier: "price",
    items: [
      { key: "materialPricePerSqm", label: "템바징크 (㎡당 — m당 단가가 0일 때)", unit: "원" },
      { key: "insulationPricePerSqm", label: "기타 단열재 (㎡당)", unit: "원" },
    ],
  },
  {
    section: "노무비",
    emoji: "👷",
    tier: "price",
    items: [
      { key: "dailyWage", label: "1인 1일 인건비", unit: "원" },
      { key: "mealCostPerPersonMeal", label: "식대·간식 (1인 1일)", unit: "원" },
      { key: "lodgingCostPerPersonNight", label: "숙박 (1인 1박)", unit: "원" },
      // 경비 — 팀 경비(잡비) + 제경비(산재·고용보험, 노무비 대비 %).
      { key: "teamExpenseAmount", label: "팀 경비 (잡비)", unit: "원" },
      { key: "insuranceRateOfLabor", label: "제경비 (노무비 대비)", unit: "%", step: 0.01, pct: true },
      // 철거는 인건이라 노무비. (폐기물은 트럭 운반이라 장비·운송으로.)
      { key: "removalPricePerSqm", label: "철거 ㎡당", unit: "원" },
      // 처마/덴조 — 건당 시공 (대부분 인건). 후레싱 등 자재는 별도.
      { key: "denjoPricePerUnit", label: "처마/덴조 시공 (건당)", unit: "원" },
    ],
  },
  {
    section: "장비·운송 단가",
    emoji: "🚚",
    tier: "price",
    items: [
      { key: "skyliftDailyCost", label: "스카이차 1일", unit: "원" },
      { key: "ladderTruckDailyCost", label: "사다리차 1일", unit: "원" },
      { key: "scaffoldPricePerSqmDay", label: "비계 ㎡·일당", unit: "원" },
      // 비계 면적을 비워 두면 일당 고정가로 계산 (엔진 폴백).
      { key: "scaffoldDailyCost", label: "비계 1일 (면적 미입력 시)", unit: "원" },
      { key: "baseTransportCost", label: "기본 운송비", unit: "원" },
      // 폐기물은 트럭 운반비라 장비·운송.
      { key: "wasteDisposalCost", label: "폐기물 처리비 (트럭 1차당)", unit: "원" },
    ],
  },
];

/** 계층 구분선 라벨 — 각 tier 의 첫 섹션 앞에 표시. */
const TIER_LABELS: Record<Tier, string> = {
  company: "",                     // 맨 위라 라벨 생략
  policy: "견적 기본 정책 · 자주 조정",
  price: "단가표 · 한 번 설정하면 거의 고정",
};

interface Props {
  defaultValues: PricingSettings | null;
  presets?: { id: string; name: string }[];
  activePresetId?: string | null;
}

export function SettingsForm({ defaultValues, presets = [], activePresetId = null }: Props) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  // ── 프리셋 (활성 프리셋 모델) ──
  const [presetList, setPresetList] = useState(presets);
  const [activeId, setActiveId] = useState<string | null>(activePresetId);
  // 서버의 활성 프리셋(우리가 아는 한) — '공장 기본값'을 불러오면 activeId 는 비지만 서버는 저장해야 바뀐다.
  const [serverPresetId, setServerPresetId] = useState<string | null>(activePresetId);
  const [factoryLoaded, setFactoryLoaded] = useState(false);
  const activeName = presetList.find((p) => p.id === activeId)?.name ?? null;
  const [pickerOpen, setPickerOpen] = useState(false);
  // naming UI: "first" = 활성 프리셋 없을 때 첫 저장, "saveAs" = 다른 이름으로 저장
  const [naming, setNaming] = useState<null | "first" | "saveAs">(null);
  const [nameInput, setNameInput] = useState("");
  const [initial] = useState(() => snapshotOf(defaultValues));
  const [values, setValues] = useState(initial.values as typeof DEFAULTS);

  function setField<K extends keyof typeof DEFAULTS>(key: K, val: (typeof DEFAULTS)[K]) {
    setValues((v) => ({ ...v, [key]: val }));
  }

  // 자재별 유효폭(mm) override — JSON 맵이라 values 와 별도 state. 비면 코드 상수 폴백.
  const [materialWidths, setMaterialWidths] = useState(initial.maps.materialWidths as Record<string, number>);
  function setWidth(materialType: string, mm: number) {
    setMaterialWidths((w) => ({ ...w, [materialType]: mm }));
  }

  // 부자재 규격 길이(mm) override — 비면 ACCESSORY_SPEC_KEYS defaultLenMm 폴백.
  const [accessoryLengths, setAccessoryLengths] = useState(initial.maps.accessoryLengths as Record<string, number>);
  function setAccLen(lenKey: string, mm: number) {
    setAccessoryLengths((m) => ({ ...m, [lenKey]: mm }));
  }

  // 단열재 제품별 단위(롤/판) 면적 ㎡ override.
  const [insulationUnitAreas, setInsulationUnitAreas] = useState(initial.maps.insulationUnitAreas as Record<string, number>);
  function setInsArea(typeKey: string, area: number) {
    setInsulationUnitAreas((m) => ({ ...m, [typeKey]: area }));
  }

  // ── 2026-07-09 "모든 노브 개방" — JSON override 4종 (비면 코드 기본값) ──
  // 추가 자재 그룹 심플 기본값 — { finishing: {simpleValue}, ... }. 유형별 built-in 위에 병합.
  const [catalogGroupDefaults, setCatalogGroupDefaults] = useState(initial.maps.catalogDefaults as Record<string, { simpleValue?: number }>);
  // 카탈로그 아이템 단가 — { itemKey: price }. 기성품 자동 라인 + 상세 모드에 적용.
  const [catalogPrices, setCatalogPrices] = useState(initial.maps.catalogPrices as Record<string, number>);
  // 두께 배수 — { "0.4": 0.92, "0.5": 1.08, "0.6": 1.22 }. 0.45 = 기준 1.0 고정.
  const [thicknessMultipliers, setThicknessMultipliers] = useState(initial.maps.thicknessMultipliers as Record<string, number>);
  // 지붕형태별 자동 로스율 — { gable: 0.07, ... }.
  const [roofShapeLossRates, setRoofShapeLossRates] = useState(initial.maps.roofShapeLossRates as Record<string, number>);

  // ── 저장 안 한 변경 추적 — 프리셋 전환·페이지 이탈 시 경고 ──
  const current: FormSnapshot = {
    values,
    maps: { materialWidths, accessoryLengths, insulationUnitAreas, catalogDefaults: catalogGroupDefaults, catalogPrices, thicknessMultipliers, roofShapeLossRates },
  };
  /** 이 화면이 아는 서버 값 — 여기서 바뀐 칸만 저장한다. */
  const [saved, setSaved] = useState<FormSnapshot>(() => {
    // 예전 안내 문장이 붙어 저장된 회사명은 떼고 보여 주지만 서버엔 아직 옛 값이다 — '저장 안 한 변경'으로 시작한다.
    // 안내 문장이 섞인 경우만 — 끝에 붙은 빈칸 정도는 고친 것으로 치지 않는다 (안 만졌는데 이탈 경고가 떴다).
    const stored = defaultValues?.companyName ?? "";
    if (!initial.values.companyName || isCompanyNameFilled(stored)) return initial;
    return { ...initial, values: { ...initial.values, companyName: stored } };
  });
  const changedValues = changedEntries(current.values, saved.values);
  const changedMaps = Object.fromEntries(
    JSON_OVERRIDE_KEYS.map((k) => [k, changedEntries(current.maps[k], saved.maps[k])] as const).filter(([, c]) => Object.keys(c).length > 0),
  );
  const dirty = Object.keys(changedValues).length > 0 || Object.keys(changedMaps).length > 0;
  // 의도한 새로고침(프리셋 전환·되돌리기) 직전에 켠다 — setState 는 새로고침 전에 반영되지 않아
  // 경고가 그대로 떴다.
  const leavingRef = useRef(false);
  useEffect(() => {
    if (!dirty) return;
    // 새로고침·탭 닫기
    const warn = (e: BeforeUnloadEvent) => {
      if (leavingRef.current) return;
      e.preventDefault();
      e.returnValue = ""; // 구형 Safari·Chrome 은 이게 있어야 경고를 띄운다
    };
    // 앱 안 이동 (하단 탭·뒤로 링크) — beforeunload 가 안 뜨는 클라이언트 라우팅이라 따로 막는다.
    const guardLinks = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      if (!confirm("저장하지 않은 변경이 있습니다. 이 화면을 나가면 사라집니다. 나갈까요?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLinks, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLinks, true);
    };
  }, [dirty]);

  // 활성 프리셋 없이 저장된 단가가 공장 기본값과 다른지 — "공장 기본값"이라고 잘못 표시하지 않고,
  // 프리셋을 불러오면 이 값이 덮어써진다는 걸 알리기 위해.
  const savedIsFactory = Object.values(saved.maps).every((m) => Object.keys(m).length === 0) &&
    Object.entries(DEFAULTS).every(([k, d]) => NON_PRICING_KEYS.has(k) || sameValue(saved.values[k], d));
  const unnamedLabel = savedIsFactory ? "공장 기본값" : "저장된 단가 (이름 없음)";

  /**
   * **바꾼 칸만** 라이브 PricingSettings 에 저장하고, 화면을 서버 값으로 맞춘다 (lib/settings-diff). 전부 보내면
   * 먼저 열어 둔 화면이 다른 화면에서 바꾼 단가를 옛 값으로 되돌린다. 서버의 활성 프리셋과, 다른 화면에서 바뀐 값이
   * 있으면 그 안내(`note`)를 돌려준다 — 화면의 숫자가 바뀌고 단가표에도 그 값이 담기므로 꼭 알린다.
   * 실패 시 서버 메시지를 담아 throw. `newPresetName` 이 못 쓰는 이름이면 서버가 단가도 저장하지 않는다.
   */
  async function saveLive(newPresetName?: string): Promise<{ presetId: string | null; note?: string }> {
    const sent = current;
    // 공장 기본값을 불러왔으면 단가 전부 — 이 화면이 모르는 새 다른 화면에서 바뀐 단가까지 공장값으로.
    const factoryPricing = factoryLoaded
      ? { ...Object.fromEntries(Object.entries(sent.values).filter(([k]) => !NON_PRICING_KEYS.has(k))), ...sent.maps }
      : { mapChanges: changedMaps };
    const res = await apiFetch("/api/settings", jsonInit("POST", {
      ...changedValues,
      ...factoryPricing,
      basePresetId: serverPresetId,
      ...(newPresetName !== undefined ? { newPresetName } : {}),
      // 활성 프리셋이 없는 상태(공장 기본값을 불러온 경우 포함)로 저장하면 서버의 활성 프리셋도
      // 해제한다 — 안 그러면 다음 [저장]이 예전 활성 프리셋을 공장값으로 조용히 덮어썼다.
      ...(activeId === null ? { activePresetId: null } : {}),
    }), "저장에 실패했습니다");
    const row = (await res.json()) as PricingSettings;
    const server = snapshotOf(row);

    // 저장하는 사이 더 친 칸은 그대로 두고 나머지는 서버 값으로.
    setSaved(server);
    setServerPresetId(row.activePresetId);
    setFactoryLoaded(false);
    setValues((cur) => rebaseEntries(cur, sent.values, server.values as typeof DEFAULTS));
    const rebaseMap = (k: MapKey) => <T extends Record<string, unknown>>(cur: T): T => rebaseEntries(cur, sent.maps[k], server.maps[k] as T);
    setMaterialWidths(rebaseMap("materialWidths"));
    setAccessoryLengths(rebaseMap("accessoryLengths"));
    setInsulationUnitAreas(rebaseMap("insulationUnitAreas"));
    setCatalogGroupDefaults(rebaseMap("catalogDefaults"));
    setCatalogPrices(rebaseMap("catalogPrices"));
    setThicknessMultipliers(rebaseMap("thicknessMultipliers"));
    setRoofShapeLossRates(rebaseMap("roofShapeLossRates"));
    // 라우터 캐시에 남은 이 화면도 새로 — 뒤로 가기로 돌아오면 저장 전 단가가 보였다.
    router.refresh();

    const elsewhere = (now: Record<string, unknown>, mine: Record<string, unknown>, changed: Record<string, unknown>) =>
      Object.keys(changedEntries(now, mine)).filter((k) => !(k in changed)).length;
    const count = JSON_OVERRIDE_KEYS.reduce(
      (n, k) => n + elsewhere(server.maps[k], sent.maps[k], changedMaps[k] ?? {}),
      elsewhere(server.values, sent.values, changedValues),
    );
    return { presetId: row.activePresetId, note: count > 0 ? `다른 화면에서 바꾼 값 ${count}개도 화면에 반영했습니다` : undefined };
  }

  /**
   * 서버 값으로 폼을 다시 초기화 (useState 초기화는 열릴 때 한 번이라 전체 새로고침). 토스트 단추나 느린 응답으로 불릴 땐 이미
   * 다른 화면일 수 있다 — 거기서 새로고침하면 적던 새 현장이 사라지므로 라우터 캐시만 갱신한다.
   */
  function reloadSettings() {
    if (window.location.pathname !== "/settings") { router.refresh(); return; }
    leavingRef.current = true; // 이탈 경고 방지
    window.location.reload();
  }

  /** 저장 실패 안내 — 오래된 화면이라 거절된 경우엔 [새로고침] (홈 화면 앱에는 새로고침 단추가 없다). */
  function saveFailed(e: unknown, fallback: string, note?: string) {
    if (!(e instanceof ApiError) || e.code !== "settings_stale") return toastError(e, fallback, { keepInput: true, description: note });
    toast.error(e.message, {
      description: note,
      duration: 20_000,
      action: { label: "새로고침", onClick: reloadSettings },
    });
  }

  /** 직전 덮어쓰기 되돌리기 — 프리셋과 현재 설정 모두 이전 값으로, 새로고침으로 폼 재초기화. */
  async function undoOverwrite(presetId: string, name: string | null, savedAt: string) {
    try {
      await apiFetch(`/api/presets/${presetId}`, jsonInit("PATCH", { action: "undo", savedAt }), "되돌리기에 실패했습니다");
    } catch (e) {
      if (e instanceof ApiError && e.code === "settings_stale") saveFailed(e, "되돌리기에 실패했습니다");
      else toastError(e, "되돌리기에 실패했습니다", { retry: { label: "되돌리기", onClick: () => { void undoOverwrite(presetId, name, savedAt); } } });
      return;
    }
    toast.success(name ? `'${name}' 저장 전 값으로 되돌렸습니다` : "저장 전 값으로 되돌렸습니다");
    reloadSettings();
  }

  /** 회사명이 비었으면 그 칸으로 데려간다 — 긴 화면 아래에서 [저장]을 누르면 어디를 고칠지 안 보였다. */
  function companyNameMissing(): boolean {
    if (values.companyName.trim()) return false;
    toast.error("회사명을 입력해 주세요 — 넣고 다시 저장하면 바꾼 단가도 같이 저장됩니다");
    const el = document.getElementById("setting-companyName");
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center" });
    return true;
  }

  async function handleSave() {
    if (companyNameMissing()) return;
    setSaving(true);
    let note: string | undefined;
    try {
      ({ note } = await saveLive());
      if (activeId) {
        // 활성 프리셋 덮어쓰기 (현재 단가표 갱신). 실수로 눌렀을 때를 위해 '되돌리기' 제공.
        const failed = `설정은 저장됐지만 '${activeName ?? "프리셋"}' 갱신에 실패했습니다`;
        const res = await apiFetch(`/api/presets/${activeId}`, jsonInit("PATCH", { action: "overwrite" }), failed)
          .catch((e) => { throw e instanceof ApiError && (e.status === 401 || e.code === "settings_stale") ? e : new Error(failed); });
        const { savedAt, canUndo } = (await res.json()) as { savedAt: string; canUndo: boolean };
        const presetId = activeId;
        const name = activeName;
        toast.success(name ? `저장됨 · '${name}' 갱신` : "저장되었습니다", {
          description: note,
          // 단가가 그대로인 저장(계좌만 고침 등)은 되돌릴 게 없다.
          ...(canUndo ? { duration: 10000, action: { label: "되돌리기", onClick: () => { void undoOverwrite(presetId, name, savedAt); } } } : {}),
        });
      } else {
        // 활성 프리셋 없음 — 라이브는 저장됐고, 이름 붙여 프리셋으로 만들지 물어봄(선택).
        toast.success("저장되었습니다", { description: note });
        setNaming("first");
        setNameInput("");
      }
    } catch (e) {
      saveFailed(e, "저장에 실패했습니다", note);
    } finally {
      setSaving(false);
    }
  }

  /** 이름 확정 — 먼저 저장하고 새 프리셋 생성. 첫 저장 뒤 이름 칸이 떠 있는 사이 고친 단가도 같이 들어간다. */
  async function confirmPresetName() {
    const name = nameInput.trim();
    const problem = newPresetNameProblem(name, presetList);
    if (problem) { toast.error(problem); return; }
    if (companyNameMissing()) return;
    setSaving(true);
    let note: string | undefined;
    try {
      const saved = await saveLive(name);
      note = saved.note;
      const res = await apiFetch("/api/presets", jsonInit("POST", { name, basePresetId: saved.presetId }), "프리셋 저장에 실패했습니다");
      const preset = await res.json();
      setPresetList((l) => [...l, { id: preset.id, name: preset.name }]);
      setActiveId(preset.id);
      setServerPresetId(preset.id);
      setNaming(null); setNameInput("");
      toast.success(`'${name}' 프리셋으로 저장되었습니다`, { description: note });
      router.refresh();
    } catch (e) {
      saveFailed(e, "프리셋 저장에 실패했습니다", note);
    } finally {
      setSaving(false);
    }
  }

  /** 프리셋 활성화(전환) — 서버에서 PricingSettings 에 값 복사 후 새로고침으로 폼 재초기화. */
  async function activatePreset(id: string) {
    if (dirty && !confirm("저장하지 않은 변경이 있습니다. 다른 단가표를 불러오면 사라집니다. 계속할까요?")) return;
    if (!dirty && activeId === null && !savedIsFactory &&
        !confirm("지금 단가는 이름 없이 저장돼 있어 불러오면 덮어써집니다. 보관하려면 먼저 '다른 이름으로' 저장하세요. 계속할까요?")) return;
    setSaving(true);
    try {
      await apiFetch(`/api/presets/${id}`, jsonInit("PATCH", { action: "activate", basePresetId: serverPresetId }), "불러오기에 실패했습니다");
      reloadSettings();
    } catch (e) {
      saveFailed(e, "불러오기에 실패했습니다");
      setSaving(false);
    }
  }

  async function deletePreset(id: string, name: string) {
    if (!confirm(`'${name}' 프리셋을 삭제할까요?`)) return;
    try {
      await apiFetch(`/api/presets/${id}`, { method: "DELETE" }, "삭제에 실패했습니다");
    } catch (e) {
      toastError(e, "삭제에 실패했습니다", { keepInput: true });
      return;
    }
    setPresetList((l) => l.filter((x) => x.id !== id));
    if (activeId === id) setActiveId(null);
    if (serverPresetId === id) setServerPresetId(null);
    router.refresh(); // 뒤로 가기로 돌아왔을 때 지운 단가표가 다시 보이지 않게
    toast.success(`'${name}' 프리셋을 삭제했습니다`);
  }

  // 공장 기본값 불러오기 — 불러오기 목록의 "공장 기본값" 항목에서 호출.
  // 단가·계수만 DEFAULTS 로, 회사정보·안내문구·견적번호는 유지. 화면(state)만 바꾸고
  // 저장해야 적용 (비파괴). 활성 프리셋 해제 (activeId=null = 공장 기본값 상태 — 저장 시 서버도 해제).
  function loadFactoryDefaults() {
    setValues((v) => ({
      ...DEFAULTS,
      companyName: v.companyName,
      companyPhone: v.companyPhone,
      companyAddress: v.companyAddress,
      businessRegistrationNumber: v.businessRegistrationNumber,
      sealImageUrl: v.sealImageUrl,
      bankAccount: v.bankAccount,
      noticeText: v.noticeText,
      estimateNumberStart: v.estimateNumberStart,
    }));
    setMaterialWidths({});
    setAccessoryLengths({});
    setInsulationUnitAreas({});
    setCatalogGroupDefaults({});
    setCatalogPrices({});
    setThicknessMultipliers({});
    setRoofShapeLossRates({});
    setFactoryLoaded(true);
    setActiveId(null);
    setPickerOpen(false);
    toast.success("공장 기본값을 불러왔어요. 저장하면 적용됩니다.");
  }

  return (
    <>
      {/* ── 단가표 바 (불러오기: 공장 기본값 + 내 프리셋) ── */}
      <div className="bg-card rounded-2xl border border-border/60 p-3 mb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] text-muted-foreground">현재 단가표</p>
            <p className="text-sm font-semibold text-foreground truncate">
              {activeName ?? unnamedLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPickerOpen((o) => !o)}
            className="px-3 h-9 rounded-full bg-muted text-foreground text-xs font-semibold pressable shrink-0"
          >
            불러오기
          </button>
        </div>

        {/* 불러오기 목록 — 공장 기본값(못 지움) + 내 프리셋(지울 수 있음) */}
        {pickerOpen && (
          <div className="mt-2 pt-2 border-t border-border/40 space-y-1">
            <button
              type="button"
              onClick={loadFactoryDefaults}
              disabled={saving}
              className={`w-full text-left px-3 py-2 rounded-xl text-sm pressable ${activeId === null && savedIsFactory ? "bg-primary/10 text-primary font-semibold" : "bg-muted/40 text-foreground"}`}
            >
              공장 기본값{activeId === null && savedIsFactory ? " · 현재" : ""}
            </button>
            {presetList.map((p) => (
              <div key={p.id} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => activatePreset(p.id)}
                  disabled={saving}
                  className={`flex-1 text-left px-3 py-2 rounded-xl text-sm pressable ${p.id === activeId ? "bg-primary/10 text-primary font-semibold" : "bg-muted/40 text-foreground"}`}
                >
                  {p.name}{p.id === activeId ? " · 현재" : ""}
                </button>
                <button
                  type="button"
                  onClick={() => { void deletePreset(p.id, p.name); }}
                  className="w-8 h-8 grid place-items-center rounded-full bg-muted/60 pressable shrink-0"
                  aria-label="삭제"
                >
                  <X size={13} className="text-muted-foreground" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3 pb-4">
        {FIELDS.map(({ section, emoji, tier, items }, idx) => {
          const isTierStart = idx === 0 || FIELDS[idx - 1].tier !== tier;
          const tierLabel = isTierStart ? TIER_LABELS[tier] : "";
          return (
          <Fragment key={section}>
            {tierLabel && (
              <div className="flex items-center gap-2 pt-3 px-1">
                <span className="text-[11px] font-semibold text-muted-foreground/70 uppercase tracking-wide">{tierLabel}</span>
                <span className="flex-1 h-px bg-border/60" />
              </div>
            )}
          {/* 단가표 첫 섹션 직전에 강판 + 부자재 전용 카드 2개 렌더 */}
          {section === "하지 작업 단가" && (
            <SteelSheetPricingCard
              values={values}
              widths={materialWidths}
              peFoam={values.peFoamPricePerSqm}
              onPriceChange={(key, v) => setField(key as keyof typeof DEFAULTS, v as never)}
              onWidthChange={setWidth}
              onPeFoamChange={(v) => setField("peFoamPricePerSqm", v)}
            />
          )}
          {section === "하지 작업 단가" && (
            <AccessoryPricingCard
              values={values}
              lengths={accessoryLengths}
              onPriceChange={(key, v) => setField(key as keyof typeof DEFAULTS, v as never)}
              onLenChange={setAccLen}
            />
          )}
          {section === "하지 작업 단가" && (
            <ThicknessMultCard
              overrides={thicknessMultipliers}
              onChange={(t, mult) => setThicknessMultipliers((prev) => {
                if (mult === undefined) return omitKey(prev, t);
                return { ...prev, [t]: mult };
              })}
            />
          )}
          {section === "하지 작업 단가" && (
            <SubstructurePricingCard
              values={values}
              onChange={(key, v) => setField(key as keyof typeof DEFAULTS, v as never)}
            />
          )}
          {section === "하지 작업 단가" && (
            <GroupDefaultsCard
              values={catalogGroupDefaults}
              onChange={(group, simpleValue) => setCatalogGroupDefaults((prev) => {
                if (simpleValue === undefined) return omitKey(prev, group);
                return { ...prev, [group]: { ...prev[group], simpleValue } };
              })}
            />
          )}
          {section === "하지 작업 단가" && (
            <CatalogPricesCard
              overrides={catalogPrices}
              onChange={(key, price) => setCatalogPrices((prev) => {
                if (price === undefined) return omitKey(prev, key);
                return { ...prev, [key]: price };
              })}
            />
          )}
          {items.length > 0 && (
          <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
            <div className="px-5 pt-4 pb-2 flex items-center gap-2">
              <span className="text-lg">{emoji}</span>
              <h2 className="font-semibold text-foreground">{section}</h2>
            </div>
            <div className="divide-y divide-border/40">
              {items.map(({ key, label, unit, step, pct }) => {
                const rawVal = values[key];
                const isStr = key === "companyName" || key === "companyPhone" || key === "companyAddress" || key === "businessRegistrationNumber" || key === "sealImageUrl" || key === "substructureMode" || key === "bankAccount" || key === "noticeText";
                const displayVal = isStr
                  ? String(rawVal)
                  : pct
                  ? String(Math.round((rawVal as number) * 100))
                  : String(rawVal);

                // 문자열 필드(회사명·연락처·주소·사업자번호·계좌)는 값이 길어 잘리므로
                // 라벨 위 + 전폭 입력으로 스택. 전화·사업자번호는 입력 중 자동 포맷.
                const format = key === "companyPhone" ? formatPhone : key === "businessRegistrationNumber" ? formatBizNo : (raw: string) => raw;
                const strPlaceholder = key === "companyPhone" ? "010-1234-5678"
                  : key === "businessRegistrationNumber" ? "123-45-67890"
                  : key === "bankAccount" ? "신한 110-123-456789 (예금주)"
                  : key === "companyName" ? "예: 한빛지붕"
                  : "";

                if (isStr) {
                  return (
                    <div key={key} className="px-5 py-3">
                      <Label htmlFor={`setting-${key}`} className="text-sm text-muted-foreground mb-1.5 block">{label}</Label>
                      <Input
                        id={`setting-${key}`}
                        type="text"
                        inputMode={key === "companyPhone" ? "tel" : key === "businessRegistrationNumber" ? "numeric" : "text"}
                        value={displayVal}
                        placeholder={strPlaceholder}
                        onChange={(e) => setField(key as "companyName", formatWhileTyping(e.target, format))}
                        onBlur={(e) => { const tidy = format(e.target.value); if (tidy !== displayVal) setField(key as "companyName", tidy); }}
                        className="h-11 w-full font-medium text-foreground border-border/60 rounded-xl"
                      />
                    </div>
                  );
                }

                return (
                  <div key={key} className="px-5 py-3 flex items-center gap-3">
                    <Label className="flex-1 text-sm text-muted-foreground">{label}</Label>
                    <div className="relative w-36 shrink-0">
                      {/* 입력 중엔 친 글자 그대로 (소수점 % 가능, 지워도 기본값이 끼어들지 않음) */}
                      <BufferedNumberInput
                        value={rawVal as number}
                        scale={pct ? 100 : 1}
                        maxDecimals={pct ? 2 : 4}
                        integer={!pct && !(step && step < 1)}
                        min={key === "defaultMarginRate" ? -1 : 0}
                        max={key === "defaultMarginRate" ? 0.99 : undefined}
                        onValueChange={(n) => { if (n !== undefined) setField(key as "materialPricePerSqm", n); }}
                        className="h-11 text-right pr-8 font-semibold text-foreground tabular-nums border-border/60 rounded-xl"
                      />
                      {unit && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium pointer-events-none">{unit}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          )}
          {/* 회사 정보 직속 — 직인 + 견적서 안내 문구 */}
          {section === "회사 정보" && (
            <SealAndNoticeCard
              sealImageUrl={values.sealImageUrl}
              onSealChange={(url) => setField("sealImageUrl", url)}
              noticeText={values.noticeText}
              onNoticeChange={(t) => setField("noticeText", t)}
            />
          )}

          {/* 스틸방수 섹션 직전 — 절곡 / 소모품 / 단열재 카드 */}
          {section === "스틸방수 단가" && (
            <BendingPricingCard
              values={values}
              onChange={(key, v) => setField(key as keyof typeof DEFAULTS, v as never)}
            />
          )}
          {section === "스틸방수 단가" && (
            <ConsumablesPricingCard
              values={values}
              onChange={(key, v) => setField(key as keyof typeof DEFAULTS, v as never)}
            />
          )}
          {section === "스틸방수 단가" && (
            <InsulationPricingCard
              values={values}
              unitAreas={insulationUnitAreas}
              onPriceChange={(key, v) => setField(key as keyof typeof DEFAULTS, v as never)}
              onAreaChange={setInsArea}
            />
          )}

          {/* 기본 마진율 바로 아래 — 마진 분배 비율 */}
          {section === "마진" && (
            <MarginDistributionCard
              material={values.marginMaterialRatio}
              labor={values.marginLaborRatio}
              profit={values.marginProfitRatio}
              onChange={(field, val) => {
                if (field === "material") setField("marginMaterialRatio", val);
                else if (field === "labor") setField("marginLaborRatio", val);
                else setField("marginProfitRatio", val);
              }}
            />
          )}

          {/* 견적 기본값 아래 — 정책 토글 (VAT / 로스율 적용·방식 / 기본 하지) */}
          {section === "견적 기본값" && (
            <div className="bg-card rounded-2xl border border-border/60 p-5 space-y-4">
              <label className="flex items-center gap-3 cursor-pointer">
                <Checkbox
                  checked={values.vatIncludedByDefault}
                  onCheckedChange={(c) => setField("vatIncludedByDefault", c === true)}
                  className="w-5 h-5"
                />
                <span className="flex-1">
                  <span className="block font-medium text-foreground text-sm">VAT 포함을 기본값으로</span>
                  <span className="block text-xs text-muted-foreground mt-0.5">새 견적의 부가세 표시 방식</span>
                </span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer">
                <Checkbox
                  checked={values.useLossRateByDefault}
                  onCheckedChange={(c) => setField("useLossRateByDefault", c === true)}
                  className="w-5 h-5"
                />
                <span className="flex-1">
                  <span className="block font-medium text-foreground text-sm">자재 로스율을 기본 적용</span>
                  <span className="block text-xs text-muted-foreground mt-0.5">새 견적 만들 때 로스율 토글이 켜진 상태로 시작</span>
                </span>
              </label>
              {/* 로스율 적용 모드 — 자동(지붕형태별) vs 수동(디폴트값) */}
              <div className="pt-2 border-t border-border/40">
                <div className="font-medium text-foreground text-sm mb-2">로스율 적용 방식</div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: "auto", label: "지붕 형태별 자동", desc: "박공 7% · 모임 12% · 멘사드 18% 등" },
                    { value: "manual", label: "디폴트 항상 적용", desc: `위 ${Math.round(values.defaultLossRate * 100)}% 사용` },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setField("lossRateMode", opt.value as "auto" | "manual")}
                      className={`pressable rounded-xl py-2.5 px-3 text-left border ${
                        values.lossRateMode === opt.value
                          ? "border-primary bg-primary/5 text-primary"
                          : "border-border/60 bg-card text-foreground"
                      }`}
                    >
                      <div className="text-sm font-semibold">{opt.label}</div>
                      <div className="text-[10px] text-muted-foreground mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground mt-1.5">
                  자동 모드 + 지붕 형태 미선택 시엔 디폴트 로스율 사용
                </p>
              </div>
              <div className="pt-2 border-t border-border/40">
                <div className="font-medium text-foreground text-sm mb-2">기본 하지 자재</div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: "wood", label: "목재" },
                    { value: "steel", label: "철재" },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setField("substructureMode", opt.value)}
                      className={`pressable rounded-xl py-2.5 text-sm font-semibold border ${
                        values.substructureMode === opt.value
                          ? "border-primary bg-primary/5 text-primary"
                          : "border-border/60 bg-card text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground mt-1.5">새 견적 만들 때 지붕/옥상지붕 공사의 하지 기본값</p>
              </div>
            </div>
          )}
          {/* 지붕 형태별 자동 로스율 — 로스율 정책 바로 아래 */}
          {section === "견적 기본값" && (
            <RoofLossRatesCard
              overrides={roofShapeLossRates}
              onChange={(shape, rate) => setRoofShapeLossRates((prev) => {
                if (rate === undefined) return omitKey(prev, shape);
                return { ...prev, [shape]: rate };
              })}
            />
          )}
          </Fragment>
          );
        })}
      </div>

      <div className="pb-44" />

      {/* Sticky save bar — sits above the BottomNav.
          평소: [저장 · 활성 갱신] + [다른 이름으로]. 이름 입력 중: [이름][저장][취소]. */}
      <div className="fixed bottom-28 left-0 right-0 z-30 safe-x pointer-events-none">
        <div className="max-w-lg mx-auto px-4 pointer-events-auto">
          {naming ? (
            <div className="bg-card/95 backdrop-blur rounded-2xl border border-border/60 shadow-lg p-2.5 space-y-2">
              <p className="text-[11px] text-muted-foreground px-1">
                {naming === "first" ? "이 단가표를 프리셋으로 저장 (선택)" : "새 프리셋 이름"}
              </p>
              <div className="flex gap-2">
                <Input
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="예: 표준, 겨울 비수기"
                  className="h-12 rounded-xl text-sm flex-1"
                  autoFocus
                />
                <Button onClick={confirmPresetName} disabled={saving} className="h-12 rounded-xl text-sm px-4 font-semibold">저장</Button>
                <Button variant="outline" onClick={() => { setNaming(null); setNameInput(""); }} className="h-12 rounded-xl text-sm px-3">{naming === "first" ? "나중에" : "취소"}</Button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button
                onClick={handleSave}
                disabled={saving}
                className="flex-1 h-14 text-base font-semibold rounded-2xl shadow-lg shadow-primary/25 pressable"
              >
                {saving ? "저장 중..." : <><Check size={20} className="mr-1.5" />{activeName ? `저장 · '${activeName}' 갱신` : "저장"}</>}
              </Button>
              <Button
                variant="outline"
                onClick={() => { setNaming("saveAs"); setNameInput(""); setPickerOpen(false); }}
                disabled={saving}
                className="h-14 px-4 text-sm font-semibold rounded-2xl bg-card shadow-lg pressable"
              >
                다른 이름으로
              </Button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * 강판 자재별 단가 카드 — 자재마다 [유효폭 mm] + [m당 단가] 입력하면
 * ㎡당 환산가를 자동 표시 (천보 단가표는 m당 → 시공은 ㎡ 이라서).
 * 유효폭/m당 단가 모두 사용자가 직접 조정 가능. 환산 = convertMPriceToSqmPrice.
 */
function SteelSheetPricingCard({
  values, widths, peFoam, onPriceChange, onWidthChange, onPeFoamChange,
}: {
  values: Record<string, number | string | boolean>;
  widths: Record<string, number>;
  peFoam: number;
  onPriceChange: (key: string, v: number) => void;
  onWidthChange: (type: string, mm: number) => void;
  onPeFoamChange: (v: number) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🪟</span>
        <h2 className="font-semibold text-foreground">강판 자재별 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        유효폭 + m당 단가 입력 → ㎡당 환산가 자동 계산 (시공은 ㎡ 기준)
      </p>
      <div className="divide-y divide-border/40">
        {STEEL_PRICE_KEYS.map(({ type, label, key }) => {
          const pricePerM = Number(values[key] ?? 0);
          const widthMm = widths[type] ?? MATERIAL_EFFECTIVE_WIDTH_MM[type] ?? 700;
          const sqm = pricePerM > 0 ? convertMPriceToSqmPrice(pricePerM, type, widths) : 0;
          return (
            <div key={type} className="px-5 py-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium text-foreground">{label}</span>
                <span className="text-[11px] font-semibold text-primary tabular-nums">
                  {sqm > 0 ? `→ ㎡당 ${sqm.toLocaleString("ko-KR")}원` : type === "tambour" ? "템바징크 ㎡당 단가로 계산" : "0원으로 계산"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {/* 유효폭 */}
                <div className="relative flex-1">
                  <Input
                    type="number" inputMode="numeric"
                    value={String(widthMm)}
                    onChange={(e) => onWidthChange(type, parseInt(e.target.value) || 0)}
                    className="h-11 text-right pr-9 tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">mm</span>
                </div>
                {/* m당 단가 */}
                <div className="relative flex-1">
                  <Input
                    type="number" inputMode="numeric"
                    value={String(pricePerM)}
                    onChange={(e) => onPriceChange(key, parseInt(e.target.value) || 0)}
                    className="h-11 text-right pr-9 font-semibold tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/m</span>
                </div>
              </div>
            </div>
          );
        })}
        {/* PE폼 부착 추가비용 — 강판 옵션이라 여기로 (㎡당, 강판 면적에 가산) */}
        <div className="px-5 py-3 flex items-center gap-3 bg-muted/20">
          <Label className="flex-1 text-sm text-muted-foreground">PE폼 부착 추가 (㎡당)</Label>
          <div className="relative w-36 shrink-0">
            <Input
              type="number" inputMode="numeric"
              value={String(peFoam)}
              onChange={(e) => onPeFoamChange(parseInt(e.target.value) || 0)}
              className="h-11 text-right pr-8 font-semibold tabular-nums rounded-xl"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">원</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 부자재 규격 단가 카드 — 용마루/물받이처럼 규격(3m/5m) 기성품.
 * [규격 길이 mm] + [규격당 가격] 입력 → "m당 X원" 환산 표시.
 * priceKey 에는 m당 단가로 저장 (자동 추정 로직 호환). 길이는 accessoryLengths JSON.
 * (실제 견적 시 규격 단위 올림 — 10m면 3m×4개 — 은 Phase 3 엔진에서.)
 */
function AccessoryPricingCard({
  values, lengths, onPriceChange, onLenChange,
}: {
  values: Record<string, number | string | boolean>;
  lengths: Record<string, number>;
  onPriceChange: (key: string, perM: number) => void;
  onLenChange: (lenKey: string, mm: number) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🧱</span>
        <h2 className="font-semibold text-foreground">부자재 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        규격 자재(용마루 3m·물받이 5m)는 규격당 가격 입력 → m당 환산. 처마·엔드캡은 단순 단가.
      </p>
      <div className="divide-y divide-border/40">
        {/* 규격 기성품 — 규격 + 규격당 가격 → m당 환산 */}
        {ACCESSORY_SPEC_KEYS.map(({ lenKey, priceKey, label, defaultLenMm }) => {
          const lenMm = lengths[lenKey] ?? defaultLenMm;
          const perM = Number(values[priceKey] ?? 0);
          const lenM = lenMm / 1000;
          const pricePerSpec = lenM > 0 ? Math.round(perM * lenM) : 0;
          return (
            <div key={lenKey} className="px-5 py-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium text-foreground">{label}</span>
                <span className="text-[11px] font-semibold text-primary tabular-nums">
                  {perM > 0 ? `→ m당 ${perM.toLocaleString("ko-KR")}원` : "0원으로 계산"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <BufferedNumberInput
                    value={lenMm}
                    integer min={0} emptyValue={0}
                    onValueChange={(mm) => onLenChange(lenKey, mm ?? 0)}
                    className="h-11 text-right pr-9 tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">mm</span>
                </div>
                <div className="relative flex-1">
                  <BufferedNumberInput
                    value={pricePerSpec}
                    integer min={0} emptyValue={0}
                    onValueChange={(spec) => onPriceChange(priceKey, lenM > 0 ? Math.round((spec ?? 0) / lenM) : 0)}
                    className="h-11 text-right pr-9 font-semibold tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/개</span>
                </div>
              </div>
            </div>
          );
        })}
        {/* 규격 없는 단순 단가 — 처마(m당)/엔드캡(개당) */}
        {ACCESSORY_FLAT_KEYS.map(({ priceKey, label, unit }) => (
          <div key={priceKey} className="px-5 py-3 flex items-center gap-3">
            <Label className="flex-1 text-sm text-muted-foreground">{label}</Label>
            <div className="relative w-36 shrink-0">
              <Input
                type="number" inputMode="numeric"
                value={String(Number(values[priceKey] ?? 0))}
                onChange={(e) => onPriceChange(priceKey, parseInt(e.target.value) || 0)}
                className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">{unit}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 추가 자재 그룹 기본값 카드 — 견적 폼 5번(추가 자재) 심플 모드의 "내 기본값".
 * 여기서 바꾸면 이후 모든 새 견적의 자동 라인이 이 값으로 (견적별 조정은 폼에서).
 */
function GroupDefaultsCard({
  values, onChange,
}: {
  values: Record<string, { simpleValue?: number }>;
  onChange: (group: string, simpleValue: number | undefined) => void;
}) {
  const builtIn = defaultGroupModes(null); // 지붕 기준 built-in (스틸방수 차이는 체크 기본뿐)
  const ROWS: { group: string; label: string; unit: string; pct?: boolean }[] = [
    { group: "bending",   label: "절곡 (㎡당)",            unit: "원/㎡" },
    { group: "finishing", label: "마감재 기성품 (㎡당)",   unit: "원/㎡" },
    { group: "accessory", label: "부자재 (자재비 대비)",   unit: "%", pct: true },
    { group: "gutter",    label: "물받이 부속 (m당)",      unit: "원/m" },
  ];
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📦</span>
        <h2 className="font-semibold text-foreground">추가 자재 기본값 (심플 모드)</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        견적의 추가 자재 4그룹이 자동 계산에 쓰는 기본값. 비워두면 공장 기본.
      </p>
      <div className="divide-y divide-border/40">
        {ROWS.map(({ group, label, unit, pct }) => {
          const saved = values[group]?.simpleValue;
          const base = builtIn[group as keyof typeof builtIn]?.simpleValue ?? 0;
          const placeholder = pct ? String(Math.round(base * 1000) / 10) : String(base);
          return (
            <div key={group} className="px-5 py-3 flex items-center gap-3">
              <Label className="flex-1 text-sm text-muted-foreground">{label}</Label>
              <div className="relative w-32 shrink-0">
                <BufferedNumberInput
                  value={saved}
                  scale={pct ? 100 : 1}
                  maxDecimals={pct ? 1 : 0}
                  min={0}
                  emptyValue="unset"
                  placeholder={placeholder}
                  onValueChange={(v) => onChange(group, v)}
                  className="h-11 text-right pr-11 font-semibold tabular-nums rounded-xl"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">{unit}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 카탈로그 아이템 단가 카드 — 천보 기본가 위에 업체별 실거래가 override (~40개).
 * 기본 접힘. 빈 칸 = 천보 기본가(placeholder 표시). 기성품 용마루 자동 라인에도 적용.
 */
function CatalogPricesCard({
  overrides, onChange,
}: {
  overrides: Record<string, number>;
  onChange: (key: string, price: number | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const grouped = groupCatalog(DEFAULT_CATALOG);
  const changedCount = Object.keys(overrides).length;
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-5 pt-4 pb-3 flex items-center gap-2 pressable text-left"
      >
        <span className="text-lg">🏷️</span>
        <h2 className="font-semibold text-foreground flex-1">
          카탈로그 단가표{changedCount > 0 && <span className="ml-2 text-xs font-semibold text-primary">{changedCount}개 변경됨</span>}
        </h2>
        <span className="text-xs text-muted-foreground">{open ? "접기" : "펼치기"}</span>
      </button>
      {open && (
        <div className="px-5 pb-4">
          <p className="text-[11px] text-muted-foreground mb-2">
            빈 칸 = 천보 기본가. 여기 단가는 기성품 자동 라인과 상세 모드 양쪽에 적용.
          </p>
          {CATALOG_CATEGORIES.map((cat) => {
            const items = grouped[cat.value];
            if (!items || items.length === 0) return null;
            return (
              <div key={cat.value} className="mb-3">
                <div className="text-[10px] font-semibold text-muted-foreground mb-1">{cat.label}</div>
                <div className="divide-y divide-border/30">
                  {items.map((item) => (
                    <div key={item.key} className="py-1.5 flex items-center gap-2">
                      <span className="flex-1 text-xs text-foreground">{item.label}</span>
                      <div className="relative w-28 shrink-0">
                        <Input
                          type="number" inputMode="numeric"
                          value={overrides[item.key] != null ? String(overrides[item.key]) : ""}
                          placeholder={item.price.toLocaleString("ko-KR")}
                          onChange={(e) => {
                            const raw = parseInt(e.target.value);
                            onChange(item.key, Number.isFinite(raw) && raw > 0 ? raw : undefined);
                          }}
                          className="h-9 text-right pr-9 text-xs font-semibold tabular-nums rounded-lg"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] text-muted-foreground pointer-events-none">원/{item.unit}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * 두께 배수 카드 — 0.45t 기준가에 곱하는 두께별 배수. 빈 칸 = 공장 기본.
 */
function ThicknessMultCard({
  overrides, onChange,
}: {
  overrides: Record<string, number>;
  onChange: (t: string, mult: number | undefined) => void;
}) {
  const ROWS = [
    { t: "0.4", base: 0.92 },
    { t: "0.5", base: 1.08 },
    { t: "0.6", base: 1.22 },
  ];
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📐</span>
        <h2 className="font-semibold text-foreground">강판 두께 배수</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        0.45t 단가 × 배수 = 해당 두께 단가. 0.45t = 기준(1.0) 고정.
      </p>
      <div className="divide-y divide-border/40">
        {ROWS.map(({ t, base }) => (
          <div key={t} className="px-5 py-3 flex items-center gap-3">
            <Label className="flex-1 text-sm text-muted-foreground">{t}t</Label>
            <div className="relative w-28 shrink-0">
              <Input
                type="number" inputMode="decimal" step={0.01}
                value={overrides[t] != null ? String(overrides[t]) : ""}
                placeholder={String(base)}
                onChange={(e) => {
                  const raw = parseFloat(e.target.value);
                  onChange(t, Number.isFinite(raw) && raw > 0 ? raw : undefined);
                }}
                className="h-11 text-right pr-8 font-semibold tabular-nums rounded-xl"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">배</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 지붕형태별 자동 로스율 카드 — 로스율 '자동' 모드가 쓰는 형태별 값. 빈 칸 = 공장 기본.
 */
function RoofLossRatesCard({
  overrides, onChange,
}: {
  overrides: Record<string, number>;
  onChange: (shape: string, rate: number | undefined) => void;
}) {
  const shapes = ROOF_SHAPES.filter((s) => s.value !== "other");
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📉</span>
        <h2 className="font-semibold text-foreground">지붕 형태별 자동 로스율</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        로스율 &quot;자동&quot; 모드에서 지붕 형태별로 적용되는 값. 빈 칸 = 공장 기본.
      </p>
      <div className="divide-y divide-border/40">
        {shapes.map((s) => {
          const base = Math.round((lossRateForRoofShape(s.value) ?? 0) * 1000) / 10;
          const saved = overrides[s.value];
          return (
            <div key={s.value} className="px-5 py-3 flex items-center gap-3">
              <Label className="flex-1 text-sm text-muted-foreground">{s.label} <span className="text-[10px]">({s.desc})</span></Label>
              <div className="relative w-24 shrink-0">
                <BufferedNumberInput
                  value={saved}
                  scale={100}
                  maxDecimals={1}
                  min={0}
                  max={0.99}
                  emptyValue="unset"
                  placeholder={String(base)}
                  onValueChange={(v) => onChange(s.value, v !== undefined && v > 0 ? v : undefined)}
                  className="h-11 text-right pr-8 font-semibold tabular-nums rounded-xl"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">%</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 하지 단가 카드 — 개당 매입단가 × 개/㎡ 계수 → ㎡당 환산 표시.
 * 옛 "㎡당 한 덩어리" 대신, 사장님이 아는 두 숫자(개당 가격 + 격자 기준 개수)로 쪼갬.
 *   목재 40×50×3.6m 낙송 (30×60 격자 → 1.4개/㎡), 철재 아연각관 40×40×6m (30×80 → 0.76개/㎡).
 * 견적 결과도 "목재 X개" 발주 수량으로 떨어짐.
 */
function SubstructurePricingCard({
  values, onChange,
}: {
  values: Record<string, number | string | boolean>;
  onChange: (key: string, v: number) => void;
}) {
  const ROWS: { priceKey: string; coeffKey: string; label: string; spec: string }[] = [
    { priceKey: "substructureWoodPricePerPiece",  coeffKey: "substructureWoodPiecesPerSqm",  label: "목재 하지", spec: "40×50×3.6m 낙송" },
    { priceKey: "substructureSteelPricePerPiece", coeffKey: "substructureSteelPiecesPerSqm", label: "철재 하지", spec: "아연각관 40×40×6m" },
  ];
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🪵</span>
        <h2 className="font-semibold text-foreground">하지 작업 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        개당 매입단가 × ㎡당 개수(격자 기준) → ㎡당 환산. 견적엔 개수로 떨어짐.
      </p>
      <div className="divide-y divide-border/40">
        {ROWS.map(({ priceKey, coeffKey, label, spec }) => {
          const pricePerPiece = Number(values[priceKey] ?? 0);
          const piecesPerSqm = Number(values[coeffKey] ?? 0);
          const perSqm = Math.round(pricePerPiece * piecesPerSqm);
          const piecesPerPyeong = Math.round(piecesPerSqm * 3.3058 * 10) / 10;
          const perPyeong = Math.round(perSqm * 3.3058);
          return (
            <div key={priceKey} className="px-5 py-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium text-foreground">{label} <span className="text-[10px] text-muted-foreground font-normal">{spec}</span></span>
                <span className="text-[11px] font-semibold text-primary tabular-nums">
                  {perSqm > 0 ? `평당 ${piecesPerPyeong}개 · ${perPyeong.toLocaleString("ko-KR")}원` : "값 입력 필요"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Input
                    type="number" inputMode="numeric"
                    value={String(pricePerPiece)}
                    onChange={(e) => onChange(priceKey, parseInt(e.target.value) || 0)}
                    className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/개</span>
                </div>
                <span className="text-xs text-muted-foreground">×</span>
                <div className="relative flex-1">
                  <Input
                    type="number" inputMode="decimal" step={0.1}
                    value={String(piecesPerSqm)}
                    onChange={(e) => onChange(coeffKey, parseFloat(e.target.value) || 0)}
                    className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">개/㎡</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 절곡 단가 카드 — 절곡 기준 단가(1mm·3m) + 부재별 넓이(mm)를 한 곳에.
 * 부재마다 3m당 = 넓이 × 기준단가 환산 표시. 강판 카드와 동일 패턴.
 */
function BendingPricingCard({
  values, onChange,
}: {
  values: Record<string, number | string | boolean>;
  onChange: (key: string, v: number) => void;
}) {
  const unit = Number(values.bendingPricePerMmPer3m ?? 0);
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📐</span>
        <h2 className="font-semibold text-foreground">절곡 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        기준 단가(1mm·3m) × 부재 넓이 → 3m당 절곡 가격 자동 표시
      </p>
      <div className="divide-y divide-border/40">
        {/* 기준 단가 행 */}
        <div className="px-5 py-3 flex items-center gap-3">
          <Label className="flex-1 text-sm text-muted-foreground">절곡 단가 (1mm × 3m 기준)</Label>
          <div className="relative w-36 shrink-0">
            <Input
              type="number" inputMode="numeric"
              value={String(unit)}
              onChange={(e) => onChange("bendingPricePerMmPer3m", parseInt(e.target.value) || 0)}
              className="h-11 text-right pr-8 font-semibold tabular-nums rounded-xl"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원</span>
          </div>
        </div>
        {BENDING_PART_KEYS.map(({ key, label }) => {
          const widthMm = Number(values[key] ?? 0);
          const per3m = widthMm > 0 && unit > 0 ? widthMm * unit : 0;
          return (
            <div key={key} className="px-5 py-3">
              {/* 강판 카드와 동일 레이아웃 — 라벨 + 환산단가(우상단), 입력 아래 풀폭 */}
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium text-foreground">{label}</span>
                <span className="text-[11px] font-semibold text-primary tabular-nums">
                  {per3m > 0 ? `→ 3m당 ${per3m.toLocaleString("ko-KR")}원` : "넓이 입력 필요"}
                </span>
              </div>
              <div className="relative">
                <Input
                  type="number" inputMode="numeric"
                  value={String(widthMm)}
                  onChange={(e) => onChange(key, parseInt(e.target.value) || 0)}
                  className="h-11 text-right pr-9 font-semibold tabular-nums rounded-xl"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">mm</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 소모품 단가 카드 — 스크류(봉지 환산) + 실리콘(낱개) 한 곳에.
 * 스크류: [봉지당 개수]+[봉지 가격] → "1개당 X원" 환산, priceKey 엔 1개당 저장.
 * 실리콘: 낱개 단가 직접.
 */
function ConsumablesPricingCard({
  values, onChange,
}: {
  values: Record<string, number | string | boolean>;
  onChange: (key: string, v: number) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🔩</span>
        <h2 className="font-semibold text-foreground">소모품 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        스크류는 봉지당 개수 + 봉지 가격 → 1개당 환산. 실리콘은 낱개 단가.
      </p>
      <div className="divide-y divide-border/40">
        <ScrewRow
          label="스크류 (대)"
          perPiece={Number(values.screwLargePrice ?? 0)}
          perBag={Number(values.screwLargePerBag ?? 0)}
          coeff={Number(values.screwLargePerSqm ?? 0)}
          coeffUnit="개/㎡"
          areaDriven
          onPerBagChange={(n) => onChange("screwLargePerBag", n)}
          onPerPieceChange={(p) => onChange("screwLargePrice", p)}
          onCoeffChange={(c) => onChange("screwLargePerSqm", c)}
        />
        <ScrewRow
          label="스크류 (소)"
          perPiece={Number(values.screwSmallPrice ?? 0)}
          perBag={Number(values.screwSmallPerBag ?? 0)}
          coeff={Number(values.screwSmallPerBendM ?? 0)}
          coeffUnit="개/m"
          onPerBagChange={(n) => onChange("screwSmallPerBag", n)}
          onPerPieceChange={(p) => onChange("screwSmallPrice", p)}
          onCoeffChange={(c) => onChange("screwSmallPerBendM", c)}
        />
        {/* 실리콘 — 낱개 단가 + 1개 커버 길이 */}
        <div className="px-5 py-3">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-sm font-medium text-foreground">실리콘</span>
            <span className="text-[11px] font-semibold text-primary tabular-nums">
              접합부 {Number(values.siliconeCoverageM ?? 6)}m당 1개
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Input
                type="number" inputMode="numeric"
                value={String(Number(values.siliconePrice ?? 0))}
                onChange={(e) => onChange("siliconePrice", parseInt(e.target.value) || 0)}
                className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/개</span>
            </div>
            <span className="text-xs text-muted-foreground">/</span>
            <div className="relative flex-1">
              <Input
                type="number" inputMode="decimal" step={0.5}
                value={String(Number(values.siliconeCoverageM ?? 6))}
                onChange={(e) => onChange("siliconeCoverageM", parseFloat(e.target.value) || 0)}
                className="h-11 text-right pr-12 tabular-nums rounded-xl"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">m/개</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 스크류 한 행 — 봉지 가격 로컬 버퍼로 받아서(타이핑 중 재계산 간섭 X)
 * 1개당 = round(봉지가격 / 봉지개수) 저장. InsulationRow 와 동일 패턴.
 */
function ScrewRow({
  label, perPiece, perBag, coeff, coeffUnit, areaDriven, onPerBagChange, onPerPieceChange, onCoeffChange,
}: {
  label: string;
  perPiece: number;
  perBag: number;
  coeff: number;
  coeffUnit: string;
  areaDriven?: boolean;
  onPerBagChange: (n: number) => void;
  onPerPieceChange: (p: number) => void;
  onCoeffChange: (c: number) => void;
}) {
  const [bagBuf, setBagBuf] = useState(() => String(perBag > 0 ? Math.round(perPiece * perBag) : 0));
  const syncRef = useRef({ perBag, perPiece });
  useEffect(() => {
    if (syncRef.current.perBag !== perBag || syncRef.current.perPiece !== perPiece) {
      syncRef.current = { perBag, perPiece };
      setBagBuf(String(perBag > 0 ? Math.round(perPiece * perBag) : 0));
    }
  }, [perBag, perPiece]);

  // 자기 입력은 syncRef 에 먼저 적어 둔다 — 안 그러면 1개당으로 반올림된 값이 치는 도중에 되돌아와
  // 봉지 가격을 덮었다 (1,000개 봉지에 35000 을 치면 "3500" → 4원/개 → 4000 → 40000. 2026-12-24).
  function commitBagPrice(bp: number) {
    setBagBuf(String(bp));
    const next = perBag > 0 ? Math.round(bp / perBag) : 0;
    syncRef.current = { perBag, perPiece: next };
    onPerPieceChange(next);
  }
  function commitCount(raw: string) {
    const n = parseInt(raw) || 0;
    const next = n > 0 ? Math.round((parseInt(bagBuf) || 0) / n) : 0;
    syncRef.current = { perBag: n, perPiece: next };
    onPerBagChange(n);
    onPerPieceChange(next);
  }

  // 소비량 미리보기 — 면적 기반이면 평당 갯수, 길이 기반이면 단위당 그대로.
  const consumptionNote = coeff > 0
    ? (areaDriven
        ? `평당 ${(Math.round(coeff * 3.3058 * 10) / 10).toLocaleString("ko-KR")}개`
        : `절곡 m당 ${coeff.toLocaleString("ko-KR")}개`)
    : "";

  return (
    <div className="px-5 py-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className="text-[11px] font-semibold text-primary tabular-nums">
          {perPiece > 0 ? `1개당 ${perPiece.toLocaleString("ko-KR")}원` : "0원으로 계산"}
          {consumptionNote && <span className="text-muted-foreground font-normal"> · {consumptionNote}</span>}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Input
            type="number" inputMode="numeric"
            value={String(perBag)}
            onChange={(e) => commitCount(e.target.value)}
            className="h-11 text-right pr-12 tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">개/봉</span>
        </div>
        <div className="relative flex-1">
          <BufferedNumberInput
            // 입력 중엔 친 값 그대로, 칸을 나가면 실제로 저장되는 값 (1개당 단가가 원 단위라 15,900 → 16,000).
            value={perBag > 0 ? Math.round(perPiece * perBag) : parseInt(bagBuf) || 0}
            integer grouping
            min={0}
            emptyValue={0}
            onValueChange={(n) => commitBagPrice(n ?? 0)}
            className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/봉</span>
        </div>
      </div>
      {/* 쓰는 양은 다음 줄 — 세 칸을 한 줄에 두면 폰 폭에서 봉지 가격 끝자리가 잘렸다 (30000 → 3000). */}
      <div className="flex items-center gap-2 mt-2">
        <span className="flex-1 text-xs text-muted-foreground">쓰는 양</span>
        <div className="relative flex-1">
          <Input
            type="number" inputMode="decimal" step={0.1}
            value={String(coeff)}
            onChange={(e) => onCoeffChange(parseFloat(e.target.value) || 0)}
            className="h-11 text-right pr-12 tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">{coeffUnit}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * 단열재 제품별 단가 카드 — [단위(롤/판) 면적 ㎡] + [단위 가격] → "㎡당 X원" 환산.
 * 단위면적 미입력(0)이면 환산 없이 ㎡당 직접 입력. priceKey 엔 ㎡당 저장 (로직 호환).
 */
function InsulationPricingCard({
  values, unitAreas, onPriceChange, onAreaChange,
}: {
  values: Record<string, number | string | boolean>;
  unitAreas: Record<string, number>;
  onPriceChange: (key: string, perSqm: number) => void;
  onAreaChange: (typeKey: string, area: number) => void;
}) {
  // 판재(EPS/XPS/PIR)는 장 단위(보통 0.72㎡=600×1200), 열반사는 롤(보통 36㎡=1.2×30).
  const ROWS = [
    { typeKey: "eps",            priceKey: "insulationPriceEps",            label: "스티로폼 (EPS)",    unitLabel: "장", defaultArea: 0.72 },
    { typeKey: "xps",            priceKey: "insulationPriceXps",            label: "아이소핑크 (XPS)",  unitLabel: "장", defaultArea: 0.72 },
    { typeKey: "pir",            priceKey: "insulationPricePir",            label: "경질우레탄폼 (PIR)", unitLabel: "장", defaultArea: 0.72 },
    { typeKey: "thermalReflect", priceKey: "insulationPriceThermalReflect", label: "열반사단열재",      unitLabel: "롤", defaultArea: 36 },
  ];
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🧊</span>
        <h2 className="font-semibold text-foreground">단열재 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        판/롤 면적(㎡) + 장/롤당 가격 입력 → ㎡당 단가 자동 환산. 면적 0이면 ㎡당 직접 입력.
      </p>
      <div className="divide-y divide-border/40">
        {ROWS.map((row) => (
          <InsulationRow
            key={row.typeKey}
            label={row.label}
            unitLabel={row.unitLabel}
            perSqm={Number(values[row.priceKey] ?? 0)}
            area={unitAreas[row.typeKey] ?? 0}
            onAreaChange={(a) => onAreaChange(row.typeKey, a)}
            onPerSqmChange={(p) => onPriceChange(row.priceKey, p)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * 단열재 한 행 — 롤/개당 가격을 로컬 버퍼로 받아서(타이핑 중 재계산 간섭 X)
 * ㎡당 = round(롤가격 / 면적) 으로 저장. 면적 바뀌면 현재 롤가격 유지하며 ㎡당 재계산.
 * 면적 0이면 가격 입력칸이 곧 ㎡당 (환산 없음).
 */
function InsulationRow({
  label, unitLabel, perSqm, area, onAreaChange, onPerSqmChange,
}: {
  label: string;
  unitLabel: string;  // "장" | "롤"
  perSqm: number;
  area: number;
  onAreaChange: (area: number) => void;
  onPerSqmChange: (perSqm: number) => void;
}) {
  // 가격 입력 버퍼 — 면적>0이면 "롤/개당", 면적 0이면 "㎡당". 저장값에서 역산한 초기값.
  const [priceBuf, setPriceBuf] = useState(() =>
    area > 0 ? String(Math.round(perSqm * area)) : String(perSqm)
  );
  // 면적이나 저장 ㎡당이 바뀌면 버퍼 재동기화 (다른 곳에서 값 변경 시).
  const syncRef = useRef({ area, perSqm });
  useEffect(() => {
    if (syncRef.current.area !== area || syncRef.current.perSqm !== perSqm) {
      syncRef.current = { area, perSqm };
      setPriceBuf(area > 0 ? String(Math.round(perSqm * area)) : String(perSqm));
    }
  }, [area, perSqm]);

  function commitPrice(raw: string) {
    setPriceBuf(raw);
    const v = parseInt(raw) || 0;
    const next = area > 0 ? Math.round(v / area) : v;
    syncRef.current = { area, perSqm: next }; // 자기 입력이 반올림돼 되돌아오지 않게
    onPerSqmChange(next);
  }
  // 면적(규격)만 바꾸면 저장된 ㎡당 단가는 그대로 두고 롤가격 표시만 다시 계산한다.
  // (이전엔 입력 중인 롤가격 기준으로 ㎡가를 재계산해서, "2.5" 를 치는 동안 "2" → ㎡가가 튀고
  //  면적을 0 으로 지우면 롤가격이 그대로 ㎡가로 저장됐다.)
  function commitArea(a: number) {
    onAreaChange(a);
  }

  return (
    <div className="px-5 py-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className="text-[11px] font-semibold text-primary tabular-nums">
          {perSqm > 0 ? `→ ㎡당 ${perSqm.toLocaleString("ko-KR")}원` : "0원으로 계산"}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {/* 단위 면적 ㎡ (롤/판 1개) */}
        <div className="relative flex-1">
          <BufferedNumberInput
            value={area}
            min={0}
            emptyValue={0}
            onValueChange={(a) => commitArea(a ?? 0)}
            className="h-11 text-right pr-10 tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">㎡/{unitLabel}</span>
        </div>
        {/* 장/롤당 가격 (면적 0이면 ㎡당 직접) */}
        <div className="relative flex-1">
          <Input
            type="number" inputMode="numeric"
            value={priceBuf}
            onChange={(e) => commitPrice(e.target.value)}
            className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">{area > 0 ? `원/${unitLabel}` : "원/㎡"}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * 직인 이미지 업로드 + 견적서 안내 문구 카드.
 * 직인은 Supabase Storage 의 site-photos 버킷에 올라감 (PDF에 embedded).
 * 안내 문구는 줄바꿈으로 구분된 자유 텍스트; PDF에서 번호 매김.
 */
function SealAndNoticeCard({
  sealImageUrl, onSealChange, noticeText, onNoticeChange,
}: {
  sealImageUrl: string;
  onSealChange: (url: string) => void;
  noticeText: string;
  onNoticeChange: (t: string) => void;
}) {
  const [uploading, setUploading] = useState(false);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      // PNG(긴 변 512px)로 줄여 올린다 — PDF 는 1MB 이하 PNG/JPEG 직인만 그린다 (lib/upload-photo).
      onSealChange(await uploadSeal(file));
      toast.success("직인 이미지가 업로드되었습니다. 저장해야 견적서에 반영됩니다");
    } catch (err) {
      toastError(err, "업로드에 실패했습니다", { keepInput: true });
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📜</span>
        <h2 className="font-semibold text-foreground">견적서 디테일</h2>
      </div>
      <div className="divide-y divide-border/40">
        {/* Seal upload */}
        <div className="px-5 py-3">
          <Label className="text-sm text-muted-foreground mb-2 block">직인 이미지</Label>
          <div className="flex items-center gap-3">
            {sealImageUrl ? (
              <div className="relative shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={sealImageUrl} alt="직인" className="w-16 h-16 rounded-full object-cover border border-border" />
                <button
                  type="button"
                  onClick={() => onSealChange("")}
                  className="absolute -top-1.5 -right-1.5 w-6 h-6 bg-black/80 text-white rounded-full flex items-center justify-center pressable"
                  aria-label="제거"
                >
                  <X size={13} strokeWidth={3} />
                </button>
              </div>
            ) : (
              <div className="w-16 h-16 rounded-full border-2 border-dashed border-border flex items-center justify-center text-xs text-muted-foreground shrink-0">
                (직인)
              </div>
            )}
            <div className="flex-1">
              <label className="inline-flex items-center gap-1.5 px-3 h-10 rounded-xl bg-primary/10 text-primary text-xs font-semibold cursor-pointer pressable">
                <Upload size={14} />
                {uploading ? "업로드 중..." : sealImageUrl ? "다시 업로드" : "직인 이미지 업로드"}
                <input type="file" accept="image/*" className="hidden" onChange={handleUpload} disabled={uploading} />
              </label>
              <p className="text-[10px] text-muted-foreground mt-1.5">PNG로 자동 변환. 배경이 투명하면 더 깔끔하게 보임</p>
            </div>
          </div>
        </div>

        {/* Notice text */}
        <div className="px-5 py-3">
          <Label className="text-sm text-muted-foreground mb-2 block">안내 문구</Label>
          <Textarea
            value={noticeText}
            onChange={(e) => onNoticeChange(e.target.value)}
            rows={3}
            placeholder="견적서 하단 안내 문구. 줄바꿈으로 항목 구분."
            className="text-sm rounded-xl resize-none"
          />
          <p className="text-[10px] text-muted-foreground mt-1">PDF에 1, 2, ... 자동 번호 매겨짐</p>
        </div>
      </div>
    </div>
  );
}

/**
 * 마진 분배 비율 카드 — 견적서 PDF 에서 마진을 자재/인건비/이윤으로 어떻게
 * 흩뿌릴지 정함. 세 값의 합이 1.0(100%) 이 되어야 자연스럽지만, 합이 100%
 * 가 아니어도 PDF 렌더 시점에 정규화되므로 안전함.
 *
 * UI: 세 입력 + 합계 표시 + 100% 가 아니면 부드러운 경고. "기본값으로
 * 되돌리기" 버튼으로 50/25/25 빠르게 복귀.
 */
function MarginDistributionCard({
  material,
  labor,
  profit,
  onChange,
}: {
  material: number;
  labor: number;
  profit: number;
  onChange: (field: "material" | "labor" | "profit", val: number) => void;
}) {
  const matPct = Math.round(material * 100);
  const labPct = Math.round(labor * 100);
  const proPct = Math.round(profit * 100);
  const sum = matPct + labPct + proPct;
  const isOk = sum === 100;

  function reset() {
    onChange("material", 0.5);
    onChange("labor", 0.25);
    onChange("profit", 0.25);
  }

  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📊</span>
        <h2 className="font-semibold text-foreground">마진 분배 비율</h2>
      </div>
      <p className="text-[11px] text-muted-foreground px-5 -mt-1 leading-relaxed">
        견적서 PDF 에서 마진을 어떻게 흩뿌릴지. 자재·인건비는 해당 항목에
        비례 분배되고, &quot;이윤&quot; 은 별도 라인으로 표시됩니다. 합이 100% 가
        되도록 조정해 주세요.
        <span className="block mt-1 text-muted-foreground/80">
          ※ 이윤은 상세 견적서에만 별도 표시되고, 간단 견적서에선 시공비에 포함됩니다.
        </span>
      </p>
      <div className="divide-y divide-border/40 mt-2">
        {(["material", "labor", "profit"] as const).map((field) => {
          const val = field === "material" ? matPct : field === "labor" ? labPct : proPct;
          const label = field === "material" ? "자재에 분배" : field === "labor" ? "인건비에 분배" : "이윤 (별도 라인)";
          return (
            <div key={field} className="px-5 py-3 flex items-center gap-3">
              <Label className="flex-1 text-sm text-muted-foreground">{label}</Label>
              <div className="relative w-28 shrink-0">
                <Input
                  type="number"
                  inputMode="numeric"
                  value={String(val)}
                  onChange={(e) => onChange(field, (parseInt(e.target.value) || 0) / 100)}
                  className="h-11 text-right pr-8 font-semibold text-foreground tabular-nums border-border/60 rounded-xl"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium pointer-events-none">%</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className={`px-5 py-3 flex items-center justify-between text-xs ${isOk ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
        <span>
          합계 <b className="tabular-nums">{sum}%</b>
          {!isOk && <span className="ml-1">— 100% 가 아니면 비율대로 자동 정규화됨</span>}
        </span>
        <button
          type="button"
          onClick={reset}
          className="text-[11px] font-semibold text-primary pressable px-2"
        >
          기본값 (50/25/25)
        </button>
      </div>
    </div>
  );
}
