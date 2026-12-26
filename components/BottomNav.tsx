"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { EyeOff, Home, Settings, Plus } from "lucide-react";
import { setClientView, useClientView } from "@/lib/client-view";
import { cn } from "@/lib/utils";

export function BottomNav() {
  const pathname = usePathname();
  const clientView = useClientView(false);

  // Hide on auth pages (no signed-in user to navigate) + the preview (it has its own sticky actions).
  if (
    pathname === "/login" ||
    pathname.startsWith("/auth/") ||
    pathname.endsWith("/preview")
  ) return null;

  // 고객 보기 중엔 메뉴 자리에 모드 표시 + 끄는 단추만 — 고객이 만지다 다른 현장·설정으로 넘어가지 않게.
  // 가려진 화면(InternalScreen)과 오류 화면에서도 끄는 길은 언제나 이 막대다.
  if (clientView) {
    return (
      <div className="fixed bottom-0 left-0 right-0 z-40 safe-x">
        <div className="max-w-lg mx-auto px-3 pb-2 safe-bottom">
          <div className="glass border border-amber-300/70 rounded-3xl shadow-lg shadow-black/5 flex items-center justify-between h-16 pl-5 pr-3">
            <span className="flex items-center gap-2 text-sm font-semibold text-amber-800">
              <EyeOff size={18} /> 고객 보기 중
            </span>
            <button
              type="button"
              onClick={() => setClientView(false)}
              className="h-11 px-4 rounded-2xl bg-amber-100 text-amber-800 text-sm font-semibold pressable"
            >
              내부 보기로
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Focused task flows — 화면 아래에 제출 단추가 있다 (StickySubmit).
  if (
    pathname === "/sites/new" ||
    pathname === "/settings/start" ||
    pathname.endsWith("/estimates/new") ||
    pathname.endsWith("/estimates/quick")
  ) return null;

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 safe-x">
      <div className="max-w-lg mx-auto px-3 pb-2 safe-bottom">
        <div className="glass border border-border/60 rounded-3xl shadow-lg shadow-black/5 flex items-stretch h-16">
          <NavItem href="/" icon={<Home size={22} strokeWidth={2.3} />} label="현장" active={pathname === "/"} />
          <div className="flex-1 flex items-center justify-center">
            <Link
              href="/sites/new"
              aria-label="새 현장 추가"
              className="flex items-center justify-center w-14 h-14 rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/30 pressable -mt-6"
            >
              <Plus size={26} strokeWidth={2.6} />
            </Link>
          </div>
          <NavItem href="/settings" icon={<Settings size={22} strokeWidth={2.3} />} label="설정" active={pathname === "/settings"} />
        </div>
      </div>
    </nav>
  );
}

function NavItem({ href, icon, label, active }: { href: string; icon: React.ReactNode; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        "flex-1 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium pressable rounded-3xl",
        active ? "text-primary" : "text-muted-foreground"
      )}
    >
      {icon}
      <span>{label}</span>
    </Link>
  );
}
