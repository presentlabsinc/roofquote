/**
 * 설정 화면이 **바꾼 칸만** 저장하기 위한 비교·합치기 (순수, 2026-12-25).
 *
 * 이전엔 [저장]이 화면의 모든 값을 보냈다. 먼저 열어 둔 화면(PC 탭, 뒤로 가기로 돌아온 화면)에서 계좌번호만
 * 고쳐 저장해도, 그새 다른 화면에서 바꾼 단가가 옛 값으로 조용히 되돌아갔다.
 *   base = 이 화면이 아는 서버 값 · mine = 지금 화면 · server = 저장 뒤 서버가 돌려준 값
 */
type Entries = Record<string, unknown>;

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** base 에서 바꾼 칸만. 지운 칸은 null (단가 맵에서 지움 = 앱 기본값으로). */
export function changedEntries(mine: Entries, base: Entries): Entries {
  const out: Entries = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (!same(mine[k], base[k])) out[k] = mine[k] ?? null;
  }
  return out;
}

/** 내가 base 에서 바꾼 칸은 그대로 두고, 나머지는 서버 값으로 맞춘다. */
export function rebaseEntries<T extends Entries>(mine: T, base: Entries, server: T): T {
  const out: Entries = { ...server };
  for (const k of Object.keys(changedEntries(mine, base))) {
    if (mine[k] === undefined) delete out[k];
    else out[k] = mine[k];
  }
  return out as T;
}

/** 품목별 맵(강판 유효폭·기성품 단가 등)이 든 설정 한 벌 — 맵은 통째로가 아니라 품목마다 비교하고 합친다. */
export function changedSettings(mine: Entries, base: Entries, maps: readonly string[]): { values: Entries; mapChanges: Record<string, Entries> } {
  const scalars = (e: Entries) => Object.fromEntries(Object.entries(e).filter(([k]) => !maps.includes(k)));
  const mapChanges: Record<string, Entries> = {};
  for (const k of maps) {
    const changed = changedEntries((mine[k] ?? {}) as Entries, (base[k] ?? {}) as Entries);
    if (Object.keys(changed).length > 0) mapChanges[k] = changed;
  }
  return { values: changedEntries(scalars(mine), scalars(base)), mapChanges };
}

/** `rebaseEntries` 를 설정 한 벌에 — 맵은 품목마다. */
export function rebaseSettings<T extends Entries>(mine: T, base: Entries, server: T, maps: readonly string[]): T {
  const out: Entries = rebaseEntries(mine, base, server);
  for (const k of maps) out[k] = rebaseEntries((mine[k] ?? {}) as Entries, (base[k] ?? {}) as Entries, (server[k] ?? {}) as Entries);
  return out as T;
}
