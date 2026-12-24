"use client";
import { useState } from "react";
import { EyeOff } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { useClientView } from "@/lib/client-view";

/** 고객 보기에서 숨길 내용 (마진 %, 메모, 단추 등). `serverHidden` = 서버가 읽은 고객 보기 여부. */
export function InternalOnly({ serverHidden, children }: { serverHidden: boolean; children: React.ReactNode }) {
  return useClientView(serverHidden) ? null : <>{children}</>;
}

/**
 * 원가·단가가 그대로 보이는 화면(견적 폼·번개 견적·설정)과 다른 고객이 보이는 현장 목록은
 * 고객 보기 중에 열지 않는다 —
 * 뒤로가기로 들어와도 내용 대신 안내만 보인다. 끄는 단추는 화면 아래 막대 (BottomNav).
 *
 * 고객 보기로 **연** 화면은 내용을 아예 그리지 않는다. 이미 열어 둔 화면(다른 탭에서 켠 경우)은 지우지 않고
 * 숨기기만 한다 — 지우면 입력하던 단가·현장 정보가 경고 없이 사라진다.
 */
export function InternalScreen({ title, serverHidden, children }: {
  title: string;
  serverHidden: boolean;
  children: React.ReactNode;
}) {
  const clientView = useClientView(serverHidden);
  const [opened, setOpened] = useState(!clientView);
  if (!clientView && !opened) setOpened(true);
  // 내용은 두 모드에서 같은 자리에 둔다 — 자리가 바뀌면 React 가 새로 그려서 입력이 사라진다.
  // contents = 감싸는 상자가 배치에 끼어들지 않는다 (sticky 헤더·고정 단추 그대로).
  return (
    <>
      {opened && <div className={clientView ? "hidden" : "contents"}>{children}</div>}
      {clientView && <HiddenNotice title={title} showBack={!opened} />}
    </>
  );
}

/** `showBack` 은 숨겨 둔 내용이 있으면 끈다 — 뒤로 나가면 저장 안 한 입력이 확인 없이 사라진다. */
function HiddenNotice({ title, showBack }: { title: string; showBack: boolean }) {
  return (
    <>
      <AppHeader title={title} showBack={showBack} />
      <div className="max-w-lg mx-auto px-4 pt-10 text-center">
        <div className="w-14 h-14 bg-amber-100 rounded-2xl mx-auto mb-4 grid place-items-center">
          <EyeOff size={26} className="text-amber-700" />
        </div>
        <p className="text-base font-semibold text-foreground">고객 보기 중입니다</p>
        <p className="text-sm text-muted-foreground mt-1.5">
          이 화면은 내부 보기에서만 열립니다<br />아래 &lsquo;내부 보기로&rsquo;를 눌러 주세요
        </p>
      </div>
    </>
  );
}
