import { toast } from "sonner";
import { koreanOr, NETWORK_ERROR, SESSION_EXPIRED } from "./messages";

/**
 * 화면 → 우리 API 요청과 실패 안내 (브라우저 전용). 새 요청은 fetch 를 직접 부르지 말고 이걸 쓸 것 —
 * 직접 부르면 로그인 만료 "Unauthorized", 끊긴 연결 "Failed to fetch" 같은 영문이 그대로 떴다 (2026-12-24).
 */

/** `message` 는 화면에 그대로 띄워도 되는 한국어. status 0 = 서버에 닿지 못함. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

const NETWORK_TOAST = "network-error";
/**
 * "연결하지 못했습니다"를 치운다 — 실패한 **그 일**을 다시 해서 됐을 때만. 아무 요청이나 성공했다고 치우면 사진 세 장 중 한 장이
 * 실패한 걸 다음 장의 성공이 지운다.
 */
export function clearNetworkToast(): void {
  toast.dismiss(NETWORK_TOAST);
}

/** 성공(2xx) 응답만 돌려준다. 실패는 ApiError — 서버가 준 한국어 이유, 없으면 `fallback`. */
export async function apiFetch(url: string, init: RequestInit, fallback: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(NETWORK_ERROR, 0);
  }
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as { error?: unknown; code?: unknown } | null;
  throw new ApiError(
    res.status === 401 ? SESSION_EXPIRED : koreanOr(body?.error, fallback),
    res.status,
    typeof body?.code === "string" ? body.code : undefined,
  );
}

/** JSON 본문 요청 옵션. */
export function jsonInit(method: "POST" | "PATCH", body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

/**
 * 실패 토스트. 로그인이 만료됐으면 [로그인] 단추를 붙인다 — 로그인하면 이 화면으로 돌아온다.
 * `keepInput`: 화면을 떠나면 입력이 사라지는 곳(초안 저장이 없는 폼) — 로그인을 새 창에서 열어 입력을 남긴다.
 * `retry`: 토스트 단추로 시작한 일(되돌리기) — 연결·로그인·서버 문제로 실패하면 그 단추를 다시 띄운다. 토스트가 사라지면
 * 다시 할 길이 없다. 다시 눌러도 같은 이유로 거절될 실패(4xx)에는 붙이지 않는다.
 */
export function toastError(e: unknown, fallback: string, { keepInput = false, description, retry }: {
  keepInput?: boolean; description?: string; retry?: { label: string; onClick: () => void };
} = {}): void {
  const status = e instanceof ApiError ? e.status : null;
  if (retry && (status === null || status === 0 || status === 401 || status >= 500)) {
    // id 를 붙이지 않는다 — sonner 가 누른 토스트를 치우며 같은 id 의 새 토스트까지 치운다 (lib/price-toast).
    toast.error(status === 401 ? "로그인이 만료되었습니다 — 새 창에서 로그인하고 돌아와 다시 눌러 주세요" : koreanOr(e instanceof Error ? e.message : null, fallback), {
      description,
      duration: 30_000,
      action: retry,
      // sonner 는 단추를 누른 토스트를 치운다 — 로그인하고 돌아와 누를 [되돌리기]를 새 토스트로 다시 띄운다.
      ...(status === 401
        ? { cancel: { label: "로그인", onClick: () => { openLogin(true); toastError(e, fallback, { description, retry }); } } }
        : {}),
    });
    return;
  }
  if (status === 401) {
    toast.error(keepInput ? "로그인이 만료되었습니다 — 새 창에서 로그인하고 돌아와 다시 눌러 주세요" : SESSION_EXPIRED, {
      id: "session-expired", // 사진 여러 장이 한꺼번에 실패해도 하나만
      duration: 10_000,
      description,
      action: { label: "로그인", onClick: () => openLogin(keepInput) },
    });
    return;
  }
  toast.error(koreanOr(e instanceof Error ? e.message : null, fallback), { description, ...(status === 0 ? { id: NETWORK_TOAST } : {}) });
}

function openLogin(keepInput: boolean) {
  if (keepInput) {
    // 아이폰 홈 화면 앱은 새 창과 로그인을 나눠 쓰지 않아서, 새 창에서 로그인해도 이 화면은 풀린 그대로다.
    const iosHomeApp = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (!iosHomeApp && window.open("/login", "_blank")) return; // 새 창이 막혔으면 아래로
    if (!window.confirm("로그인 화면으로 가면 지금 입력한 내용이 사라집니다. 갈까요?")) return;
  }
  const url = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
  // router.push 는 로그인 화면으로 튕긴 주소를 라우터 캐시에 남긴다 — 통째로 연다 (LoginForm 과 같은 까닭).
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(url);
}
