"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatPhone } from "@/lib/company";

/**
 * 견적을 만들려는데 회사명이 없을 때 그 자리에서 묻는다 (2026-12-24 — 이전엔 마지막 버튼에서 거절만 하고
 * 설정 화면으로 보내서, 번개 견적은 입력한 값이 사라졌다). 저장하면 `onSaved` 가 하던 일을 이어서 한다.
 *
 * 화면 위쪽에 띄운다 — 폰 키보드가 올라와도 입력칸과 버튼이 가려지지 않게.
 */
export function CompanyInfoDialog({ open, onOpenChange, defaultName, defaultPhone, submitLabel, onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultName: string;
  defaultPhone: string;
  submitLabel: string;
  onSaved: () => void;
}) {
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(defaultPhone);
  const [saving, setSaving] = useState(false);
  // 저장 중에 뒤로가기로 화면을 떠났으면 견적을 이어서 만들지 않는다.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function save() {
    if (saving) return;
    if (!name.trim()) { toast.error("회사명을 입력해 주세요"); return; }
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // 이 두 칸만 저장 — 단가·프리셋은 건드리지 않는다. 연락처를 비우면 보내지 않는다 (있던 값 유지).
        body: JSON.stringify({ companyName: name.trim(), ...(phone.trim() ? { companyPhone: phone.trim() } : {}) }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        toast.error(typeof j?.error === "string" && res.status !== 401 ? j.error : "회사명을 저장하지 못했습니다");
        return;
      }
    } catch {
      toast.error("서버에 연결하지 못했습니다 — 연결을 확인하고 다시 시도해 주세요");
      return;
    } finally {
      setSaving(false);
    }
    if (!mounted.current) return;
    onOpenChange(false);
    onSaved();
  }

  return (
    // 저장 중엔 닫히지 않는다 — 닫은 뒤에 견적이 만들어지거나, 다시 눌러 두 번 만들어지지 않게.
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="top-[8%] translate-y-0 rounded-2xl p-5">
        <div className="pr-8">
          <DialogTitle className="text-base font-bold text-foreground">견적서에 찍을 회사 정보</DialogTitle>
          <DialogDescription className="mt-1 text-xs text-muted-foreground">
            한 번만 입력하면 다음 견적부터 자동으로 들어갑니다
          </DialogDescription>
        </div>
        <form
          className="space-y-3"
          onSubmit={(e) => { e.preventDefault(); void save(); }}
        >
          <div>
            <Label htmlFor="company-name" className="text-xs text-muted-foreground mb-1.5 block font-medium">회사명</Label>
            <Input
              id="company-name" autoFocus value={name} maxLength={100} autoComplete="organization"
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 한빛지붕"
              className="h-12 rounded-xl text-base md:text-base"
            />
          </div>
          <div>
            <Label htmlFor="company-phone" className="text-xs text-muted-foreground mb-1.5 block font-medium">
              대표 연락처 <span className="font-normal">(나중에 넣어도 됩니다)</span>
            </Label>
            <Input
              id="company-phone" type="tel" inputMode="tel" value={phone} autoComplete="tel"
              onChange={(e) => setPhone(formatPhone(e.target.value))}
              placeholder="010-1234-5678"
              className="h-12 rounded-xl text-base md:text-base tabular-nums"
            />
          </div>
          <Button type="submit" disabled={saving} className="w-full h-12 rounded-xl text-base font-semibold pressable">
            {saving ? "저장 중..." : submitLabel}
          </Button>
          <p className="text-[11px] text-muted-foreground text-center">주소·사업자번호·직인·계좌는 설정에서 넣을 수 있습니다</p>
        </form>
      </DialogContent>
    </Dialog>
  );
}
