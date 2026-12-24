import { beforeEach, describe, expect, it, vi } from "vitest";

const dismiss = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { dismiss } }));

import { PRICE_TOAST, settlePriceToasts, trackPriceChange } from "../price-toast";

beforeEach(() => { dismiss.mockReset(); trackPriceChange(Promise.resolve()); });

describe("가격 안내 토스트 정리", () => {
  it("단계마다 id 가 다르다 (sonner 가 누른 토스트를 치우며 같은 id 를 같이 치운다)", () => {
    const ids = Object.values(PRICE_TOAST);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("토스트 단추로 바꾸던 가격이 끝난 뒤에 넘어가고, 늦게 뜬 안내까지 닫는다", async () => {
    const log: string[] = [];
    dismiss.mockImplementation((id: string) => { log.push(`dismiss ${id}`); });
    let finish = () => {};
    trackPriceChange(new Promise<void>((resolve) => { finish = () => { log.push("late toast"); resolve(); }; }));

    const settled = settlePriceToasts().then(() => log.push("next change"));
    await Promise.resolve();
    expect(log).not.toContain("next change"); // 겹쳐서 저장하지 않는다
    finish();
    await settled;

    const after = log.slice(log.indexOf("late toast") + 1);
    expect(after).toEqual([...Object.values(PRICE_TOAST).map((id) => `dismiss ${id}`), "next change"]);
  });
});
