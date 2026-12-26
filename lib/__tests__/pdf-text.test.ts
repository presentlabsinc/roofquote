/** 고객 PDF 의 한자·이모지와 결제 조건 카드 (2026-12-25) — 저장소의 진짜 글꼴로 확인한다. */
import type { EstimateLineItem } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { mergePeFoamIntoMaterial, parsePaymentStages } from "../../components/EstimatePDF";
import { PDF_FONT, PDF_FONT_WITH_HANJA, preparePdfText } from "../pdf-text";

const prepare = async (customerNameSnapshot: string, line = "강판") =>
  preparePdfText({ customerNameSnapshot, areaM2: 100, bankAccountSnapshot: null, lineItems: [{ name: line, total: 1 }], site: { siteAddress: "수원" } });

describe("preparePdfText", () => {
  it("한글·영문·숫자뿐이면 글자도 글꼴도 그대로", async () => {
    const r = await prepare("홍길동 (주)ABC㈜ 010-1234 · ★ ①");
    expect(r.estimate).toEqual({ customerNameSnapshot: "홍길동 (주)ABC㈜ 010-1234 · ★ ①", areaM2: 100, bankAccountSnapshot: null, lineItems: [{ name: "강판", total: 1 }], site: { siteAddress: "수원" } });
    expect(r.fontFamily).toBe(PDF_FONT);
  });

  it("한자와 ☎ 는 보조 글꼴로 남긴다 (항목 이름에만 있어도)", async () => {
    const r = await prepare("金哲洙 大韓建設 ☎ 李貳");
    expect(r.estimate.customerNameSnapshot).toBe("金哲洙 大韓建設 ☎ 李貳");
    expect(r.fontFamily).toEqual(PDF_FONT_WITH_HANJA);
    expect((await prepare("홍길동", "屋上 방수")).fontFamily).toEqual(PDF_FONT_WITH_HANJA);
  });

  it.each([
    ["이모지는 빼고 빈칸을 정리", "김사장 😀👍🏽 님", "김사장 님"],
    ["이모지로 시작", "🏠 우리집", "우리집"],
    ["묶음 이모지·국기 자리는 한 칸 — 앞뒤 숫자가 붙지 않게", "가👨‍👩‍👧나🇰🇷다 3🔥5일", "가 나 다 3 5일"],
    ["보이지 않는 글자는 흔적 없이", "홍\u200b길\ufeff동", "홍길동"],
    ["한글 자판의 물결표(∼)와 규격 기호", "공사 3∼5일 ⌀75 1⅔인치 600✕900", "공사 3~5일 Ø75 1 2/3인치 600×900"],
    ["그릴 수 없는 이모지뿐이면 빈 값", "😀👍", ""],
    ["천지인 자판의 가운뎃점", "철거\u119e폐기물 1년\u11a2 비 오면 연기", "철거·폐기물 1년·· 비 오면 연기"],
    ["O/X 표시는 짝이 맞게", "폐기물 ⭕️ 도색 ❌ 비계❎", "폐기물 ○ 도색 × 비계×"],
    ["풀어 쓸 수 있는 글자", "선금 ⅕ 철거➕시공 𝟏층", "선금 1/5 철거+시공 1층"],
    ["글꼴에 있어도 react-pdf 가 못 그리는 글자", "🅰️동 옥상 🅱️동 🅿️", "A동 옥상 B동 P"],
    ["글꼴에 없는 한자는 빈칸 상자로 (짧아진 이름이 멀쩡해 보이지 않게)", "李承顗 刘洋", "李承□ □洋"],
    ["비슷한 기호로", "✔️ 하자보수 ∙ 1년 📞", "✓ 하자보수 · 1년 ☎"],
    ["풀린 자모는 합친다", "홍길동".normalize("NFD"), "홍길동"],
    ["줄바꿈은 남긴다", "하자보수 1년 😀\n잔금 완공 시", "하자보수 1년\n잔금 완공 시"],
    ["보통 여러 칸은 그대로", "국민  000-000", "국민  000-000"],
  ])("%s", async (_n, input, expected) => {
    expect((await prepare(input)).estimate.customerNameSnapshot).toBe(expected);
  });
});

describe("PE폼은 강판 줄에만 합친다", () => {
  const row = (name: string, quantity: number, total: number) =>
    ({ id: name, name, quantity, total, unit: "㎡", category: "material", unitPrice: total / quantity }) as unknown as EstimateLineItem;
  const pe = row("PE폼 부착", 107, 107_000), finish = row("마감재", 100, 100_000);
  it("강판이 있으면 한 줄로, 강판을 지웠으면 PE폼이 제 줄로 — 다른 자재의 단가는 그대로", () => {
    const amounts = (items: EstimateLineItem[]) => mergePeFoamIntoMaterial(items).map((l) => [l.name, l.total, l.unitPrice]);
    expect(amounts([row("칼라강판 0.45t 지붕 시공", 107, 1_070_000), pe, finish])).toEqual([["칼라강판 0.45t 지붕 시공", 1_177_000, 11_000], ["마감재", 100_000, 1_000]]);
    expect(amounts([pe, finish])).toEqual([["PE폼 부착", 107_000, 1_000], ["마감재", 100_000, 1_000]]);
    expect(amounts([finish, pe])).toEqual([["마감재", 100_000, 1_000], ["PE폼 부착", 107_000, 1_000]]);
  });
});

describe("결제 조건 카드", () => {
  it("합이 100% 면 카드, 마지막 단계가 1원 차이를 흡수", () => {
    expect(parsePaymentStages("계약금 30% / 중도금 40% / 잔금 30%", 9_999_999)?.map((s) => s.amount)).toEqual([3_000_000, 4_000_000, 2_999_999]);
  });
  it.each(["계약금 10% / 잔금 80%", "계약금 50% / 중도금 40% / 잔금 30%", "계약금 33.3% / 잔금 66.7%", "완공 후 전액"])("'%s' 는 카드로 만들지 않는다 (적은 그대로 표시)", (terms) => {
    expect(parsePaymentStages(terms, 10_000_000)).toBeNull();
  });
});
