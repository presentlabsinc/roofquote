import { toast } from "sonner";

/**
 * 견적 수정 저장 뒤의 가격 안내 토스트 — '정한 가격 그대로' → [기본 마진 N%로] → [되돌리기] (NewEstimateForm).
 *
 * 단계마다 id 가 다르다: sonner 는 단추를 누른 토스트를 약 0.25초에 걸쳐 치우면서 같은 id 의 토스트도 같이
 * 치운다. 같은 id 를 다시 쓰면 응답이 그보다 빨리 왔을 때 '되돌리기' 안내가 뜨지 않았다 (2026-12-24 검토).
 */
export const PRICE_TOAST = {
  kept: "price-kept",
  changed: "price-changed",
  restored: "price-restored",
} as const;

/** 토스트 단추로 시작한 가격 변경 중 마지막 것 (끝났으면 이미 이행된 약속). */
let pending: Promise<void> = Promise.resolve();

/** 토스트 단추로 가격 변경을 시작할 때 — `change` 는 스스로 오류를 처리해 거절되지 않아야 한다. */
export function trackPriceChange(change: Promise<void>): void {
  pending = change;
}

/**
 * 진행 중인 토스트의 가격 변경이 끝날 때까지 기다린 뒤 안내를 닫는다. 기다리지 않으면 ① 늦게 온 응답이 옛 가격이
 * 담긴 '되돌리기'를 새로 띄우고 ② 두 저장이 서버에서 겹쳐 부가세와 최종가가 어긋날 수 있다.
 */
export async function settlePriceToasts(): Promise<void> {
  dismissPriceToasts();
  await pending;
  dismissPriceToasts();
}

/**
 * 가격 안내를 모두 닫는다 — 손으로 값을 바꿀 때(늦게 누른 '되돌리기'가 방금 바꾼 가격 위에 옛 가격을 덮지 않게),
 * 견적서를 보내기 직전 화면(미리보기)에 들어갈 때(누르면 보낼 가격이 바뀐다).
 */
function dismissPriceToasts(): void {
  Object.values(PRICE_TOAST).forEach((id) => toast.dismiss(id));
}
