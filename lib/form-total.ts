/**
 * 견적 입력 화면의 아래 막대에 띄우는 예상 금액 (2026-12-28 사용자 결정 — 이전엔 저장해야 금액을 볼 수 있었다).
 *
 * 서버가 저장할 최종가와 같은 계산이다 — 새 견적은 createEstimate(설정의 기본 마진율), 수정은 replace(keepPrice).
 * 서버 쪽 규칙을 바꾸면 여기도 같이 바꿀 것 (form-total.test.ts 가 라우트가 저장한 값과 비교한다).
 * 순수 함수.
 */
import type { PricingSettings } from "@prisma/client";
import { calcTotals } from "./calculations";
import { assertMoneyFitsDb, computeEstimate, InputError, parseEstimateBody } from "./estimate-input";
import { keepPrice, KEPT_LABEL, type PriceBasis } from "./price-basis";

export interface FormPrice {
  finalPrice: number;
  marginRate: number;
  marginMode: string;
  vatIncluded: boolean;
}

export type FormTotal =
  | ({ ok: true; /** 추가 자재 '자재비 %' 의 기준 금액 — 저장될 라인과 같다. */ materialBase: number } & FormPrice)
  /** 아직 낼 수 없음 — type 유형을 안 고름, area 면적이 없음, fix 서버가 거절할 입력. */
  | { ok: false; needs: "type" | "area" | "fix"; materialBase: 0 };

export function formTotal(
  settings: PricingSettings,
  payload: { constructionType: string | null; areaM2: number },
  existing?: PriceBasis,
): FormTotal {
  const not = (needs: "type" | "area" | "fix"): FormTotal => ({ ok: false, needs, materialBase: 0 });
  if (!payload.constructionType) return not("type");
  if (!(payload.areaM2 > 0)) return not("area");
  try {
    const input = parseEstimateBody(payload);
    const { lineItemDrafts, materialBase } = computeEstimate(settings, input);
    const vatIncluded = input.vatIncluded ?? existing?.vatIncluded ?? settings.vatIncludedByDefault;
    const marginRate = settings.defaultMarginRate;
    const pricing = existing
      ? keepPrice(existing, lineItemDrafts.reduce((s, i) => s + i.total, 0), { areaM2: input.areaM2, vatIncluded })
      : { marginMode: "percent", marginRate, ...calcTotals(lineItemDrafts, marginRate, vatIncluded) };
    assertMoneyFitsDb(lineItemDrafts, pricing);
    return { ok: true, materialBase, finalPrice: pricing.finalPrice, marginRate: pricing.marginRate, marginMode: pricing.marginMode, vatIncluded };
  } catch (e) {
    if (e instanceof InputError) return not("fix");
    throw e;
  }
}

/** 금액 위의 작은 글 — 정한 가격이 있으면 무엇이 고정인지, 없으면 부가세 포함 여부. */
export function formTotalLabel(t: FormPrice): string {
  return t.marginMode === "percent"
    ? `예상 금액 · 부가세 ${t.vatIncluded ? "포함" : "별도"}`
    : `${KEPT_LABEL[t.marginMode] ?? KEPT_LABEL.percent} 고정`;
}

const percent = (rate: number) => `${Math.round(rate * 1000) / 10}%`;

/** 이보다 작은 차이는 알리지 않는다 — 옛 견적을 열기만 해도 "3원 줄었어요"가 떴다 (2026-12-28). 금액 자체는 그대로 보인다. */
const MIN_CHANGE = 100;

/** 전과 달라진 것 한 줄. 가격이 바뀌었으면 그 차이, 가격이 고정이라 마진만 바뀌었으면 마진. 같으면 null. */
export function formTotalChange(before: FormPrice, now: FormPrice): { text: string; worse: boolean } | null {
  const diff = now.finalPrice - before.finalPrice;
  if (Math.abs(diff) >= MIN_CHANGE) {
    return { text: `${diff > 0 ? "▲" : "▼"} ${Math.abs(diff).toLocaleString("ko-KR")}원 ${diff > 0 ? "늘었어요" : "줄었어요"}`, worse: false };
  }
  if (percent(before.marginRate) === percent(now.marginRate)) return null;
  return { text: `마진 ${percent(before.marginRate)} → ${percent(now.marginRate)}`, worse: now.marginRate < before.marginRate };
}
