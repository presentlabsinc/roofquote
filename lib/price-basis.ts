/**
 * 정한 가격 유지 규칙 (2026-12-24 사용자 결정) — "정한 가격은 그대로 두고 마진이 바뀐다".
 *
 * 견적의 원가가 바뀌는 두 길(견적 상세의 라인 수정, 입력값 수정 = replace)이 모두 이 함수로 합계를 다시 낸다.
 * 사용자가 마지막으로 정한 기준(`marginMode`)이 그대로 남고 나머지가 따라 움직인다:
 *   finalPrice — 최종가 그대로 ("850만원에 하기로 했다")
 *   pyeong     — 평당가 그대로 (면적이 바뀌면 평당가 × 새 평수). 번개 견적도 이 모드
 *   amount     — 마진 금액 그대로
 *   percent    — 이 견적의 마진율 그대로 (설정의 기본 마진율이 아니라)
 * 이전엔 '입력값 수정' 저장이 언제나 설정 기본 마진율로 되돌려, 인원 1명만 고쳐도 850만원이 1,056만원이 됐다.
 *
 * 순수 함수 — 서버·클라이언트 공용.
 */
import { calcFromFinalPrice, calcFromSupplyPrice, calcTotals, sqmToPyeong } from "./calculations";

export type MarginMode = "percent" | "amount" | "finalPrice" | "pyeong";

/** 정한 기준의 화면 이름 — "평당가 고정" 처럼 쓴다 (견적 상세·견적 입력의 아래 막대). */
export const KEPT_LABEL: Record<string, string> = {
  finalPrice: "최종 견적가", pyeong: "평당가", amount: "마진 금액", percent: "마진율",
};

/** 기준을 읽어 올 견적 (저장돼 있던 값). */
export interface PriceBasis {
  marginMode: string;
  marginRate: number;
  marginAmount: number;
  supplyPrice: number;
  vat: number;
  finalPrice: number;
  vatIncluded: boolean;
  areaM2: number;
}

export interface KeptPrice {
  marginMode: MarginMode;
  marginRate: number;
  totalCost: number;
  marginAmount: number;
  supplyPrice: number;
  vat: number;
  finalPrice: number;
}

/** 견적의 평당가 (원/평, 부가세 전) — 견적 상세 화면에 보이는 값과 같은 반올림. 면적이 없으면 0. */
export function pyeongPriceOf(e: Pick<PriceBasis, "supplyPrice" | "areaM2">): number {
  const pyeong = e.areaM2 > 0 ? sqmToPyeong(e.areaM2) : 0;
  return pyeong > 0 ? Math.round(e.supplyPrice / pyeong) : 0;
}

/**
 * 바뀐 원가에 이전 기준을 적용한다.
 * `next.areaM2`·`next.vatIncluded` 는 입력값 수정으로 바뀐 값 (라인 수정이면 생략 = 그대로).
 * 부가세 포함 여부가 같이 바뀌면 공급가를 지키고 최종가를 다시 낸다 (상세 화면의 부가세 토글과 같은 규칙).
 */
export function keepPrice(
  prev: PriceBasis,
  totalCost: number,
  next: { areaM2?: number; vatIncluded?: boolean } = {},
): KeptPrice {
  const kept = applyBasis(prev, totalCost, next);
  // 최종가로 정한 견적의 부가세는 '최종가 − 공급가'라 공급가×10% 와 1원 다를 수 있다. 공급가가 그대로면 저장된 부가세를
  // 그대로 둔다 — 부가세를 끈 채 항목을 고치고 다시 켜면 500만원이 5,000,001원이 됐다 (2026-12-25).
  if (kept.supplyPrice !== prev.supplyPrice || Math.abs(kept.vat - prev.vat) !== 1) return kept;
  const included = next.vatIncluded ?? prev.vatIncluded;
  return { ...kept, vat: prev.vat, finalPrice: included ? kept.supplyPrice + prev.vat : kept.supplyPrice };
}

function applyBasis(prev: PriceBasis, totalCost: number, next: { areaM2?: number; vatIncluded?: boolean }): KeptPrice {
  const vatIncluded = next.vatIncluded ?? prev.vatIncluded;
  const areaM2 = next.areaM2 ?? prev.areaM2;

  if (prev.marginMode === "finalPrice" && prev.finalPrice > 0) {
    if (vatIncluded !== prev.vatIncluded) {
      return { marginMode: "finalPrice", totalCost, ...calcFromSupplyPrice(totalCost, prev.supplyPrice, vatIncluded) };
    }
    return {
      marginMode: "finalPrice", totalCost, finalPrice: prev.finalPrice,
      ...calcFromFinalPrice(totalCost, prev.finalPrice, vatIncluded),
    };
  }

  if (prev.marginMode === "pyeong" && prev.supplyPrice > 0) {
    // 면적이 그대로면 공급가를 1원도 건드리지 않는다. 바뀌었으면 화면에 보이던 평당가 × 새 평수.
    const pyeongPrice = pyeongPriceOf(prev);
    const supplyPrice = areaM2 === prev.areaM2 || pyeongPrice <= 0 || !(areaM2 > 0)
      ? prev.supplyPrice
      : Math.max(1, Math.round(pyeongPrice * sqmToPyeong(areaM2)));
    return { marginMode: "pyeong", totalCost, ...calcFromSupplyPrice(totalCost, supplyPrice, vatIncluded) };
  }

  // 마진 금액 — 공급가가 0 이하가 되면(손해 견적에서 원가를 크게 줄인 경우) 아래 마진율 기준으로 떨어진다.
  if (prev.marginMode === "amount" && totalCost + prev.marginAmount > 0) {
    return { marginMode: "amount", totalCost, ...calcFromSupplyPrice(totalCost, totalCost + prev.marginAmount, vatIncluded) };
  }

  const marginMode: MarginMode = prev.marginMode === "amount" || prev.marginMode === "finalPrice" || prev.marginMode === "pyeong"
    ? prev.marginMode : "percent";
  return { marginMode, marginRate: prev.marginRate, ...calcTotals([{ total: totalCost }], prev.marginRate, vatIncluded) };
}

/** 이 견적의 기준을 그대로 다시 거는 PATCH 본문 — '되돌리기'용. */
export function priceBasisBody(e: PriceBasis): Record<string, number> {
  switch (e.marginMode) {
    case "finalPrice": return { finalPrice: e.finalPrice, vat: e.vat };
    case "pyeong": return { supplyPrice: e.supplyPrice };
    case "amount": return { marginAmount: e.marginAmount };
    default: return { marginRate: e.marginRate };
  }
}

function krw(n: number) { return `${n.toLocaleString("ko-KR")}원`; }
function pct(rate: number) { return `${Math.round(rate * 1000) / 10}%`; }

/** 입력값 수정 저장 뒤 토스트 — 무엇이 그대로고 무엇이 바뀌었는지 한 줄씩. */
export function describeKeptPrice(
  before: PriceBasis & { totalCost: number },
  after: PriceBasis & { totalCost: number },
): { title: string; detail: string } {
  const kept =
    after.finalPrice === before.finalPrice ? `최종가 그대로 ${krw(after.finalPrice)}`
    : after.marginMode === "pyeong" ? `평당가 그대로 · 최종가 ${krw(after.finalPrice)}`
    : after.marginMode === "amount" ? `마진 금액 그대로 · 최종가 ${krw(after.finalPrice)}`
    : after.marginMode === "percent" ? `마진율 그대로 · 최종가 ${krw(after.finalPrice)}`
    : `최종가 ${krw(after.finalPrice)}`;
  const diff = after.totalCost - before.totalCost;
  const cost = diff === 0 ? "원가 그대로" : `원가 ${diff > 0 ? "+" : "−"}${krw(Math.abs(diff))}`;
  const margin = pct(before.marginRate) === pct(after.marginRate)
    ? `마진 ${pct(after.marginRate)}`
    : `마진 ${pct(before.marginRate)} → ${pct(after.marginRate)}`;
  return { title: kept, detail: after.marginAmount < 0 ? `${cost} · ${margin} (손해)` : `${cost} · ${margin}` };
}
