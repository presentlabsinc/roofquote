import { existsSync } from "node:fs";
import path from "node:path";
import { Font } from "@react-pdf/renderer";

/**
 * 고객 PDF 글자 정리 (서버 전용, 2026-12-25). Pretendard 에는 한자와 ☎ 같은 기호가 없어서, 고객명·주소·회사명에 있으면
 * 깨진 글자가 옆 글자와 겹쳐 찍혔다.
 *   - 한자·기호 → 보조 글꼴 (assets/fonts/NotoSansKR-Hanja-*.otf — Pretendard 에 **없는** 글자만 담은 Noto Sans KR 일부)
 *   - 두 글꼴에 다 없는 글자 → 비슷한 기호로 바꾸고, 없으면 이모지는 빼고 글자(드문 한자·외국 글자)는 □ 로 (이름이 짧아진
 *     채 멀쩡해 보이지 않게)
 * 보조 글꼴은 그런 글자가 있는 견적서에만 붙인다 — 한글뿐인 견적서는 이전과 똑같이 그려진다.
 */
const HANJA_FAMILY = "NotoSansKRHanja";
export const PDF_FONT = "Pretendard";
export const PDF_FONT_WITH_HANJA = [PDF_FONT, HANJA_FAMILY];

const fontFile = (weight: "Regular" | "Bold") => path.join(process.cwd(), "assets", "fonts", `NotoSansKR-Hanja-${weight}.otf`);
if (existsSync(fontFile("Regular")) && existsSync(fontFile("Bold"))) {
  Font.register({
    family: HANJA_FAMILY,
    fonts: [{ src: fontFile("Regular"), fontWeight: "normal" }, { src: fontFile("Bold"), fontWeight: "bold" }],
  });
} else {
  console.error("[PDF] hanja font missing — hanja will be dropped");
}

/** 두 글꼴에 다 없지만 모양이 거의 같은 글자가 있는 것. */
const LOOKALIKE: Record<string, string> = {
  "∼": "~", "∿": "~", "∙": "·", "⋅": "·", "⌀": "Ø",
  "\u119e": "·", "\u11a2": "··", "\u1427": "·", "\ua78f": "·", // 천지인 자판의 ㆍ 한 번·두 번, 문서에서 붙여 넣은 가운뎃점
  "⭕": "○", "❎": "×", "➕": "+", "➖": "-", "➗": "÷", "➔": "→", "➜": "→", "🅰": "A", "🅱": "B", "🅾": "O", "🅿": "P",
  "✔": "✓", "✅": "✓", "☑": "✓", "❌": "×", "✖": "×", "✕": "×", "✘": "×", "⨯": "×", "☒": "×", "☐": "□",
  "⭐": "★", "❤": "♥", "❗": "!", "❓": "?", "✱": "*", "📞": "☎", "✆": "☎", "➡": "→", "⬅": "←",
};

/** 보이지 않는 글자(이모지 연결·모양 선택자, 폭 없는 빈칸, 방향 표시) — 글꼴에 있어도 뺀다. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufe00-\ufe0f\ufeff]/;

type HasGlyph = (codePoint: number) => boolean;

async function glyphsOf(family: string): Promise<HasGlyph> {
  try {
    const font = { fontFamily: family, fontWeight: 400, fontStyle: "normal" as const };
    await Font.load(font);
    const data = Font.getFont(font)?.data as { hasGlyphForCodePoint?: HasGlyph } | undefined;
    return (cp) => data?.hasGlyphForCodePoint?.(cp) ?? false;
  } catch (e) {
    console.error(`[PDF] font load failed (${family})`, e);
    return () => false;
  }
}

/** 한 문장 정리 — `usesHanja` 는 보조 글꼴이 필요한 글자가 남았는지. */
export function cleanPdfText(text: string, inMain: HasGlyph, inHanja: HasGlyph): { text: string; usesHanja: boolean } {
  let out = "";
  let usesHanja = false;
  let dropped = false;
  let gap = false; // 방금 뺀 글자의 자리 — 앞뒤 글자가 붙어 다른 뜻이 되지 않게 ("3🔥5일" 이 "35일" 로 찍히지 않게) 한 칸 띄운다
  const put = (s: string) => {
    if ((gap || s.length > 1) && /[\p{L}\p{N}]$/u.test(out) && /^[\p{L}\p{N}]/u.test(s)) out += " ";
    out += s;
    gap = false;
  };
  // react-pdf 는 BMP 밖 글자를 반으로 쪼개 그린다 — 글꼴에 있어도 못 쓴다.
  const fits = (s: string, has: HasGlyph) => [...s].every((c) => c.codePointAt(0)! <= 0xffff && has(c.codePointAt(0)!));
  // NFC — 자모가 풀린 한글(맥에서 복사한 이름 등)을 합치고, 호환용 한자를 보통 한자로.
  for (const raw of text.normalize("NFC")) {
    if (INVISIBLE.test(raw)) { dropped = true; continue; }
    if (/\s/.test(raw)) { put(raw === "\n" || fits(raw, inMain) ? raw : " "); continue; }
    // 그대로 → 뜻이 같은 보통 글자로 푼 것 (⅔ → 2/3, 𝟏 → 1)
    const tries = LOOKALIKE[raw] ? [LOOKALIKE[raw]] : [raw, raw.normalize("NFKC").replaceAll("⁄", "/")];
    const found = tries.find((s) => fits(s, inMain) || fits(s, inHanja));
    if (found) { put(found); usesHanja ||= !fits(found, inMain); }
    else if (/\p{L}/u.test(raw) && !/\p{Default_Ignorable_Code_Point}/u.test(raw)) put("□");
    else { dropped = true; gap = true; }
  }
  return { text: dropped ? out.replace(/ {2,}/g, " ").replace(/^ +| +$/gm, "") : out, usesHanja };
}

/** 견적서에 찍히는 모든 글자를 정리한 사본. DB 값은 그대로다. */
export async function preparePdfText<T extends { lineItems: object[]; site: object }>(estimate: T): Promise<{ estimate: T; fontFamily: string | string[] }> {
  const [inMain, inHanja] = await Promise.all([glyphsOf(PDF_FONT), glyphsOf(HANJA_FAMILY)]);
  let usesHanja = false;
  const clean = <O extends object>(o: O): O =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => {
      if (typeof v !== "string") return [k, v];
      const r = cleanPdfText(v, inMain, inHanja);
      usesHanja ||= r.usesHanja;
      return [k, r.text];
    })) as O;
  const cleaned = { ...clean(estimate), lineItems: estimate.lineItems.map(clean), site: clean(estimate.site) };
  return { estimate: cleaned, fontFamily: usesHanja ? PDF_FONT_WITH_HANJA : PDF_FONT };
}
