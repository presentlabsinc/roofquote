import { requireUserAndSettings } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { InternalScreen } from "@/components/ClientView";
import { readClientView } from "@/lib/client-view-server";
import { isAppDefault } from "@/lib/setting-boxes";
import { StartForm } from "./StartForm";

export const dynamic = "force-dynamic";

/** 내 단가표 만들기 — 앱 기본값에서 시작해 견적을 크게 움직이는 숫자만 맞춘다. 나머지는 설정에서. */
export default async function StartPage() {
  const { user, settings } = await requireUserAndSettings();
  const [clientView, lists, siteCount] = await Promise.all([
    readClientView(),
    prisma.pricingPreset.findMany({ where: { userId: user.id }, select: { id: true, name: true } }),
    prisma.site.count({ where: { userId: user.id } }),
  ]);
  return (
    <InternalScreen title="내 단가표 만들기" serverHidden={clientView}>
      <StartForm
        settings={settings}
        lists={lists}
        onAppDefault={settings.activePresetId === null && isAppDefault(settings)}
        hasSites={siteCount > 0}
      />
    </InternalScreen>
  );
}
