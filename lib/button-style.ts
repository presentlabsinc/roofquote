import { cn } from "@/lib/utils";

/**
 * 단추 모양은 네 가지뿐이다 (2026-12-28 사용자 결정 — 예전엔 크기·모서리·색 조합이 66가지였다).
 *
 *   main    가장 중요한 단추. 화면마다 하나. 진한 파랑, 높이 56
 *   sub     그다음 단추. 연한 파랑, 높이 48
 *   pick()  고르는 단추. 고른 것은 파랑, 나머지는 회색, 높이 48
 *   danger  지우기. 빨간 글자만, 높이 48
 *
 * 모서리는 모두 같다. 적는 칸(Input)은 흰 바탕에 진한 테두리라 단추와 구분된다.
 * 화면에서는 `extra` 로 폭·여백 같은 배치만 더하고, 색·모서리·글자 크기를 새로 정하지 말 것.
 */
const BASE =
  "pressable inline-flex items-center justify-center gap-1.5 rounded-xl text-center leading-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0";

const KIND = {
  main: "min-h-14 px-4 bg-primary text-primary-foreground text-lg font-bold",
  sub: "min-h-12 px-4 bg-primary-soft text-primary-strong text-sm font-bold",
  danger: "min-h-12 px-4 text-danger-strong text-sm font-bold",
} as const;

export type ButtonKind = keyof typeof KIND;

export function btn(kind: ButtonKind, extra?: string) {
  return cn(BASE, KIND[kind], extra);
}

export function pick(active: boolean, extra?: string) {
  return cn(
    BASE,
    "min-h-12 px-2 text-sm",
    active ? "bg-primary text-primary-foreground font-bold" : "bg-pick text-pick-foreground font-semibold",
    extra,
  );
}

/** 글자 없이 그림만 있는 단추 (닫기·연필·더 보기 등) — 네 가지 모양에 들지 않는다. 누르는 자리는 44px. */
export const ICON_BUTTON =
  "pressable size-11 shrink-0 grid place-items-center rounded-xl text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
