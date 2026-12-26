import { useSyncExternalStore } from "react";
import { toast, type ExternalToast } from "sonner";
import { ApiError, apiFetch, clearNetworkToast } from "@/lib/api-client";
import { isClientViewOn } from "@/lib/client-view";
import { NETWORK_ERROR } from "@/lib/messages";
import type { SettingsState } from "@/lib/price-list";
import { SETTINGS_REQUEST_HEADER } from "@/lib/request-id";

/**
 * 설정·단가표를 바꾸는 요청 (2026-12-26) — 설정 화면과 '내 단가표 만들기'가 같이 쓴다. 이 창에서 **한 번에 하나**: 느린 저장 중에
 * 화면을 나갔다 다시 열어도 앞 요청이 끝나기 전에는 보내지 않는다 (앞 단가표의 단가가 다음 단가표에 고친 값으로 남았다).
 *
 * 응답이 끊기면 짐작하지 않는다 — 요청 번호로 서버에 물어 됐는지 가린다 (/api/settings/check). 그것도 안 되면 `unknown` 으로 남고,
 * 가리기 전에는 다음 요청을 보내지 않는다. 화면을 나갔다 다시 열어도 남는다 (라우터 캐시가 저장 전 화면을 다시 보여 줄 수 있다).
 */
export type SettingsRequest = {
  /** 요청 번호. 이 요청으로 단가표가 생기면 그 단가표의 번호이기도 하다. */
  id: string;
  /**
   * 누른 화면(그 화면의 `useMountedRef`)과 무엇을 하는 요청인지 — 끊긴 뒤 **그 화면에서** 같은 것을 다시 눌렀는지 가린다.
   * 닫았다 다시 연 화면은 보낸 단가를 모른다: 이어서 하면 안 된 저장을 말없이 넘기거나, 방금 저장된 단가를 덮는다.
   */
  by: object;
  key: string;
  /** 안 됐을 때의 말 — "저장에 실패했습니다". */
  failed: string;
  /** 됐으면 (늦게 알았어도) 서버의 지금 상태로 마친다. */
  finish: (now: SettingsState) => void;
};
/** `busy` = 보내거나 가리는 중. `saving` = 그중 저장을 보내는 중 (이름 바꾸기를 기다리는 동안 [저장]이 "저장 중"이라고 하지 않게). */
let status: { busy: boolean; saving: boolean; unknown: SettingsRequest | null } = { busy: false, saving: false, unknown: null };
const IDLE = status;
const listeners = new Set<() => void>();
function set(next: Partial<typeof status>) {
  status = { ...status, ...next };
  listeners.forEach((changed) => changed());
}
function subscribe(changed: () => void) {
  listeners.add(changed);
  return () => { listeners.delete(changed); };
}
export const requestStatus = () => status;
export const useRequestStatus = () => useSyncExternalStore(subscribe, requestStatus, () => IDLE);
/** 누르는 단추의 글자 — 저장이 아닌 요청(이름 바꾸기 등)을 기다리는 동안은 그대로 두고 잠그기만 한다. */
export function useButtonLabel(idle: string): string {
  const { busy, saving, unknown } = useRequestStatus();
  return !busy ? idle : unknown ? "확인 중..." : saving ? "저장 중..." : idle;
}

/** 끝없이 기다리지 않는다 — 그동안 다른 것을 누를 수 없다. 끊어도 됐는지는 서버가 안다. */
const SEND_LIMIT_MS = 20_000;
const CHECK_LIMIT_MS = 10_000;
async function ask<T>(url: string, init: RequestInit, id: string, fallback: string, limit: number): Promise<T> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), limit);
  try {
    const headers = { ...(init.headers as Record<string, string> | undefined), [SETTINGS_REQUEST_HEADER]: id };
    return (await (await apiFetch(url, { ...init, headers, signal: stop.signal }, fallback)).json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** 하는 동안 다른 요청을 막는다. */
async function alone<T>(work: () => Promise<T>, saving = false): Promise<T> {
  if (status.busy) throw new Error("설정 요청이 겹쳤습니다");
  set({ busy: true, saving });
  try { return await work(); } finally { set({ busy: false, saving: false }); }
}

type Outcome = { done: boolean; now: SettingsState };

/** 됐는지 모르는 요청을 가린다 — 됐으면 마친다. 안 됐으면 서버가 앞으로도 하지 않는다. 못 물어보면 던진다 (모르는 채로 남는다). */
export async function settle(): Promise<Outcome> {
  const asked = status.unknown;
  if (!asked) throw new Error("가릴 요청이 없습니다");
  const { done, state: now } = await alone(() => ask<{ done: boolean; state: SettingsState }>("/api/settings/check", { method: "POST" }, asked.id, NETWORK_ERROR, CHECK_LIMIT_MS));
  set({ unknown: null });
  clearNetworkToast();
  if (done) asked.finish(now);
  return { done, now };
}

/**
 * 요청 하나를 보내고 마친다. 서버가 거절하면 그 ApiError 를 던진다. 응답이 끊기면 바로 가려서 그 결과를 돌려주고, 못 가리면
 * 가릴 때의 오류를 던진다 — `requestStatus().unknown` 이 남는다. 부르기 전에 앞 요청을 가려 둘 것.
 */
export async function send({ url, init, ...request }: SettingsRequest & { url: string; init: RequestInit }): Promise<Outcome> {
  if (status.busy || status.unknown) throw new Error("앞 요청이 아직 끝나지 않았습니다");
  toast.dismiss(STOPPED);
  let now: SettingsState;
  try {
    now = await alone(() => ask<SettingsState>(url, init, request.id, request.failed, SEND_LIMIT_MS), url === "/api/settings");
  } catch (e) {
    if (e instanceof ApiError && e.status !== 0 && e.status < 500) throw e;
    set({ unknown: request });
    return settle();
  }
  request.finish(now);
  return { done: true, now };
}

/** 다시 눌러 보내면 치운다 — 된 뒤에도 "아직 하지 않았습니다"가 남아 있지 않게. */
const STOPPED = "settings-stopped";
/**
 * 앞서 누른 것(`asked`)을 가려 보니 `done` 이었고, 방금 누른 것은 하지 않는다. `again` = 방금 누른 것이 바로 그것이다.
 * 다른 것을 눌렀으면 이어서 하지 않는다 — 앞의 것이 안 됐다는 말 없이 넘어가, 새 단가표에 담으려던 단가가 쓰던 단가표에 저장됐다.
 */
export function tellStopped(asked: SettingsRequest, done: boolean, again: boolean) {
  const stopped = "방금 누른 것은 아직 하지 않았습니다";
  if (!done) toast.error(again ? asked.failed : `앞서 누른 것 — ${asked.failed}`, { id: STOPPED, description: again ? undefined : stopped, duration: 10_000 });
  else if (!again) toast(stopped, { id: STOPPED, duration: 10_000 }); // 된 것은 `finish` 가 알렸다
}

/** 마지막 '이제 … 단가로' 토스트 — 쓰는 단가표가 또 바뀌거나, [쓰던 것으로]가 가리키는 단가표(`back`)가 지워지면 치운다. */
let switchToast: { toast: string | number; back: string | null } | null = null;
export const setSwitchToast = (next: NonNullable<typeof switchToast>) => { switchToast = next; };
export function dismissSwitchToast(only: (back: string | null) => boolean = () => true) {
  if (!switchToast || !only(switchToast.back)) return;
  toast.dismiss(switchToast.toast);
  switchToast = null;
}

/** 끝났다고 알린다. 느린 요청은 고객 보기를 켠 뒤에 끝날 수 있다 — 그때는 단가표 이름도 단추도 없이. */
export function tell(message: string, options?: ExternalToast): string | number {
  return isClientViewOn() ? toast.success("설정을 저장했습니다") : toast.success(message, options);
}

/**
 * 지금 떠 있는 설정 화면. 느린 저장이나 토스트의 [쓰던 것으로]는 그 화면을 나간 뒤에 끝날 수 있다 — 닫힌 화면 대신 이 화면이
 * 받는다. 새로고침으로 맞추면 다시 열고 적던 단가가 사라지고, 안 맞추면 옛 단가표로 알고 있다가 다음 저장이 거절된다.
 */
export type SettingsScreen = {
  /** 닫힌 화면의 요청이 됐다 — 무엇이 됐는지는 그쪽이 알린다. */
  take: (now: SettingsState) => void;
  /** 그새 다른 화면에서 바뀐 것까지 이 화면이 알린다. */
  catchUp: (now: SettingsState) => void;
  switchTo: (to: string | null) => Promise<void>;
  recheck: () => void;
};
let current: SettingsScreen | null = null;
export const openScreen = () => current;
/** 돌려주는 함수를 부르면 닫힌 것으로 친다. */
export function setOpenScreen(screen: SettingsScreen): () => void {
  current = screen;
  return () => { if (current === screen) current = null; };
}
