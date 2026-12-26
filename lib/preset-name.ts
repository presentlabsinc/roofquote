/** 단가표(프리셋) 이름 규칙 — 서버와 화면이 같이 쓴다 (순수). */
export const MAX_PRESETS = 50;
export const MAX_PRESET_NAME = 30;

/**
 * 이 이름으로 **새** 단가표를 만들 수 없으면 이유, 있으면 null.
 * '다른 이름으로'는 라이브 단가를 저장하기 전에 확인한다 — 이전엔 이름만 거절되고 단가는 이미 바뀌어 있었다 (2026-12-25).
 */
export function newPresetNameProblem(name: string, existing: readonly { name: string }[]): string | null {
  return presetNameProblem(name, existing)
    ?? (existing.length >= MAX_PRESETS ? `단가표는 ${MAX_PRESETS}개까지 저장할 수 있습니다 — 안 쓰는 단가표를 지워 주세요` : null);
}

/** 이름 자체의 문제 — `others` 는 자기 자신을 뺀 나머지 단가표 (이름 바꾸기에도 쓴다). */
export function presetNameProblem(name: string, others: readonly { name: string }[]): string | null {
  if (!name) return "이름을 입력해 주세요";
  if (name.length > MAX_PRESET_NAME) return `이름은 ${MAX_PRESET_NAME}자까지 쓸 수 있습니다 (지금 ${name.length}자)`;
  if (others.some((p) => p.name === name)) return `'${name}' 단가표가 이미 있습니다 — 다른 이름을 써 주세요`;
  return null;
}
