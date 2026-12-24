"use client";
/**
 * 고객 보기 — 폰을 고객에게 보여 줄 때 원가·마진·메모를 앱 전체에서 숨기는 모드 (2026-12-24).
 *
 * 이전엔 견적 상세 화면 안의 상태라서, 미리보기에 다녀오기만 해도 저절로 꺼져 원가가 다시 보였다.
 * 이제 이 폰의 쿠키(CLIENT_VIEW_COOKIE)에 있다:
 *   - 클라이언트는 언제나 쿠키를 직접 읽는다 → 라우터 캐시·뒤로가기로 옛 화면이 나와도 숨김은 유지되고,
 *     켜고 끄는 데 서버 왕복이 없다 (현장에서 연결이 끊겨도 바로 숨는다).
 *   - 서버는 첫 HTML 을 그릴 때만 쿠키를 읽는다 (lib/client-view-server.ts) → 새로고침해도 원가가 번쩍 보이지 않는다.
 * 권한 장치가 아니라 화면 가리개다 — 데이터는 로그인한 본인 것이고, 끄는 단추도 화면에 있다.
 */
import { useSyncExternalStore } from "react";
import { CLIENT_VIEW_COOKIE, CLIENT_VIEW_MAX_AGE_S } from "./client-view-cookie";

const listeners = new Set<() => void>();

function readCookie(): boolean {
  return document.cookie.split("; ").includes(`${CLIENT_VIEW_COOKIE}=1`);
}

/** 지금 고객 보기 중인가 — 화면 밖(늦게 끝난 요청의 토스트 등)에서 물을 때. 화면은 useClientView. */
export function isClientViewOn(): boolean {
  return readCookie();
}

export function setClientView(on: boolean): void {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${CLIENT_VIEW_COOKIE}=${on ? "1" : ""}; path=/; max-age=${on ? CLIENT_VIEW_MAX_AGE_S : 0}; samesite=lax${secure}`;
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  // 다른 탭에서 바꿨거나 앱으로 돌아왔을 때도 맞춘다.
  window.addEventListener("focus", onChange);
  window.addEventListener("pageshow", onChange);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("focus", onChange);
    window.removeEventListener("pageshow", onChange);
    document.removeEventListener("visibilitychange", onChange);
  };
}

/** `serverValue` = 서버가 이 화면을 그릴 때 읽은 쿠키 값 (첫 HTML 과 하이드레이션이 같은 값을 쓰게). */
export function useClientView(serverValue: boolean): boolean {
  return useSyncExternalStore(subscribe, readCookie, () => serverValue);
}
