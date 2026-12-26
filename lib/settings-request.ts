import "server-only";
import type { Prisma, PricingSettings } from "@prisma/client";
import { PRESET_CHANGED } from "./messages";
import { changedState, readState, staleList, type SettingsState } from "./price-list";
import { prisma } from "./prisma";
import { parseRequestId, SETTINGS_REQUEST_HEADER } from "./request-id";
import { lockSettings } from "./settings-lock";

/**
 * 설정·단가표를 바꾸는 요청 하나 (2026-12-26). 설정 행을 잠근 트랜잭션에서 `change` 를 하고 **지금 상태 전체**를 돌려준다.
 *
 * 처리한 요청의 번호를 설정 행(`recentRequests`)에 같은 트랜잭션으로 적는다 — 응답이 끊긴 화면이 `checkRequest` 로 됐는지 정확히 안다.
 * 이전엔 화면이 값을 비교해 짐작했다: 끝의 빈칸 하나로 "실패했습니다"라고 하고, 저장되지 않은 단가를 저장했다고 했다.
 * 새로 생기는 단가표는 요청 번호(`id`)가 그 단가표의 번호다 — 화면이 어느 것이 새로 생겼는지 안다.
 */
export async function changeSettings(
  req: Request, userId: string, change: (tx: Prisma.TransactionClient, current: PricingSettings, id: string | null) => Promise<void>,
): Promise<SettingsState> {
  const id = parseRequestId(req.headers.get(SETTINGS_REQUEST_HEADER));
  return prisma.$transaction(async (tx) => {
    const current = await lockSettings(tx, userId); // 겹친 요청은 줄을 세운다 — 앞 요청이 끝난 값 위에서
    if (id && current.recentRequests.includes(id)) return readState(tx, current); // 브라우저가 저절로 한 번 더 보낸 요청
    // 화면은 이 요청이 안 된 것으로 알고 있다 (아래 checkRequest) — 뒤늦게 도착해도 하지 않는다.
    if (id && current.recentRequests.includes(gaveUp(id))) throw staleList(PRESET_CHANGED);
    await change(tx, current, id);
    return changedState(tx, current, id ?? undefined);
  });
}

/**
 * 응답이 끊긴 요청이 됐는가. 안 됐으면 **앞으로도 하지 않게** 적어 둔다 — 서버에 늦게 닿은 저장이, 화면이 "실패했습니다"라고 하고
 * 사용자가 버린 단가를 단가표에 담았다. 행을 잠그므로 아직 저장하는 중이면 끝난 뒤에 답한다.
 */
export async function checkRequest(userId: string, id: string): Promise<{ done: boolean; state: SettingsState }> {
  return prisma.$transaction(async (tx) => {
    const current = await lockSettings(tx, userId);
    if (current.recentRequests.includes(id)) return { done: true, state: await readState(tx, current) };
    const known = current.recentRequests.includes(gaveUp(id));
    return { done: false, state: known ? await readState(tx, current) : await changedState(tx, current, gaveUp(id)) };
  });
}
const gaveUp = (id: string) => `-${id}`;
