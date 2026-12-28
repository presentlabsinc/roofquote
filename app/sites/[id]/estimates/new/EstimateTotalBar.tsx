"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formTotalChange, formTotalLabel, type FormPrice, type FormTotal } from "@/lib/form-total";

/** 이만큼 입력이 멈춰야 '전 금액'으로 친다 — '4' 를 거쳐 '45' 를 칠 때 4평과 비교하지 않게. */
const SETTLE_MS = 600;
const SHOW_CHANGE_MS = 5000;

/** 새 견적: 방금 바꾼 것 때문에 달라진 금액을 잠깐 보여 준다. */
function useRecentChange(now: FormPrice | null) {
  const settled = useRef<FormPrice | null>(null);
  const [change, setChange] = useState<{ before: FormPrice; finalPrice: number } | null>(null);
  const latest = useRef(now);
  useEffect(() => { latest.current = now; });

  const finalPrice = now?.finalPrice ?? null;
  useEffect(() => {
    if (finalPrice === null) return;
    const timer = setTimeout(() => {
      const before = settled.current;
      settled.current = latest.current;
      if (before && before.finalPrice !== finalPrice) setChange({ before, finalPrice });
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [finalPrice]);

  useEffect(() => {
    if (!change) return;
    const timer = setTimeout(() => setChange(null), SHOW_CHANGE_MS);
    return () => clearTimeout(timer);
  }, [change]);

  return change && change.finalPrice === finalPrice ? change.before : null;
}

const NEEDS = {
  type: "공사 유형을 골라 주세요",
  area: "면적을 넣으면 나와요",
  fix: "입력값을 확인해 주세요",
} as const;

/**
 * 견적 입력 화면의 아래 막대 — 예상 금액 + 만들기 단추 한 줄 (2026-12-28 사용자 결정).
 * 수정 모드는 저장돼 있는 견적과 계속 비교하고, 새 견적은 방금 바꾼 것만 잠깐 보여 준다.
 */
export function EstimateTotalBar({ total, saved, onClick, disabled, label }: {
  total: FormTotal;
  /** 수정 중인 견적. */
  saved?: FormPrice;
  onClick: () => void;
  disabled?: boolean;
  label: string;
}) {
  const recent = useRecentChange(total.ok ? total : null);
  const before = saved ?? recent;
  const change = total.ok && before ? formTotalChange(before, total) : null;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-30 safe-x bg-card border-t border-border shadow-[0_-4px_16px_rgba(0,0,0,0.06)] py-3">
      <div className="max-w-lg mx-auto px-4 safe-bottom">
        <div className="flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <p className={`text-2xs ${change ? (change.worse ? "text-danger-strong" : "text-primary-strong") : "text-muted-foreground"}`}>
              {change ? change.text : total.ok ? formTotalLabel(total) : "예상 금액"}
            </p>
            {total.ok ? (
              <p className="text-xl font-bold leading-tight tabular-nums">
                {total.finalPrice.toLocaleString("ko-KR")}<span className="text-sm font-semibold"> 원</span>
              </p>
            ) : (
              <p className="text-sm font-semibold leading-tight text-muted-foreground">{NEEDS[total.needs]}</p>
            )}
          </div>
          <Button onClick={onClick} disabled={disabled} className="shrink-0">{label}</Button>
        </div>
      </div>
    </div>
  );
}
