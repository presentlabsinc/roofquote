const KST = 9 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

/** 저장 시각을 짧게 — 오늘이면 "오늘 14:20", 올해면 "12월 3일", 그 전이면 "2025년 12월 3일" (한국 시각, 순수). */
export function savedAtText(iso: string, now: number): string {
  // 한국은 서머타임이 없어 9시간을 더한 UTC 로 읽는다 — 서버와 폰의 날짜 표기 차이로 화면이 어긋나지 않게.
  const at = new Date(Date.parse(iso) + KST);
  const today = new Date(now + KST);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (at.toISOString().slice(0, 10) === today.toISOString().slice(0, 10)) return `오늘 ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`;
  const day = `${at.getUTCMonth() + 1}월 ${at.getUTCDate()}일`;
  return at.getUTCFullYear() === today.getUTCFullYear() ? day : `${at.getUTCFullYear()}년 ${day}`;
}

/** 마지막 저장을 되돌리는 단추는 하루 동안만 보여 준다 — 몇 주 전 저장을 실수로 되돌리지 않게. */
export function isRecentSave(iso: string, now: number): boolean {
  return now - Date.parse(iso) < DAY;
}
