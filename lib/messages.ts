/** 서버와 화면이 같이 쓰는 오류 문구 (순수) — 사용자에게 보이는 글은 모두 한국어. */
export const SESSION_EXPIRED = "로그인이 만료되었습니다 — 다시 로그인해 주세요";
export const NETWORK_ERROR = "서버에 연결하지 못했습니다 — 연결을 확인하고 다시 시도해 주세요";
export const SITE_NOT_FOUND = "현장을 찾을 수 없습니다 — 삭제됐을 수 있어요";
export const ESTIMATE_NOT_FOUND = "견적을 찾을 수 없습니다 — 삭제됐을 수 있어요";
export const LINE_NOT_FOUND = "항목을 찾을 수 없습니다 — 이미 지워졌을 수 있어요";
export const PRESET_NOT_FOUND = "단가표를 찾을 수 없습니다 — 삭제됐을 수 있어요";
/** 앱이 업데이트되기 전에 열어 둔 화면이 옛 방식으로 저장하려 할 때. */
export const SCREEN_OUTDATED = "열어 둔 지 오래된 화면이라 저장하지 않았습니다 — 새로고침한 뒤 다시 해 주세요";
/** 다른 화면에서 단가표를 바꾼 뒤, 예전 단가표가 떠 있는 설정 화면에서 저장할 때 (code: settings_stale). */
export const PRESET_CHANGED = "그사이 단가표가 바뀌어 저장하지 않았습니다 — 새로고침한 뒤 다시 고쳐 주세요";
/** 다른 화면에서 단가표를 바꾼 뒤, 예전 화면에서 다른 단가표를 쓰려 할 때 (code: settings_stale). */
export const PRESET_CHANGED_USE = "그사이 단가표가 바뀌어 그대로 두었습니다 — 새로고침한 뒤 다시 골라 주세요";
/** 다른 화면에서 쓰기 시작한 단가표를 지우려 할 때 (code: settings_stale). */
export const PRESET_IN_USE = "지금 쓰는 단가표라 지우지 않았습니다 — 다른 단가표를 쓴 뒤 지워 주세요";
/** 저장한 뒤 다른 화면에서 단가를 또 저장했는데, 앞 저장의 [저장 전으로]를 누를 때 (code: settings_stale). */
export const UNDO_OUTDATED = "그 뒤에 단가가 또 저장되어 되돌리지 않았습니다 — 새로고침하면 지금 단가가 보입니다";

/** 다른 화면에서 이미 되돌린 저장을 되돌리려 할 때 (code: settings_stale). */
export const UNDO_DONE = "되돌릴 저장이 없습니다. 이미 되돌렸을 수 있어요 — 새로고침하면 지금 단가가 보입니다";
export const TOO_MANY_PHOTOS = "사진은 현장당 100장까지 저장할 수 있습니다";

/** 화면은 % 로 받는다 — 0.99 같은 내부 값을 보여 주지 않는다. */
export const MARGIN_RATE_RANGE = "마진율은 -100% ~ 99% 사이로 입력해 주세요";
export const LOSS_RATE_RANGE = "로스율은 0% ~ 100% 사이로 입력해 주세요";

/** 한국어 문구면 그대로, 아니면(브라우저·라이브러리의 영문 오류, 빈 값) `fallback`. */
export function koreanOr(text: unknown, fallback: string): string {
  return typeof text === "string" && /[가-힣]/.test(text) ? text : fallback;
}
