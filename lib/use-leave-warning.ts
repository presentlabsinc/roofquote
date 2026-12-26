import { useEffect, useRef } from "react";

/** 저장 안 한 입력이 있는 화면을 떠날 때 묻는다. */
export function confirmLeave(): boolean {
  return window.confirm("저장하지 않은 변경이 있습니다. 이 화면을 나가면 사라집니다. 나갈까요?");
}

/** 브라우저의 Navigation API · CloseWatcher 에서 쓰는 만큼만 — TypeScript 의 DOM 타입에 아직 없다. */
type NavigateEvent = Event & { navigationType: string; destination: { sameDocument: boolean } };
type NewApis = { navigation?: EventTarget; CloseWatcher?: new () => { onclose: (() => void) | null; destroy: () => void } };

/**
 * `dirty` 인 동안 새로고침·탭 닫기, 앱 안 링크(하단 탭), 폰의 뒤로(안드로이드 단추·밀기)를 막고 묻는다. 폰의 뒤로는 Navigation API 가
 * 있는 브라우저에서만 막힌다 — 머리말의 뒤로 단추는 어디서나 묻도록 AppHeader `beforeBack` 으로 (두 번 묻지 않게 돌려준 함수를 부른다).
 * 돌려주는 함수를 부르면 다음 이동은 묻지 않는다 — 의도한 새로고침 직전에 (setState 는 새로고침 전에 반영되지 않는다).
 */
export function useLeaveWarning(dirty: boolean): () => void {
  const leaving = useRef(false);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (leaving.current) return;
      e.preventDefault();
      e.returnValue = ""; // 구형 Safari·Chrome 은 이게 있어야 경고를 띄운다
    };
    // beforeunload 가 안 뜨는 클라이언트 라우팅이라 따로 막는다.
    const guardLinks = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      if (!confirmLeave()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    // 뒤로 가기도 클라이언트 라우팅이다. 다른 문서로 나가는 뒤로 가기는 beforeunload 가 묻는다.
    const guardBack = (event: Event) => {
      const e = event as NavigateEvent;
      if (leaving.current || e.navigationType !== "traverse" || !e.cancelable || !e.destination.sameDocument) return;
      if (!confirmLeave()) e.preventDefault();
    };
    const { navigation } = window as unknown as NewApis;
    navigation?.addEventListener("navigate", guardBack);
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLinks, true);
    return () => {
      navigation?.removeEventListener("navigate", guardBack);
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLinks, true);
    };
  }, [dirty]);
  return () => { leaving.current = true; };
}

/**
 * 안드로이드의 뒤로가 떠 있는 시트만 닫게 한다. 없으면 시트를 닫으려다 화면을 통째로 나간다. CloseWatcher 가 없는 브라우저(아이폰)는
 * 그대로 — 거기서는 위 `guardBack` 이 묻는다.
 */
export function useBackCloses(open: boolean, onClose: () => void): void {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const { CloseWatcher } = window as unknown as NewApis;
    if (!open || !CloseWatcher) return;
    // 하나가 뒤로 한 번만 받는다 — 저장 중이라 닫지 않은 창도 다음 뒤로를 받게 새로 만든다. 닫혔으면 아래에서 치운다.
    let watcher: { destroy: () => void };
    const watch = () => {
      const next = new CloseWatcher();
      next.onclose = () => { watch(); close.current(); };
      watcher = next;
    };
    watch();
    return () => watcher.destroy();
  }, [open]);
}
