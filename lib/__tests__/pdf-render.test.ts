/**
 * 고객 PDF 가 저장소에 포함한 Pretendard 폰트(assets/fonts)로 렌더되는지 (2026-09-30).
 * 외부 네트워크를 막은 채 렌더해서, 폰트를 CDN 에서 받던 예전 구조로 돌아가면 이 테스트가 깨진다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cloneElement, createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { EstimatePDFDoc } from "../../components/EstimatePDF";

type Props = ComponentProps<typeof EstimatePDFDoc>;

const now = new Date("2026-09-30T09:00:00+09:00");
const line = (i: number, name: string, category: string, quantity: number, unit: string, unitPrice: number) => ({
  id: `l${i}`, estimateId: "e1", name, category, quantity, unit, unitPrice,
  total: Math.round(quantity * unitPrice), sortOrder: i, isUserEdited: false, createdAt: now, updatedAt: now,
});
const lineItems = [
  line(0, "징크250 강판 (0.45T)", "material", 120, "㎡", 32000),
  line(1, "용마루 절곡", "material", 12, "m", 3600),
  line(2, "기공 인건비", "labor", 6, "품", 250000),
  line(3, "식대·간식", "meals", 6, "인일", 20000),
  line(4, "폐기물 처리", "waste", 1, "차", 1000000),
];
const totalCost = lineItems.reduce((s, l) => s + l.total, 0);
const supply = Math.round(totalCost / (1 - 0.3));
const vat = Math.round(supply * 0.1);
const scopeFlags = { overlay: true, ridge: true, eave: true, gutter: true, waste: true };
const estimate = {
  id: "e1", siteId: "s1", lineItems,
  site: { id: "s1", userId: "u1", customerName: "홍길동", customerPhone: null, siteAddress: "서울시 강남구 테헤란로 1", photos: [], generalMemo: null, createdAt: now, updatedAt: now },
  estimateNumber: "2026-001", constructionType: "roof", areaM2: 120, buildingAreaM2: null,
  materialType: "zinc250", materialThickness: "0.45", materialTexture: "스톤", materialColor: "차콜",
  scopeFlags, gutterMode: "front,back", gutterLengthM: 18, workDays: 3, workerCount: 2,
  totalCost, marginRate: 0.3, marginAmount: supply - totalCost, marginMode: "percent", supplyPrice: supply,
  vatIncluded: true, vatAmount: vat, finalPrice: supply + vat,
  paymentTerms: "계약금 30% · 계약 시 / 잔금 70% · 완공 시", validityDays: 30, constructionMonth: "2026-10",
  companyNameSnapshot: "테스트지붕", companyPhoneSnapshot: "010-0000-0000", companyAddressSnapshot: "서울시 어딘가",
  businessRegistrationNumberSnapshot: "000-00-00000", sealImageUrlSnapshot: null, bankAccountSnapshot: "국민 000-000",
  noticeTextSnapshot: "본 견적은 현장 여건에 따라 달라질 수 있습니다.\n하자보수 1년",
  customerNameSnapshot: "홍길동", siteAddressSnapshot: "서울시 강남구 테헤란로 1", issuedAt: now,
  createdAt: now, updatedAt: now, pdfSentAt: null, pdfUrl: null,
} as unknown as Props["estimate"];

describe("고객 PDF — 저장소 폰트로 오프라인 렌더", () => {
  const httpCalls: string[] = [];
  beforeAll(() => {
    const realFetch = globalThis.fetch;
    // data: URL(레이아웃 엔진 wasm)은 통과, http(s) 는 전부 차단 — 폰트를 원격에서 받으려 하면 실패한다.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (/^https?:/i.test(url)) {
        httpCalls.push(url);
        throw new Error(`network blocked in test: ${url}`);
      }
      return realFetch(input, init);
    });
  });
  afterAll(() => vi.unstubAllGlobals());

  for (const detailLevel of ["simple", "detailed"] as const) {
    it(`${detailLevel} — Pretendard 가 박힌 PDF 가 나오고 원격 요청이 없다`, async () => {
      const el = createElement(EstimatePDFDoc, {
        estimate, scopeFlags, detailLevel,
        marginRatios: { material: 0.5, labor: 0.25, profit: 0.25 }, sealImage: null,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- renderToBuffer 는 DocumentProps 로 타입돼 있지만 Document 를 품은 요소면 된다
      const buf = await renderToBuffer(el as any);
      const text = buf.toString("latin1");
      expect(text.startsWith("%PDF-")).toBe(true);
      expect(text).toMatch(/Pretendard/);
      expect(buf.length).toBeGreaterThan(20_000);
      expect(httpCalls).toEqual([]);
    }, 60_000);
  }
});

/**
 * 쪽 경계에 걸린 칸이 갈라지지 않는지 (2026-12-30) — 계약금·잔금 칸이 반으로 잘리고, '최종 견적 금액' 글자와
 * 금액이 다른 쪽에 찍혔다. 나란히 놓인 칸(row)의 수가 그린 뒤에도 그대로면 어느 칸도 두 쪽에 걸치지 않은 것이다.
 */
type LayoutNode = { type: string; style?: { flexDirection?: string }; lines?: { string: string }[]; children?: LayoutNode[] };
type HostProps = { style?: unknown; children?: ReactNode };

const elementChildren = (el: ReactElement<HostProps>): ReactElement<HostProps>[] =>
  [el.props.children].flat(9).filter((c): c is ReactElement<HostProps> => isValidElement(c));
const isRowStyle = (style: unknown) =>
  (Object.assign({}, ...[style].flat(9).filter(Boolean)) as { flexDirection?: string }).flexDirection === "row";
const countRows = (el: ReactElement<HostProps>): number =>
  (el.type === "VIEW" && isRowStyle(el.props.style) ? 1 : 0) + elementChildren(el).reduce((n, c) => n + countRows(c), 0);
const drawnRows = (n: LayoutNode): number =>
  (n.type === "VIEW" && n.style?.flexDirection === "row" ? 1 : 0) + (n.children ?? []).reduce((s, c) => s + drawnRows(c), 0);
const textOf = (n: LayoutNode): string => [...(n.lines ?? []).map((l) => l.string), ...(n.children ?? []).map(textOf)].join(" ");

async function pagesOf(over: object) {
  let pages: LayoutNode[] = [];
  const doc = EstimatePDFDoc({
    estimate: { ...estimate, ...over } as Props["estimate"], scopeFlags, detailLevel: "detailed",
    marginRatios: { material: 0.5, labor: 0.25, profit: 0.25 }, sealImage: null,
  }) as ReactElement<HostProps & { onRender?: (p: unknown) => void }>;
  const onRender = (p: unknown) => { pages = (p as { _INTERNAL__LAYOUT__DATA_: { children: LayoutNode[] } })._INTERNAL__LAYOUT__DATA_.children; };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 위와 같음
  await renderToBuffer(cloneElement(doc, { onRender }) as any);
  return { pages, rows: countRows(doc) };
}

describe("고객 PDF — 두 쪽으로 넘어가도 칸이 갈라지지 않는다", () => {
  const materials = (count: number, name: string) => [
    ...Array.from({ length: count }, (_, i) => line(i, `${name} ${i + 1}`, "material", 10, "개", 30000)),
    line(90, "기공 인건비", "labor", 6, "품", 250000),
  ];
  const LONG = "옥상 난간 안쪽 벽면 보강용 아연도금 각관과 코너 마감 자재 일체 (현장 맞춤 제작 포함)";

  for (const [label, name, from, to] of [["짧은 이름", "자재", 14, 30], ["여러 줄 이름", LONG, 9, 24]] as const) {
    it(`${label} — 자재 ${from}~${to}줄`, async () => {
      let spilled = 0;
      for (let count = from; count <= to; count++) {
        const { pages, rows } = await pagesOf({ lineItems: materials(count, name) });
        if (pages.length > 1) spilled++;
        expect(rows).toBeGreaterThan(count);
        expect({ count, rows: pages.reduce((n, p) => n + drawnRows(p), 0) }).toEqual({ count, rows });
        // 입금계좌는 계약금·잔금 칸과 같은 쪽에
        const pageWith = (t: string) => pages.map((p, i) => (textOf(p).includes(t) ? i : -1)).filter((i) => i >= 0);
        expect(pageWith("계약금")).toHaveLength(1);
        expect(pageWith("입금계좌")).toEqual(pageWith("계약금"));
      }
      expect(spilled).toBeGreaterThan(5); // 쪽을 넘기는 경우를 실제로 지나갔는지
    }, 60_000);
  }

  it("결제 조건을 한도(500자)까지 적어도 끝까지 나온다", async () => {
    const paymentTerms = `${"현장 협의 후 지급 ".repeat(45)}끝맺음`;
    expect(paymentTerms.length).toBeGreaterThan(490);
    expect(paymentTerms.length).toBeLessThanOrEqual(500);
    for (const count of [14, 16, 18]) {
      const { pages } = await pagesOf({ lineItems: materials(count, "자재"), paymentTerms });
      expect(pages.map(textOf).join(" ")).toContain("끝맺음");
    }
  }, 60_000);
});
