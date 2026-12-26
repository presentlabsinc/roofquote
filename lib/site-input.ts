/**
 * 현장 입력(고객명·연락처·주소·메모) 길이 확인 — 서버 라우트와 화면이 같이 쓴다 (순수).
 * 넘치면 조용히 잘라 저장하지 않고 몇 자인지 알려 준다 (2026-12-25 — 2,000자 넘는 메모의 뒷부분이 "등록되었습니다"
 * 와 함께 사라졌고, 잘린 자리에 이모지가 걸리면 저장이 500 으로 실패했다). 입력칸에 maxLength 도 걸지 말 것 —
 * 붙여 넣은 글이 브라우저에서 말없이 잘린다.
 */
export const SITE_TEXT_LIMITS = {
  customerName: { label: "고객명", max: 100 },
  customerPhone: { label: "연락처", max: 100 },
  siteAddress: { label: "주소", max: 300 },
  generalMemo: { label: "현장 메모", max: 2000 },
} as const;
export const PHOTO_MEMO_MAX = 500;

function tooLong(label: string, length: number, max: number): string {
  return `${label}: ${max.toLocaleString("ko-KR")}자까지 저장할 수 있습니다 (지금 ${length.toLocaleString("ko-KR")}자)`;
}

/** 너무 긴 칸이 있으면 안내 문구, 없으면 null. 글자 수는 저장되는 값(앞뒤 빈칸을 뺀) 기준. */
export function siteTextProblem(body: Record<string, unknown>): string | null {
  for (const [key, { label, max }] of Object.entries(SITE_TEXT_LIMITS)) {
    const v = body[key];
    if (typeof v !== "string") continue;
    const length = v.trim().length;
    if (length > max) return tooLong(label, length, max);
  }
  for (const list of [body.photos, body.addPhotos]) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      const memo = (p as { memo?: unknown } | null)?.memo;
      if (typeof memo === "string" && memo.trim().length > PHOTO_MEMO_MAX) return tooLong("사진 메모", memo.trim().length, PHOTO_MEMO_MAX);
    }
  }
  return null;
}

/** 저장할 글자 — 앞뒤 빈칸을 빼고, DB 가 받지 못하는 글자(반쪽 이모지·NUL)를 고친다. 빈 값은 null. */
export function siteText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  return v.toWellFormed().replaceAll("\u0000", "").trim() || null;
}
