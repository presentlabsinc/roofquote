import { useEffect, useRef } from "react";

/**
 * 화면이 아직 열려 있는지 — 저장을 기다리는 사이 다른 화면으로 간 사용자를 끌고 가지 않게, `router.push` 전에 확인한다.
 * (느린 저장이 끝나며 화면을 옮겨 새로 적던 현장 등록이 사라졌다 — 2026-12-25)
 */
export function useMountedRef() {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return mounted;
}
