"use client";
/**
 * 설정 화면의 단가표 목록·저장 막대·고친 것 보기 (2026-12-26). 저장·바꾸기 자체는 SettingsForm 이 한다.
 *
 * 말은 한 가지로: 단가를 **고치다**, 단가표를 **쓰다**, 되돌리는 단추는 어디로 돌아가는지 적는다 ("단가 저장 전으로").
 */
import { createContext, useContext, useState } from "react";
import Link from "next/link";
import { ChevronRight, Copy, MoreHorizontal, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { savedAtText } from "@/lib/saved-at";
import type { SettingsState } from "@/lib/price-list";
import { isAppDefault as isDefault, type BoxChange } from "@/lib/setting-boxes";
import { useBackCloses } from "@/lib/use-leave-warning";

/** 고를 수 있는 단가표 — id null = 앱 기본값. */
export type ListChoice = { id: string | null; name: string; changes: BoxChange[]; savedAt?: string };

export const APP_DEFAULT_NAME = "앱 기본값";
export const UNNAMED_NAME = "이름 없는 내 단가";
/** 그 상태에서 쓰는 단가표의 이름. */
export const usingName = (state: SettingsState) =>
  state.lists.find((l) => l.id === state.activePresetId)?.name ?? (isDefault(state) ? APP_DEFAULT_NAME : UNNAMED_NAME);
export const changedElsewhere = (state: SettingsState) => `다른 화면에서 바꿔 지금은 '${usingName(state)}' 단가를 씁니다`;
export const listIn = (state: SettingsState, id: string | null) => state.lists.find((l) => l.id === id);
/** 요청이 됐는데 (늦게 알았다) 그새 다른 화면에서 그 단가표를 지웠거나 다른 것을 쓴다 — 아니면 undefined. */
export function sinceThen(state: SettingsState, id: string | null): string | undefined {
  if (id !== null && !listIn(state, id)) return `그 뒤 다른 화면에서 그 단가표를 지웠습니다 — 지금은 '${usingName(state)}' 단가를 씁니다`;
  return state.activePresetId === id ? undefined : changedElsewhere(state);
}

// ─── 칸 옆의 '저장된 값' ────────────────────────────────────────────────

/** 고친 칸 id → 저장된 값. */
export const SavedTexts = createContext<ReadonlyMap<string, string>>(new Map());

/** 고친 칸에만 저장된 값을 보여 준다 — 원래 값으로 돌려놓으면 사라진다. */
export function SavedMark({ boxes }: { boxes: string[] }) {
  const saved = useContext(SavedTexts);
  const texts = boxes.flatMap((id) => saved.get(id) ?? []);
  if (texts.length === 0) return null;
  return <span className="block text-[11px] font-medium text-amber-700 tabular-nums break-words">저장된 값 {texts.join(" · ")}</span>;
}

// ─── 단가표 목록 ─────────────────────────────────────────────────────────

export function PriceListCard({ using, usingSub, others, isAppDefault, unnamed, now, busy, onUse, onCompare, onMenu, onNew }: {
  using: { id: string | null; name: string };
  usingSub: string;
  others: ListChoice[];
  isAppDefault: boolean;
  unnamed: boolean;
  now: number;
  busy: boolean;
  onUse: (choice: ListChoice) => void;
  onCompare: (choice: ListChoice) => void;
  onMenu: (id: string) => void;
  onNew: () => void;
}) {
  return (
    <section className="bg-card rounded-2xl border border-border/60 mb-3 overflow-hidden" aria-label="단가표">
      <div className="px-4 pt-4 pb-3 flex items-center gap-2 bg-primary/5">
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-semibold text-primary">지금 쓰는 단가표</p>
          <p className="text-base font-bold text-foreground break-words">{using.name}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{usingSub}</p>
        </div>
        {unnamed && (
          <button type="button" onClick={onNew} disabled={busy} className="h-11 px-4 rounded-full bg-primary text-primary-foreground text-sm font-semibold pressable shrink-0 disabled:opacity-50">
            이름 붙이기
          </button>
        )}
        {using.id !== null && <MoreButton name={using.name} onClick={() => onMenu(using.id!)} />}
      </div>

      {isAppDefault && others.length === 0 && (
        <Link href="/settings/start" className="mx-4 my-3 p-3.5 rounded-2xl bg-primary text-primary-foreground flex items-center gap-3 pressable">
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-bold">내 단가표 만들기</span>
            <span className="block text-xs opacity-90 mt-0.5">견적을 크게 움직이는 숫자만 맞추면 됩니다</span>
          </span>
          <ChevronRight size={20} />
        </Link>
      )}

      <div className="divide-y divide-border/40 border-t border-border/40">
        {others.map((c) => (
          <div key={c.id ?? "app-default"} className="px-4 py-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onCompare(c)}
              disabled={c.changes.length === 0}
              className="flex-1 min-w-0 min-h-[52px] text-left py-1.5"
            >
              <span className="block text-sm font-semibold text-foreground break-words">
                {c.name}{c.id === null && <span className="font-normal text-muted-foreground"> (고칠 수 없음)</span>}
              </span>
              <span className="block text-xs text-muted-foreground mt-0.5">
                {c.changes.length === 0 ? "지금 단가와 같음" : <>지금과 {c.changes.length}개 다름 · <span className="text-primary font-semibold">보기</span></>}
              </span>
              {c.savedAt && <span className="block text-[11px] text-muted-foreground">{savedAtText(c.savedAt, now)} 저장</span>}
            </button>
            {c.id !== null && <MoreButton name={c.name} onClick={() => onMenu(c.id!)} />}
            <button
              type="button"
              onClick={() => onUse(c)}
              disabled={busy}
              aria-label={`${c.name} 쓰기`}
              className="h-11 px-4 rounded-full bg-primary/10 text-primary text-sm font-semibold pressable shrink-0 disabled:opacity-50"
            >
              쓰기
            </button>
          </div>
        ))}
        {!isAppDefault && !unnamed && (
          <button type="button" onClick={onNew} disabled={busy} className="w-full min-h-[48px] px-4 flex items-center gap-1.5 text-sm font-semibold text-primary pressable disabled:opacity-50">
            <Plus size={16} />지금 단가로 새 단가표 만들기
          </button>
        )}
      </div>
      <p className="px-4 py-3 text-[11px] text-muted-foreground leading-relaxed border-t border-border/40">
        단가표를 바꾸면 마진율·인원·로스율·부가세도 같이 바뀝니다. 회사 정보와 이미 만든 견적은 그대로입니다.
      </p>
    </section>
  );
}

function MoreButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={`${name} 메뉴`} className="w-11 h-11 grid place-items-center rounded-full text-muted-foreground pressable shrink-0">
      <MoreHorizontal size={20} />
    </button>
  );
}

// ─── 아래에서 올라오는 시트 ────────────────────────────────────────────────

export function BottomSheet({ open, onClose, title, description, children, footer }: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  useBackCloses(open, onClose);
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="bottom" showCloseButton={false} className="mx-auto max-w-lg max-h-[85dvh] rounded-t-3xl gap-0 safe-bottom">
        <SheetClose aria-label="닫기" className="absolute top-2.5 right-2.5 w-11 h-11 grid place-items-center rounded-full text-muted-foreground pressable"><X size={20} /></SheetClose>
        <div className="px-5 pt-5 pb-3 pr-16">
          <SheetTitle className="text-base font-bold break-words">{title}</SheetTitle>
          {description && <SheetDescription className="text-xs mt-1 leading-relaxed">{description}</SheetDescription>}
        </div>
        {children && <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-3">{children}</div>}
        {footer && <div className="px-5 pt-3 pb-4 border-t border-border/40 space-y-2">{footer}</div>}
      </SheetContent>
    </Sheet>
  );
}

const SHEET_BUTTON = "w-full min-h-12 h-auto py-3 rounded-2xl text-sm font-semibold whitespace-normal break-words pressable";
export function SheetButton({ className = "", ...props }: React.ComponentProps<typeof Button>) {
  return <Button {...props} className={`${SHEET_BUTTON} ${className}`} />;
}

const long = (c: BoxChange) => c.from.length + c.to.length > 60;

/** 옛 값 → 새 값 목록. 카드 이름으로 묶는다. `onRestore` 가 있으면 칸마다 [저장된 값으로] (`canRestore` 가 거절한 칸은 빼고). */
export function ChangeRows({ changes, onRestore, canRestore = () => true }: {
  changes: BoxChange[];
  onRestore?: (c: BoxChange) => void;
  canRestore?: (c: BoxChange) => boolean;
}) {
  return (
    <ul className="divide-y divide-border/40">
      {changes.map((c, i) => (
        <li key={c.box.id}>
          {changes[i - 1]?.box.group !== c.box.group && (
            <p className={`text-[11px] font-semibold text-muted-foreground pb-0.5 ${i === 0 ? "" : "pt-3"}`}>{c.box.group}</p>
          )}
          <div className="py-2 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm text-foreground break-words">{c.box.label}</p>
              {/* 긴 글(안내 문구)은 옛 글을 두 줄로 줄이고 새 글을 다 보여 준다 — 한 줄로 이으면 새 글이 잘렸다 */}
              <p className="text-sm tabular-nums break-words">
                <span className={`text-muted-foreground ${long(c) ? "line-clamp-2" : ""}`}>{c.from}</span>
                <span className="text-muted-foreground"> → </span>
                <span className={`font-semibold text-foreground ${long(c) ? "whitespace-pre-line" : ""}`}>{c.from === c.to ? "바뀜" : c.to}</span>
              </p>
            </div>
            {onRestore && canRestore(c) && (
              <button type="button" onClick={() => onRestore(c)} aria-label={`${c.box.label} 저장된 값으로`} className="h-11 px-3 rounded-full bg-muted text-xs font-semibold text-foreground pressable shrink-0">
                저장된 값으로
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** 단가표 ⋯ 메뉴 — 지우기는 한 번 더 묻는다. */
export function ListMenu({ inUse, busy, onRename, onCopy, onDelete }: {
  inUse: boolean;
  busy: boolean;
  onRename: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const item = "w-full min-h-[52px] flex items-center gap-3 text-left text-sm font-medium pressable";
  if (asking && !inUse) {
    return (
      <div className="space-y-2 pb-2">
        <p className="text-sm text-foreground pb-1">지우면 되살릴 수 없습니다. 이미 만든 견적은 그대로입니다.</p>
        <SheetButton variant="destructive" disabled={busy} onClick={onDelete}>지우기</SheetButton>
        <SheetButton variant="outline" onClick={() => setAsking(false)}>그대로 두기</SheetButton>
      </div>
    );
  }
  return (
    <div className="divide-y divide-border/40 pb-2">
      <button type="button" className={item} onClick={onRename}><Pencil size={17} className="text-muted-foreground" />이름 바꾸기</button>
      <button type="button" className={item} onClick={onCopy}><Copy size={17} className="text-muted-foreground" />복사해서 새로 만들기</button>
      {inUse
        ? <p className={`${item} text-muted-foreground`}><Trash2 size={17} className="shrink-0" />지금 쓰는 단가표는 지울 수 없습니다 — 다른 단가표를 쓴 뒤 지워 주세요</p>
        : <button type="button" className={`${item} text-destructive`} onClick={() => setAsking(true)}><Trash2 size={17} />지우기</button>}
    </div>
  );
}

/** 이름 묻기 — 폰 키보드가 올라와도 가려지지 않게 화면 위쪽에 띄운다. */
export function NameDialog({ open, onClose, title, description, initial, submitLabel, busy, checking, onSubmit }: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  initial: string;
  submitLabel: string;
  busy: boolean;
  /** 앞서 누른 것이 됐는지 가리는 중 — 아직 이 이름을 보내지 않았다. */
  checking: boolean;
  onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState(initial);
  useBackCloses(open, () => { if (!busy) onClose(); });
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="top-[8%] translate-y-0 rounded-2xl p-5">
        <div className="pr-8 min-w-0">
          <DialogTitle className="text-base font-bold text-foreground break-words">{title}</DialogTitle>
          {description && <DialogDescription className="mt-1 text-xs text-muted-foreground leading-relaxed break-words">{description}</DialogDescription>}
        </div>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!busy) onSubmit(name.trim()); }}>
          <Input
            autoFocus value={name} aria-label="단가표 이름" placeholder="예: 표준, 겨울 비수기"
            onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()}
            className="h-12 rounded-xl text-base md:text-base"
          />
          <Button type="submit" disabled={busy} className="w-full h-12 rounded-xl text-base font-semibold pressable">
            {busy ? (checking ? "확인 중..." : "저장 중...") : submitLabel}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── 저장 막대 ───────────────────────────────────────────────────────────

/** 고친 것이 없으면 얇고 조용하게, 있으면 몇 개인지와 [저장] 하나를 크게. */
export function SaveBar({ count, unknown, target, savedText, busy, saveLabel, onSave, onShowChanges, onCheck, onUndo }: {
  count: number;
  /** 앞서 누른 것이 됐는지 모른다 (응답이 끊기고 서버에 물어보지도 못함). */
  unknown: boolean;
  /** 저장하면 어디에 담기는지. */
  target: string;
  savedText: string;
  busy: boolean;
  saveLabel: string;
  onSave: () => void;
  onShowChanges: () => void;
  onCheck: () => void;
  /** 마지막 저장을 되돌릴 수 있을 때만. */
  onUndo?: () => void;
}) {
  return (
    <div className="fixed bottom-28 left-0 right-0 z-30 safe-x pointer-events-none">
      {/* 언제나 있어야 화면 낭독기가 바뀐 글을 읽는다 */}
      <p role="status" className="sr-only">{unknown ? "앞서 누른 것이 됐는지 모릅니다" : ""}</p>
      <div className="max-w-lg mx-auto px-4">
        {count > 0 || unknown ? (
          <div className="pointer-events-auto bg-card rounded-2xl border-2 border-primary shadow-lg shadow-primary/20 p-2 flex items-stretch gap-2">
            {count > 0 ? (
              <button type="button" onClick={onShowChanges} className="flex-1 min-w-0 text-left px-2 py-1 pressable">
                <span className="block text-sm font-bold text-foreground">{count}개 고침 · <span className="text-primary">보기</span></span>
                <span className="block text-[11px] text-muted-foreground mt-0.5 break-words">{target}</span>
              </button>
            ) : (
              <div className="flex-1 min-w-0 px-2 py-1">
                <span className="block text-sm font-bold text-foreground">앞서 누른 것이 됐는지 모릅니다</span>
                <span className="block text-[11px] text-muted-foreground mt-0.5 break-words">연결되면 [다시 확인]을 눌러 주세요</span>
              </div>
            )}
            <Button onClick={count > 0 ? onSave : onCheck} disabled={busy} className="h-14 min-w-[112px] text-base font-semibold rounded-xl pressable">
              {count === 0 && !busy ? "다시 확인" : saveLabel}
            </Button>
          </div>
        ) : (
          <div className="pointer-events-auto bg-card rounded-full border border-border shadow-sm pl-4 pr-1 min-h-11 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground min-w-0 truncate">{savedText}</span>
            {onUndo && (
              <button type="button" onClick={onUndo} disabled={busy} className="h-11 px-3 text-xs font-semibold text-primary pressable shrink-0 disabled:opacity-50">
                단가 저장 전으로
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
