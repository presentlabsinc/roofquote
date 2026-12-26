"use client";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Upload, X } from "lucide-react";
import type { PricingSettings } from "@prisma/client";
import { MATERIAL_EFFECTIVE_WIDTH_MM } from "@/lib/types";
import { convertMPriceToSqmPrice } from "@/lib/calculations";
import { CATALOG_CATEGORIES, DEFAULT_CATALOG, groupCatalog } from "@/lib/catalog";
import { cleanCompanyName, formatBizNo, formatPhone, formatWhileTyping, isCompanyNameFilled } from "@/lib/company";
import { DEFAULT_NOTICE_TEXT, FACTORY_DEFAULTS } from "@/lib/defaults";
import { BufferedNumberInput } from "@/components/ui/buffered-number-input";
import { ApiError, jsonInit, toastError } from "@/lib/api-client";
import { isClientViewOn, useClientView } from "@/lib/client-view";
import { NETWORK_ERROR, PRESET_NOT_FOUND } from "@/lib/messages";
import { autoPresetName, newPresetNameProblem, presetNameProblem } from "@/lib/preset-name";
import type { PriceList, SettingsState } from "@/lib/price-list";
import { newRequestId } from "@/lib/request-id";
import { isRecentSave, savedAtText } from "@/lib/saved-at";
import {
  ACCESSORY_FLAT_ROWS, ACCESSORY_SPEC_ROWS, BENDING_ROWS, boxChanges, COMPANY_KEYS, copyKeys, FIELD_SECTIONS, GROUP_DEFAULT_ROWS,
  INSULATION_ROWS, isAppDefault, LIST_BOXES, ROOF_LOSS_ROWS, SETTING_MAPS, STEEL_ROWS, SUBSTRUCTURE_ROWS, THICKNESS_ROWS,
  type BoxChange, type SettingMap, type SettingValues, type Tier,
} from "@/lib/setting-boxes";
import { changedSettings, rebaseSettings } from "@/lib/settings-diff";
import { uploadSeal } from "@/lib/upload-photo";
import { useLeaveWarning } from "@/lib/use-leave-warning";
import { useMountedRef } from "@/lib/use-mounted";
import {
  dismissSwitchToast, openScreen, requestStatus, send, setOpenScreen, setSwitchToast, settle, tell, tellStopped, useButtonLabel, useRequestStatus,
} from "./requests";
import {
  APP_DEFAULT_NAME, BottomSheet, ChangeRows, changedElsewhere, listIn, ListMenu, NameDialog, PriceListCard, SavedMark, SavedTexts, SaveBar,
  SheetButton, sinceThen, UNNAMED_NAME, usingName, type ListChoice,
} from "./PriceLists";

const DEFAULTS = {
  companyName: "",
  companyPhone: "",
  companyAddress: "",
  businessRegistrationNumber: "",
  sealImageUrl: "",
  bankAccount: "",
  noticeText: DEFAULT_NOTICE_TEXT,
  estimateNumberStart: 1,
  ...FACTORY_DEFAULTS,
  // 로스율 적용 모드 — "auto" (지붕형태별 자동) | "manual" (디폴트값 항상)
  lossRateMode: "auto" as "auto" | "manual",
};
/** 설정 화면이 다루는 값 전부 — 칸 하나짜리와 품목별 맵(SETTING_MAPS)이 한 객체에. */
type FormValues = typeof DEFAULTS;

/** PricingSettings 행 → 화면 값 (처음 열 때와 저장한 뒤에 같은 규칙으로). */
function formOf(row: PricingSettings): FormValues {
  // 저장된 값 우선, 없는 필드(새로 생긴 컬럼)는 앱 기본값.
  const dv = row as unknown as Record<string, unknown>;
  const values: Record<string, unknown> = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    if (dv[k] !== null && dv[k] !== undefined) values[k] = dv[k];
  }
  // 선택 입력 문자열은 빈 칸으로. 안내 문구도 비운 상태를 존중 — 기본 문구로 되살리지 않는다
  // (이전엔 지운 A/S 문구가 다음 저장 때 조용히 부활했다).
  for (const k of ["companyPhone", "companyAddress", "businessRegistrationNumber", "sealImageUrl", "bankAccount", "noticeText"]) {
    values[k] = (dv[k] as string | null | undefined) ?? "";
  }
  // 예전 계정의 회사명 칸에는 안내 문장이 진짜 글자로 들어 있다 — 빈 칸 + 회색 예시로 보여 준다.
  values.companyName = cleanCompanyName(row.companyName);
  values.lossRateMode = dv.lossRateMode === "manual" ? "manual" : "auto";
  return values as FormValues;
}

/**
 * 서버에 저장된 값 — 예전 안내 문장이 붙어 저장된 회사명은 떼고 보여 주지만 서버엔 아직 옛 값이다. '저장 안 한 변경'으로 남긴다.
 * 안내 문장이 섞인 경우만 — 끝에 붙은 빈칸 정도는 고친 것으로 치지 않는다 (안 만졌는데 이탈 경고가 떴다).
 */
function savedOf(row: PricingSettings): FormValues {
  const values = formOf(row);
  return values.companyName && !isCompanyNameFilled(row.companyName) ? { ...values, companyName: row.companyName } : values;
}

/** 회사 정보 칸만 `from` 의 값으로 — 단가표를 바꿔도 저장 안 한 회사 정보는 화면에 남는다. */
const withCompanyOf = (target: FormValues, from: FormValues): FormValues => copyKeys(target, from, COMPANY_KEYS);

/** 바꾼 칸을 설정 저장의 본문으로. */
const flat = ({ values, mapChanges }: ReturnType<typeof changedSettings>) => ({ ...values, mapChanges });

/** 계층 구분선 라벨 — 각 tier 의 첫 섹션 앞에 표시. */
const TIER_LABELS: Record<Tier, string> = {
  company: "",                     // 맨 위라 라벨 생략
  policy: "견적 기본 정책 · 자주 조정",
  price: "자재·인건비·장비 단가 · 한 번 맞추면 거의 그대로",
};

/** 이름 오류 토스트 — 고쳐서 저장하면 치운다. */
const NAME_PROBLEM = "list-name-problem";
type Naming = { kind: "new" } | { kind: "rename" | "copy"; id: string };
type SheetView =
  | { kind: "changes" }
  | { kind: "compare" | "switch"; choice: ListChoice }
  | { kind: "menu"; id: string };

const changedAt = (state: SettingsState) => new Date(state.updatedAt).getTime();
/** 그 상태에서는 띄워 둘 까닭이 없는 시트 — 지워진 단가표의 것, 이미 쓰는 단가표를 [쓰기]. */
function isOver(view: SheetView, state: SettingsState): boolean {
  if (view.kind === "changes") return false;
  const id = view.kind === "menu" ? view.id : view.choice.id;
  if (id !== null && !listIn(state, id)) return true;
  return view.kind !== "menu" && id === state.activePresetId && (id !== null || isAppDefault(state));
}

interface Props {
  initial: SettingsState;
  /** 서버가 화면을 그린 시각 — "오늘 14:20" 이 서버와 폰에서 같게. */
  now: number;
}

export function SettingsForm({ initial, now: openedAt }: Props) {
  const router = useRouter();
  const mounted = useMountedRef();
  const { busy, unknown } = useRequestStatus();
  const saveLabel = useButtonLabel("저장");
  const [now, setNow] = useState(openedAt);

  /** 이 화면이 아는 서버 상태 — 언제나 서버가 준 것 그대로. 여기서 바뀐 칸만 저장한다. */
  const [server, setServer] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  const saved = useMemo(() => savedOf(server), [server]);

  function setField(key: string, val: unknown) {
    setForm((v) => ({ ...v, [key]: val }));
  }
  /** 품목별 맵의 한 칸 — undefined 면 지운다 (= 앱 기본값). */
  function setItem(map: SettingMap, item: string, val: unknown) {
    setForm((v) => {
      const next = { ...(v[map] as Record<string, unknown>) };
      if (val === undefined) delete next[item];
      else next[item] = val;
      return { ...v, [map]: next };
    });
  }

  // ── 단가표 — 지금 단가(PricingSettings)는 언제나 쓰는 단가표의 값이다 ──
  const { lists, activePresetId: activeId } = server;
  const active = lists.find((l) => l.id === activeId) ?? null;
  const onAppDefault = !active && isAppDefault(saved);
  const unnamed = !active && !onAppDefault;
  /** 지금 단가가 담기는 단가표 — 아직 없으면 저장할 때 이 이름으로 생긴다. */
  const targetName = active?.name ?? autoPresetName(lists);

  // ── 고친 칸 ──
  const changes = useMemo(() => boxChanges(saved, form), [saved, form]);
  const priceEdits = changes.filter((c) => c.box.inList).length;
  const dirty = changes.length > 0;
  const savedTexts = useMemo(() => new Map(changes.map((c) => [c.box.id, c.from])), [changes]);
  const appDefault: ListChoice = { id: null, name: APP_DEFAULT_NAME, changes: boxChanges(saved, FACTORY_DEFAULTS, LIST_BOXES) };
  const others: ListChoice[] = lists.filter((l) => l.id !== activeId)
    .map((l) => ({ id: l.id, name: l.name, savedAt: l.savedAt, changes: boxChanges(saved, l.prices, LIST_BOXES) }));

  // ── 시트·이름 칸 ── 닫히는 동안 내용이 비지 않게 여닫힘과 내용을 따로 둔다.
  const [sheet, setSheet] = useState<{ open: boolean; view: SheetView | null }>({ open: false, view: null });
  const openSheet = (view: SheetView) => setSheet({ open: true, view });
  /** `only` 면 그 시트일 때만 — 끊긴 요청을 늦게 마칠 때, 그새 연 다른 시트를 닫지 않게. */
  const closeSheet = (only?: (view: SheetView) => boolean) => setSheet((s) => (only && s.view && !only(s.view) ? s : { ...s, open: false }));
  const [naming, setNaming] = useState<Naming | null>(null);
  /** 이 요청을 보낸 이름 창만 닫는다. */
  const closeNaming = (asked: Naming) => setNaming((cur) => (cur === asked ? null : cur));

  const allowLeave = useLeaveWarning(dirty);
  /** 다른 탭에서 고객 보기를 켜면 이 화면은 가려지지만 시트·이름 창은 화면 밖(body)에 그려진다 — 같이 닫아 둔다. */
  const clientView = useClientView(false);

  /** 기다린 뒤나 토스트 단추에서 쓸 지금 값 — 함수는 만들어진 때의 값을 기억한다. */
  const latest = useRef({ form, server });
  useLayoutEffect(() => { latest.current = { form, server }; });

  /** 단추가 이 화면의 칸을 고치는 토스트들 — 다른 단가표를 쓰거나 화면을 나가면 치운다 (옛 단가표의 값이 새 단가표에 들어간다). */
  const formToasts = useRef<(string | number)[]>([]);
  const clearFormToasts = () => formToasts.current.splice(0).forEach((id) => toast.dismiss(id));
  useEffect(() => {
    const ids = formToasts.current;
    return () => ids.forEach((id) => toast.dismiss(id));
  }, []);
  function formToast(message: string, options: { description?: string; label: string; onClick: () => void }) {
    const { description, label, onClick } = options;
    // 저장하는 사이 화면을 나갔으면 고칠 칸이 없다 — 단추 없이 알리기만.
    if (!mounted.current) { tell(message, { description }); return; }
    formToasts.current.push(tell(message, { description, duration: 10_000, action: { label, onClick } }));
  }

  /**
   * 서버 상태로 화면을 맞춘다. `bases` 는 보낸(또는 버린) 값 — 그 뒤에 더 친 칸(어느 것과도 다른 칸)은 그대로 두고 나머지는 서버 값으로.
   * 라우터 캐시에 남은 이 화면도 새로 받는다 (뒤로 가기로 돌아오면 저장 전 단가가 보였다).
   */
  function adopt(state: SettingsState, ...bases: FormValues[]) {
    router.refresh();
    const known = latest.current.server;
    const newest = changedAt(state) >= changedAt(known) ? state : known; // 옛 상태가 새 상태를 덮지 않게
    const merge = (cur: FormValues) => bases.reduce((f, base) => rebaseSettings(f, base, formOf(newest), SETTING_MAPS), cur);
    latest.current = { form: merge(latest.current.form), server: newest };
    const switched = newest.activePresetId !== known.activePresetId;
    dismissSwitchToast((back) => switched || (back !== null && !listIn(newest, back)));
    if (!mounted.current) { openScreen()?.take(state); return; }
    if (switched) clearFormToasts();
    setSheet((s) => (s.open && s.view && isOver(s.view, newest) ? { ...s, open: false } : s));
    setNaming((cur) => (cur && cur.kind !== "new" && !listIn(newest, cur.id) ? null : cur));
    setServer(newest);
    setForm(merge);
    setNow(Date.now());
  }
  /** 고친 칸은 그대로 두고 서버 상태를 받는다. 다른 화면에서 바뀐 것이 있으면 알린다 — 단가표가 바뀌었으면 이제 저장하면 거기 담긴다. */
  function catchUp(state: SettingsState) {
    const open = openScreen();
    if (!mounted.current && open) { open.catchUp(state); return; }
    const before = latest.current.server;
    adopt(state, savedOf(before));
    const { server: known } = latest.current;
    if (isClientViewOn()) return;
    const values = boxChanges(savedOf(before), savedOf(known)).length;
    if (known.activePresetId !== before.activePresetId) toast(changedElsewhere(known), { duration: 10_000 });
    else if (values > 0 && mounted.current) toast(`다른 화면에서 바꾼 값 ${values}개를 화면에 반영했습니다`, { duration: 10_000 });
  }

  // ── 요청은 한 번에 하나 (./requests) ──
  /**
   * 보내기 전에. 앞 요청이 됐는지 모르면 먼저 가린다. 이어서 해도 되면 true — **이 화면에서 앞서 누른 바로 그것(`key`)을 다시 눌렀고**
   * 안 돼 있을 때만 (`stillNeeded` 면 돼 있어도: 끊긴 뒤에 더 고친 단가). 다른 것을 눌렀거나 쓰는 단가표가 그새 바뀌었으면
   * 앞의 것이 어떻게 됐는지만 알린다 — 사용자가 못 본 상태에서 누른 것이다. `list` = 누른 단추가 다루는 단가표.
   */
  async function ready(key: string, { list = null, stillNeeded = () => false }: { list?: string | null; stillNeeded?: () => boolean } = {}): Promise<boolean> {
    const { busy, unknown: asked } = requestStatus();
    if (busy || !asked) return !busy;
    const wasOpen = mounted.current;
    const { activePresetId: shown } = latest.current.server;
    const again = asked.by === mounted && asked.key === key;
    try {
      const { done, now: state } = await settle();
      if (!done) catchUp(state);
      const { server: known } = latest.current;
      const closed = wasOpen && !mounted.current;
      const wanted = again && (!done || (!closed && stillNeeded()));
      if (wanted && list !== null && !listIn(known, list)) { toast.error(PRESET_NOT_FOUND); return false; }
      if (wanted && !closed && known.activePresetId === shown) return true;
      tellStopped(asked, done, again && !(done && wanted));
    } catch (e) {
      toastError(e, NETWORK_ERROR, { keepInput: true });
    }
    return false;
  }
  /** 앞 요청이 됐는지만 가린다. `quiet` = 저절로 할 때 — 못 물어봐도 막대가 이미 알리고 있다. */
  async function recheck(quiet: boolean) {
    const { busy, unknown: asked } = requestStatus();
    if (busy || !asked) return;
    try {
      const { done, now: state } = await settle();
      if (done) return;
      catchUp(state);
      toast.error(`${asked.failed} — 다시 해 주세요`);
    } catch (e) {
      if (!quiet) toastError(e, NETWORK_ERROR, { keepInput: true });
    }
  }
  /** 요청 하나를 보내고 마친다 (`ready` 뒤에). */
  async function submit(request: Omit<Parameters<typeof send>[0], "by">) {
    try {
      const { done, now: state } = await send({ ...request, by: mounted });
      if (done) return;
      catchUp(state);
      toast.error(mounted.current ? `${request.failed} — 다시 눌러 주세요` : request.failed);
    } catch (e) {
      if (isClientViewOn()) toast.error(request.failed); // 서버의 말에는 단가표 이름이 들어 있을 수 있다
      else if (e instanceof ApiError && e.code === "settings_stale") refused(e);
      else toastError(e, request.failed, { keepInput: true });
    }
  }
  /** 오래된 화면이라 서버가 거절했다 — [새로고침]을 붙인다 (홈 화면 앱에는 새로고침 단추가 없다). */
  function refused(e: ApiError) {
    toast.error(e.message, { duration: 20_000, action: { label: "새로고침", onClick: reloadSettings } });
  }
  /** 서버 값으로 폼을 다시 — 다른 화면에서 누른 토스트 단추면 거기 적던 글이 사라지지 않게 라우터 캐시만 갱신한다. */
  function reloadSettings() {
    if (window.location.pathname !== "/settings") { router.refresh(); return; }
    allowLeave();
    window.location.reload();
  }

  /** 있던 회사명을 지운 채 저장하려 하면 그 칸으로 데려간다. 처음부터 없으면 막지 않는다 — 견적을 만들 때 묻는다. */
  function companyNameErased(): boolean {
    if (form.companyName.trim() || !saved.companyName) return false;
    toast.error("회사명을 입력해 주세요 — 넣고 다시 저장하면 바꾼 단가도 같이 저장됩니다");
    const show = () => {
      const el = document.getElementById("setting-companyName");
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "center" });
    };
    // 시트·이름 창이 떠 있으면 고칠 칸이 그 뒤에 가려진다 — 닫히며 포커스를 되돌린 다음에.
    if (sheet.open || naming) setTimeout(show, 300);
    else show();
    closeSheet();
    setNaming(null);
    return true;
  }

  /** 마지막 저장이 단가를 바꾸지 않았다 — [단가 저장 전으로]는 그 앞 저장을 되돌리므로, 방금 한 저장 옆에 두지 않는다. */
  const [companySavedLast, setCompanySavedLast] = useState(false);

  /** **바꾼 칸만** 저장하고 쓰는 단가표에 담는다 (한 요청). `newName` 이면 새 단가표를 만들어 쓰고, 쓰던 단가표는 그대로 남는다. */
  async function save(newName?: string) {
    const left = () => boxChanges(savedOf(latest.current.server), latest.current.form).length;
    const asked = newName === undefined ? null : naming;
    const key = newName === undefined ? "save" : `new ${newName}`;
    if (companyNameErased() || !(await ready(key, { stillNeeded: () => newName === undefined && left() > 0 }))) return;
    const { form: sent, server: known } = latest.current;
    const before = savedOf(known);
    const id = newRequestId();
    const mine = new Set(boxChanges(before, sent).map((c) => c.box.id));
    const pricesSent = boxChanges(before, sent, LIST_BOXES).length > 0;
    /** 이 저장이 담기는 단가표 — 쓰는 단가표가 없으면 단가를 고친 저장에서만 생긴다 (POST /api/settings 와 같은 규칙). */
    const target = newName !== undefined ? id : known.activePresetId ?? (pricesSent && !isAppDefault(sent) ? id : null);
    await submit({
      id, key, failed: "저장에 실패했습니다",
      url: "/api/settings",
      init: jsonInit("POST", {
        ...flat(changedSettings(sent, before, SETTING_MAPS)), basePresetId: known.activePresetId, saveList: newName === undefined ? true : { name: newName },
      }),
      finish: (state) => {
        const list = listIn(state, target);
        const created = list?.id === id;
        const since = sinceThen(state, target);
        adopt(state, sent);
        setCompanySavedLast(!pricesSent && newName === undefined);
        const rest = left();
        if (rest === 0) closeSheet((view) => view.kind === "changes");
        if (asked) closeNaming(asked);
        // 다른 화면에서 바뀐 값이 섞여 들어왔으면 알린다 — 화면의 숫자가 바뀌고 단가표에도 그 값이 담긴다.
        // 보낸 단가가 다르게 돌아온 것도 (회사 정보는 서버가 끝의 빈칸을 다듬는다).
        const elsewhere = since ? 0 : boxChanges(sent, formOf(state)).filter((c) => c.box.inList || !mine.has(c.box.id)).length;
        const description = since ? since
          : created && rest > 0 && mounted.current ? `아직 저장 안 한 ${rest}개가 남아 있습니다`
          : elsewhere > 0 ? `다른 화면에서 바꾼 값 ${elsewhere}개도 화면에 반영했습니다` : undefined;
        if (created && newName === undefined) {
          formToast(`새 단가표 '${list.name}'에 저장했습니다`, {
            description: description ?? "이제부터 이 단가로 견적을 만듭니다",
            label: "이름 바꾸기", onClick: () => setNaming({ kind: "rename", id }),
          });
        } else if (created) tell(`'${list.name}' 단가표를 만들${since ? "었습니다" : "어 씁니다"}`, { description });
        else tell(pricesSent && list ? `'${list.name}'에 저장했습니다` : "저장했습니다", { description });
      },
    });
  }

  /** 마지막 저장 전으로 — 단가표와 지금 단가 모두. 잘못 눌렀으면 고친 값을 다시 넣을 수 있다. */
  async function undoSave(list: PriceList) {
    const key = `undo ${list.id} ${list.savedAt}`;
    if (!(await ready(key, { list: list.id }))) return;
    const before = latest.current.form;
    await submit({
      id: newRequestId(), key, failed: "되돌리지 못했습니다",
      url: `/api/presets/${list.id}`,
      init: jsonInit("PATCH", { action: "undo", savedAt: list.savedAt }),
      finish: (state) => {
        const message = `'${listIn(state, list.id)?.name ?? list.name}' 단가표를 저장 전 값으로 되돌렸습니다`;
        const after = formOf(state);
        adopt(state, before);
        const since = sinceThen(state, list.id);
        if (since) { tell(message, { description: since }); return; }
        // 단가만 다시 넣는다 — 그새 다른 폰에서 바꾼 계좌가 옛 계좌로 돌아갔다.
        const undonePrices = withCompanyOf(before, after);
        formToast(message, {
          // 되돌아간 칸만 — 그 뒤에 적은 칸은 그대로 둔다.
          label: "고친 값 다시 넣기", onClick: () => setForm((cur) => rebaseSettings(undonePrices, after, cur, SETTING_MAPS)),
        });
      },
    });
  }

  /** 다른 단가표를 쓴다. `keepEdits` 면 고친 단가를 쓰던 단가표에 먼저 저장, 아니면 버린다. 회사 정보는 건드리지 않는다. */
  async function switchTo(to: string | null, keepEdits: boolean) {
    const key = `use ${to}`;
    if ((to !== null && to === latest.current.server.activePresetId) || !(await ready(key, { list: to }))) return;
    dismissSwitchToast(); // [쓰던 것으로]가 이제 엉뚱한 단가표를 가리킨다
    clearFormToasts();
    const { form: typed, server: known } = latest.current;
    const before = savedOf(known);
    const sent = withCompanyOf(mounted.current ? typed : before, before); // 닫힌 화면에 적던 단가는 나가면서 버린 것이다
    const edited = boxChanges(before, sent, LIST_BOXES).length;
    const from = known.activePresetId;
    const id = newRequestId();
    /** 쓰던 단가가 남는 단가표 — 이름 없이 쓰던 단가는 새 단가표(요청 번호)에 남고, null 이면 앱 기본값이라 남길 것이 없다. */
    const left = from ?? (isAppDefault(keepEdits ? sent : before) ? null : id);
    await submit({
      id, key, failed: "단가표를 바꾸지 못했습니다",
      url: "/api/presets/use",
      init: jsonInit("POST", { to, basePresetId: from, ...(keepEdits && edited > 0 ? { changes: changedSettings(sent, before, SETTING_MAPS) } : {}) }),
      finish: (state) => {
        adopt(state, sent, before); // 기다리는 사이 되돌려 놓은 칸은 앞 단가표의 값이다 — 새 단가표에 고친 값으로 남기지 않는다
        setCompanySavedLast(false);
        const kept = listIn(state, left);
        // 없으면 다른 화면에서 지웠다. 이름 없이 쓰던 단가였으면 거기서 이미 담아 뒀을 수도 있어, 모르는 채로 말하지 않는다.
        const gone = left !== null && !kept;
        const description = gone ? (from === null ? undefined : "쓰던 단가표는 다른 화면에서 지워졌습니다")
          : kept && from === null ? `쓰던 단가는 '${kept.name}'에 남겨 두었습니다`
          : kept && keepEdits && edited > 0 ? `고친 ${edited}개는 '${kept.name}'에 저장했습니다`
          : edited > 0 ? `고친 ${edited}개는 버렸습니다` : `쓰던 것은 '${kept?.name ?? APP_DEFAULT_NAME}'`;
        if (state.activePresetId !== to) { // 늦게 알았다 — 그 뒤 다른 화면에서 또 바꿨다
          tell(changedElsewhere(state), { description });
          return;
        }
        const message = `이제 '${usingName(state)}' 단가로 견적을 만듭니다`;
        if (gone) { tell(message, { description }); return; }
        setSwitchToast({ back: left, toast: tell(message, {
          description,
          duration: 10_000,
          action: {
            label: "쓰던 것으로",
            onClick: (e) => {
              const { busy, unknown: asked } = requestStatus();
              if (busy || asked) e.preventDefault(); // 저장 중이거나 앞의 것부터 가려야 한다 — 토스트를 남겨 다시 누를 수 있게
              if (!busy) void (openScreen()?.switchTo(left) ?? switchTo(left, true));
            },
          },
        }) });
      },
    });
  }
  async function pickList(choice: ListChoice) {
    if (!(await ready(`use ${choice.id}`, { list: choice.id }))) return;
    const { form: typed, server: known } = latest.current;
    // 저장 안 한 단가가 있을 때만 묻는다.
    if (boxChanges(savedOf(known), typed, LIST_BOXES).length > 0) { openSheet({ kind: "switch", choice }); return; }
    closeSheet();
    void switchTo(choice.id, false);
  }
  useEffect(() => setOpenScreen({
    take: (state) => adopt(state, savedOf(latest.current.server)),
    catchUp,
    switchTo: (to) => switchTo(to, true),
    recheck: () => { void recheck(true); },
  }));
  // 됐는지 모르는 요청은 화면을 다시 열거나, 이 앱으로 돌아오거나, 연결이 돌아오면 저절로 가린다.
  useEffect(() => {
    if (clientView) return;
    const check = () => { if (document.visibilityState === "visible") openScreen()?.recheck(); };
    check();
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [clientView]);

  /** 새 단가표 이름 묻기 — 회사명을 지워 저장할 수 없으면 이름을 묻기 전에 알린다. */
  async function askNewName() {
    if (companyNameErased()) return;
    closeSheet();
    if (await ready("ask")) setNaming({ kind: "new" });
  }
  async function submitName(name: string) {
    if (!naming) return;
    const problem = naming.kind === "rename"
      ? presetNameProblem(name, lists.filter((l) => l.id !== naming.id))
      : newPresetNameProblem(name, lists);
    if (problem) { toast.error(problem, { id: NAME_PROBLEM }); return; }
    toast.dismiss(NAME_PROBLEM);
    if (naming.kind === "new") { await save(name); return; }
    const { id: of } = naming;
    const key = `${naming.kind} ${of} ${name}`;
    if (!(await ready(key, { list: of }))) return;
    if (naming.kind === "rename") {
      await submit({
        id: newRequestId(), key, failed: "이름을 바꾸지 못했습니다",
        url: `/api/presets/${of}`,
        init: jsonInit("PATCH", { action: "rename", name }),
        finish: (state) => {
          catchUp(state);
          closeNaming(naming);
          tell(`이름을 바꿨습니다 — '${listIn(state, of)?.name ?? name}'`, { description: listIn(state, of) ? undefined : sinceThen(state, of) });
        },
      });
      return;
    }
    const id = newRequestId();
    await submit({
      id, key, failed: "복사하지 못했습니다",
      url: "/api/presets",
      init: jsonInit("POST", { from: of, name }),
      finish: (state) => {
        catchUp(state);
        closeNaming(naming);
        tell(`'${listIn(state, id)?.name ?? name}' 단가표를 만들었습니다`, {
          description: !listIn(state, id) ? sinceThen(state, id) : state.activePresetId !== id ? "쓰려면 목록에서 [쓰기]를 눌러 주세요" : undefined,
        });
      },
    });
  }

  async function deleteList(id: string) {
    const name = nameOf(id);
    if (!(await ready(`delete ${id}`, { list: id }))) return;
    await submit({
      id: newRequestId(), key: `delete ${id}`, failed: "지우지 못했습니다",
      url: `/api/presets/${id}`,
      init: { method: "DELETE" },
      finish: (state) => {
        catchUp(state);
        tell(`'${name}' 단가표를 지웠습니다`);
      },
    });
  }

  /** 한 칸을 저장된 값으로 — 남은 것이 없으면 시트도 닫는다. */
  function restore(c: BoxChange) {
    const next = copyKeys(form, saved, c.box.keys);
    setForm(next);
    if (boxChanges(saved, next).length === 0) closeSheet();
  }
  /** 예전 계정의 안내 문장이 붙은 회사명은 저장된 값으로 되돌리지 않는다 — 떼어 낸 그 글자가 칸에 다시 나온다. */
  const tidyName = cleanCompanyName(saved.companyName);
  function discardAll() {
    const [before, known] = [form, saved];
    const kept = { ...saved, companyName: tidyName };
    const dropped = boxChanges(kept, form).length;
    closeSheet();
    if (dropped === 0) return;
    setForm(kept);
    formToast(`고친 ${dropped}개를 버렸습니다`, {
      // 버린 칸만 다시 — 그 뒤에 적거나 저장한 칸은 그대로 둔다.
      label: "다시 넣기", onClick: () => setForm((cur) => rebaseSettings(before, known, cur, SETTING_MAPS)),
    });
  }

  const view = sheet.view;
  const menuList = view?.kind === "menu" ? lists.find((l) => l.id === view.id) : undefined;
  const nameOf = (id: string) => lists.find((l) => l.id === id)?.name ?? "";

  return (
    <SavedTexts.Provider value={savedTexts}>
      <PriceListCard
        using={{ id: active?.id ?? null, name: active?.name ?? (onAppDefault ? APP_DEFAULT_NAME : UNNAMED_NAME) }}
        usingSub={active
          ? `마지막 저장 ${savedAtText(active.savedAt, now)}`
          : onAppDefault ? `단가를 고쳐 저장하면 새 단가표 '${targetName}'에 담깁니다` : `고치거나 다른 단가표를 쓰면 '${targetName}'에 저장됩니다`}
        others={onAppDefault ? others : [...others, appDefault]}
        isAppDefault={onAppDefault}
        unnamed={unnamed}
        now={now}
        busy={busy}
        onUse={(choice) => { void pickList(choice); }}
        onCompare={(choice) => openSheet({ kind: "compare", choice })}
        onMenu={(id) => openSheet({ kind: "menu", id })}
        onNew={() => { void askNewName(); }}
      />

      <div className="space-y-3 pb-4">
        {FIELD_SECTIONS.map(({ section, emoji, tier, items }, idx) => {
          const isTierStart = idx === 0 || FIELD_SECTIONS[idx - 1].tier !== tier;
          const tierLabel = isTierStart ? TIER_LABELS[tier] : "";
          return (
          <Fragment key={section}>
            {tierLabel && (
              <div className="flex items-center gap-2 pt-3 px-1">
                <span className="text-[11px] font-semibold text-muted-foreground/70 uppercase tracking-wide">{tierLabel}</span>
                <span className="flex-1 h-px bg-border/60" />
              </div>
            )}
          {/* 단가 묶음의 첫머리 — 강판·부자재·두께·하지·추가 자재·기성품 전용 카드 */}
          {section === "하지 작업 단가" && (
            <>
              <SteelSheetPricingCard
                values={form}
                widths={form.materialWidths}
                onPriceChange={setField}
                onWidthChange={(type, mm) => setItem("materialWidths", type, mm)}
              />
              <AccessoryPricingCard
                values={form}
                lengths={form.accessoryLengths}
                onPriceChange={setField}
                onLenChange={(lenKey, mm) => setItem("accessoryLengths", lenKey, mm)}
              />
              <ThicknessMultCard overrides={form.thicknessMultipliers} onChange={(t, mult) => setItem("thicknessMultipliers", t, mult)} />
              <SubstructurePricingCard values={form} onChange={setField} />
              <GroupDefaultsCard
                values={form.catalogDefaults}
                onChange={(group, simpleValue) => setItem("catalogDefaults", group, simpleValue === undefined ? undefined : { ...form.catalogDefaults[group], simpleValue })}
              />
              <CatalogPricesCard overrides={form.catalogPrices} onChange={(key, price) => setItem("catalogPrices", key, price)} />
            </>
          )}
          {items.length > 0 && (
          <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
            <div className="px-5 pt-4 pb-2 flex items-center gap-2">
              <span className="text-lg">{emoji}</span>
              <h2 className="font-semibold text-foreground">{section}</h2>
            </div>
            <div className="divide-y divide-border/40">
              {items.map(({ key, label, unit, step, pct }) => {
                if (tier === "company") {
                  // 문자열 필드(회사명·연락처·주소·사업자번호·계좌)는 값이 길어 잘리므로
                  // 라벨 위 + 전폭 입력으로 스택. 전화·사업자번호는 입력 중 자동 포맷.
                  const displayVal = String(form[key as "companyName"]);
                  const format = key === "companyPhone" ? formatPhone : key === "businessRegistrationNumber" ? formatBizNo : (raw: string) => raw;
                  const strPlaceholder = key === "companyPhone" ? "010-1234-5678"
                    : key === "businessRegistrationNumber" ? "123-45-67890"
                    : key === "bankAccount" ? "신한 110-123-456789 (예금주)"
                    : key === "companyName" ? "예: 한빛지붕"
                    : "";
                  return (
                    <div key={key} className="px-5 py-3">
                      <Label htmlFor={`setting-${key}`} className="text-sm text-muted-foreground mb-1.5 block">{label}</Label>
                      <Input
                        id={`setting-${key}`}
                        type="text"
                        inputMode={key === "companyPhone" ? "tel" : key === "businessRegistrationNumber" ? "numeric" : "text"}
                        value={displayVal}
                        placeholder={strPlaceholder}
                        onChange={(e) => setField(key, formatWhileTyping(e.target, format))}
                        onBlur={(e) => { const tidy = format(e.target.value); if (tidy !== displayVal) setField(key, tidy); }}
                        className="h-11 w-full font-medium text-foreground border-border/60 rounded-xl"
                      />
                      <SavedMark boxes={[key]} />
                    </div>
                  );
                }

                return (
                  <div key={key} className="px-5 py-3 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <Label htmlFor={`setting-${key}`} className="text-sm text-muted-foreground">{label}</Label>
                      <SavedMark boxes={[key]} />
                    </div>
                    <div className="relative w-36 shrink-0">
                      {/* 입력 중엔 친 글자 그대로 (소수점 % 가능, 지워도 기본값이 끼어들지 않음) */}
                      <BufferedNumberInput
                        id={`setting-${key}`}
                        value={form[key as "dailyWage"]}
                        scale={pct ? 100 : 1}
                        maxDecimals={pct ? 2 : 4}
                        integer={!pct && !(step && step < 1)}
                        min={key === "defaultMarginRate" ? -1 : 0}
                        max={key === "defaultMarginRate" ? 0.99 : undefined}
                        onValueChange={(n) => { if (n !== undefined) setField(key, n); }}
                        className="h-11 text-right pr-8 font-semibold text-foreground tabular-nums border-border/60 rounded-xl"
                      />
                      {unit && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium pointer-events-none">{unit}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          )}
          {/* 회사 정보 직속 — 직인 + 견적서 안내 문구 */}
          {section === "회사 정보" && (
            <SealAndNoticeCard
              sealImageUrl={form.sealImageUrl}
              onSealChange={(url) => setField("sealImageUrl", url)}
              noticeText={form.noticeText}
              onNoticeChange={(t) => setField("noticeText", t)}
            />
          )}

          {/* 스틸방수 섹션 직전 — 절곡 / 소모품 / 단열재 카드 */}
          {section === "스틸방수 단가" && (
            <>
              <BendingPricingCard values={form} onChange={setField} />
              <ConsumablesPricingCard values={form} onChange={setField} />
              <InsulationPricingCard
                values={form}
                unitAreas={form.insulationUnitAreas}
                onPriceChange={setField}
                onAreaChange={(typeKey, area) => setItem("insulationUnitAreas", typeKey, area)}
              />
            </>
          )}

          {/* 기본 마진율 바로 아래 — 마진 분배 비율 */}
          {section === "마진" && (
            <MarginDistributionCard
              material={form.marginMaterialRatio}
              labor={form.marginLaborRatio}
              profit={form.marginProfitRatio}
              onChange={setField}
            />
          )}

          {/* 견적 기본값 아래 — 정책 토글 (VAT / 로스율 적용·방식 / 기본 하지) */}
          {section === "견적 기본값" && (
            <div className="bg-card rounded-2xl border border-border/60 p-5 space-y-4">
              <label className="flex items-center gap-3 cursor-pointer">
                <Checkbox
                  checked={form.vatIncludedByDefault}
                  onCheckedChange={(c) => setField("vatIncludedByDefault", c === true)}
                  className="w-5 h-5"
                />
                <span className="flex-1">
                  <span className="block font-medium text-foreground text-sm">VAT 포함을 기본값으로</span>
                  <span className="block text-xs text-muted-foreground mt-0.5">새 견적의 부가세 표시 방식</span>
                  <SavedMark boxes={["vatIncludedByDefault"]} />
                </span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer">
                <Checkbox
                  checked={form.useLossRateByDefault}
                  onCheckedChange={(c) => setField("useLossRateByDefault", c === true)}
                  className="w-5 h-5"
                />
                <span className="flex-1">
                  <span className="block font-medium text-foreground text-sm">자재 로스율을 기본 적용</span>
                  <span className="block text-xs text-muted-foreground mt-0.5">새 견적 만들 때 로스율 토글이 켜진 상태로 시작</span>
                  <SavedMark boxes={["useLossRateByDefault"]} />
                </span>
              </label>
              {/* 로스율 적용 모드 — 자동(지붕형태별) vs 수동(기본 로스율) */}
              <div className="pt-2 border-t border-border/40">
                <div className="font-medium text-foreground text-sm mb-2">로스율 적용 방식</div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: "auto", label: "지붕 형태별 자동", desc: "박공 7% · 모임 12% · 멘사드 18% 등" },
                    { value: "manual", label: "기본 로스율 항상", desc: `위 ${Math.round(form.defaultLossRate * 100)}% 사용` },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setField("lossRateMode", opt.value)}
                      className={`pressable rounded-xl py-2.5 px-3 text-left border ${
                        form.lossRateMode === opt.value
                          ? "border-primary bg-primary/5 text-primary"
                          : "border-border/60 bg-card text-foreground"
                      }`}
                    >
                      <div className="text-sm font-semibold">{opt.label}</div>
                      <div className="text-[10px] text-muted-foreground mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
                <SavedMark boxes={["lossRateMode"]} />
                <p className="text-xs text-muted-foreground mt-1.5">
                  자동 모드 + 지붕 형태 미선택 시엔 기본 로스율 사용
                </p>
              </div>
              <div className="pt-2 border-t border-border/40">
                <div className="font-medium text-foreground text-sm mb-2">기본 하지 자재</div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: "wood", label: "목재" },
                    { value: "steel", label: "철재" },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setField("substructureMode", opt.value)}
                      className={`pressable rounded-xl py-2.5 text-sm font-semibold border ${
                        form.substructureMode === opt.value
                          ? "border-primary bg-primary/5 text-primary"
                          : "border-border/60 bg-card text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <SavedMark boxes={["substructureMode"]} />
                <p className="text-xs text-muted-foreground mt-1.5">새 견적 만들 때 지붕/옥상지붕 공사의 하지 기본값</p>
              </div>
            </div>
          )}
          {/* 지붕 형태별 자동 로스율 — 로스율 정책 바로 아래 */}
          {section === "견적 기본값" && (
            <RoofLossRatesCard overrides={form.roofShapeLossRates} onChange={(shape, rate) => setItem("roofShapeLossRates", shape, rate)} />
          )}
          </Fragment>
          );
        })}
      </div>

      <div className="pb-44" />

      <SaveBar
        count={changes.length}
        unknown={unknown !== null}
        target={unknown ? "앞서 누른 것이 됐는지 먼저 확인합니다" : priceEdits === 0 ? "단가표는 그대로입니다" : `${active ? "" : "새 단가표 "}'${targetName}'에 저장됩니다`}
        savedText={active ? `'${active.name}' · ${savedAtText(active.savedAt, now)} 저장됨` : onAppDefault ? `${APP_DEFAULT_NAME} 쓰는 중` : `${UNNAMED_NAME} 쓰는 중`}
        busy={busy}
        saveLabel={saveLabel}
        onSave={() => { void save(); }}
        onShowChanges={() => openSheet({ kind: "changes" })}
        onCheck={() => { void recheck(false); }}
        onUndo={active?.canUndo && !companySavedLast && isRecentSave(active.savedAt, now) ? () => { void undoSave(active); } : undefined}
      />

      <BottomSheet
        open={sheet.open && !clientView}
        onClose={() => closeSheet()}
        title={view?.kind === "changes" ? (dirty ? `${changes.length}개 고침 — 아직 저장 전` : "모두 저장된 값입니다")
          : view?.kind === "compare" ? `'${view.choice.name}' — 지금과 ${view.choice.changes.length}개 다름`
          : view?.kind === "switch" ? `고친 단가 ${priceEdits}개가 아직 저장되지 않았습니다`
          : menuList ? menuList.name : "단가표"}
        description={view?.kind === "compare" ? "왼쪽이 지금 단가, 오른쪽이 이 단가표의 단가입니다" : undefined}
        footer={view?.kind === "changes" ? (
          <>
            <SheetButton disabled={busy} onClick={() => { void save(); }}>{saveLabel}</SheetButton>
            <div className="flex gap-2">
              <SheetButton variant="outline" disabled={busy} className="flex-1 w-auto" onClick={() => { void askNewName(); }}>새 단가표로 저장</SheetButton>
              <SheetButton variant="outline" disabled={busy} className="flex-1 w-auto text-destructive" onClick={discardAll}>모두 버리기</SheetButton>
            </div>
          </>
        ) : view?.kind === "compare" ? (
          <SheetButton disabled={busy} onClick={() => { void pickList(view.choice); }}>&lsquo;{view.choice.name}&rsquo; 쓰기</SheetButton>
        ) : view?.kind === "switch" ? (
          <>
            <SheetButton disabled={busy} onClick={() => { closeSheet(); void switchTo(view.choice.id, true); }}>
              고친 {priceEdits}개를 &lsquo;{targetName}&rsquo;에 저장하고 &lsquo;{view.choice.name}&rsquo; 쓰기
            </SheetButton>
            <SheetButton variant="outline" disabled={busy} onClick={() => { closeSheet(); void switchTo(view.choice.id, false); }}>
              고친 {priceEdits}개는 버리고 &lsquo;{view.choice.name}&rsquo; 쓰기
            </SheetButton>
            <SheetButton variant="ghost" onClick={() => closeSheet()}>그대로 있기</SheetButton>
          </>
        ) : undefined}
      >
        {view?.kind === "changes" && <ChangeRows changes={changes} onRestore={restore} canRestore={(c) => c.box.id !== "companyName" || saved.companyName === tidyName} />}
        {view?.kind === "compare" && <ChangeRows changes={view.choice.changes} />}
        {view?.kind === "menu" && menuList && (
          <ListMenu
            key={`${menuList.id}-${sheet.open}`}
            inUse={menuList.id === activeId}
            busy={busy}
            onRename={() => { closeSheet(); setNaming({ kind: "rename", id: menuList.id }); }}
            onCopy={() => { closeSheet(); setNaming({ kind: "copy", id: menuList.id }); }}
            onDelete={() => { void deleteList(menuList.id); }}
          />
        )}
      </BottomSheet>

      {naming && (
        <NameDialog
          open={!clientView}
          onClose={() => setNaming(null)}
          title={naming.kind === "rename" ? "단가표 이름 바꾸기" : naming.kind === "copy" ? `'${nameOf(naming.id)}' 복사` : unnamed ? "단가표 이름 붙이기" : "새 단가표 만들기"}
          description={naming.kind === "copy" ? "같은 단가로 하나 더 만듭니다. 쓰는 단가표는 그대로입니다."
            : naming.kind === "new" ? `${priceEdits > 0 ? `고친 ${priceEdits}개를 포함한 지금 단가` : "지금 단가"}를 이 이름으로 저장하고 씁니다.${active ? ` 쓰던 단가표('${active.name}')는 저장된 값 그대로 남습니다.` : ""}`
            : undefined}
          initial={naming.kind === "rename" ? nameOf(naming.id) : autoPresetName(lists, naming.kind === "copy" ? nameOf(naming.id) : undefined)}
          submitLabel={naming.kind === "rename" ? "바꾸기" : naming.kind === "copy" ? "복사" : "저장하고 쓰기"}
          busy={busy}
          checking={unknown !== null}
          onSubmit={(name) => { void submitName(name); }}
        />
      )}
    </SavedTexts.Provider>
  );
}

/**
 * 강판 자재별 단가 카드 — 자재마다 [유효폭 mm] + [m당 단가] 입력하면
 * ㎡당 환산가를 자동 표시 (천보 단가표는 m당 → 시공은 ㎡ 이라서).
 * 유효폭/m당 단가 모두 사용자가 직접 조정 가능. 환산 = convertMPriceToSqmPrice.
 */
function SteelSheetPricingCard({
  values, widths, onPriceChange, onWidthChange,
}: {
  values: SettingValues;
  widths: Record<string, number>;
  onPriceChange: (key: string, v: number) => void;
  onWidthChange: (type: string, mm: number) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🪟</span>
        <h2 className="font-semibold text-foreground">강판 자재별 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        유효폭 + m당 단가 입력 → ㎡당 환산가 자동 계산 (시공은 ㎡ 기준)
      </p>
      <div className="divide-y divide-border/40">
        {STEEL_ROWS.map(({ type, label, key }) => {
          const pricePerM = Number(values[key] ?? 0);
          const widthMm = widths[type] ?? MATERIAL_EFFECTIVE_WIDTH_MM[type] ?? 700;
          const sqm = pricePerM > 0 ? convertMPriceToSqmPrice(pricePerM, type, widths) : 0;
          return (
            <div key={type} className="px-5 py-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium text-foreground">{label}</span>
                <span className="text-[11px] font-semibold text-primary tabular-nums">
                  {sqm > 0 ? `→ ㎡당 ${sqm.toLocaleString("ko-KR")}원` : type === "tambour" ? "템바징크 ㎡당 단가로 계산" : "0원으로 계산"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {/* 유효폭 */}
                <div className="relative flex-1">
                  <Input
                    type="number" inputMode="numeric"
                    value={String(widthMm)}
                    onChange={(e) => onWidthChange(type, Math.max(0, parseInt(e.target.value) || 0))}
                    className="h-11 text-right pr-9 tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">mm</span>
                </div>
                {/* m당 단가 */}
                <div className="relative flex-1">
                  <Input
                    type="number" inputMode="numeric"
                    value={String(pricePerM)}
                    onChange={(e) => onPriceChange(key, parseInt(e.target.value) || 0)}
                    className="h-11 text-right pr-9 font-semibold tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/m</span>
                </div>
              </div>
              <SavedMark boxes={[`materialWidths.${type}`, key]} />
            </div>
          );
        })}
        {/* PE폼 부착 추가비용 — 강판 옵션이라 여기로 (㎡당, 강판 면적에 가산) */}
        <div className="px-5 py-3 flex items-center gap-3 bg-muted/20">
          <div className="flex-1 min-w-0">
            <Label className="text-sm text-muted-foreground">PE폼 부착 추가 (㎡당)</Label>
            <SavedMark boxes={["peFoamPricePerSqm"]} />
          </div>
          <div className="relative w-36 shrink-0">
            <Input
              type="number" inputMode="numeric"
              value={String(Number(values.peFoamPricePerSqm ?? 0))}
              onChange={(e) => onPriceChange("peFoamPricePerSqm", parseInt(e.target.value) || 0)}
              className="h-11 text-right pr-8 font-semibold tabular-nums rounded-xl"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">원</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 부자재 규격 단가 카드 — 용마루/물받이처럼 규격(3m/5m) 기성품.
 * [규격 길이 mm] + [규격당 가격] 입력 → "m당 X원" 환산 표시.
 * priceKey 에는 m당 단가로 저장 (자동 추정 로직 호환). 길이는 accessoryLengths JSON.
 * (실제 견적 시 규격 단위 올림 — 10m면 3m×4개 — 은 Phase 3 엔진에서.)
 */
function AccessoryPricingCard({
  values, lengths, onPriceChange, onLenChange,
}: {
  values: SettingValues;
  lengths: Record<string, number>;
  onPriceChange: (key: string, perM: number) => void;
  onLenChange: (lenKey: string, mm: number) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🧱</span>
        <h2 className="font-semibold text-foreground">부자재 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        규격 자재(용마루 3m·물받이 5m)는 규격당 가격 입력 → m당 환산. 처마·엔드캡은 단순 단가.
      </p>
      <div className="divide-y divide-border/40">
        {/* 규격 기성품 — 규격 + 규격당 가격 → m당 환산 */}
        {ACCESSORY_SPEC_ROWS.map(({ lenKey, priceKey, label, defaultLenMm }) => {
          const lenMm = lengths[lenKey] ?? defaultLenMm;
          const perM = Number(values[priceKey] ?? 0);
          const lenM = lenMm / 1000;
          const pricePerSpec = lenM > 0 ? Math.round(perM * lenM) : 0;
          return (
            <div key={lenKey} className="px-5 py-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium text-foreground">{label}</span>
                <span className="text-[11px] font-semibold text-primary tabular-nums">
                  {perM > 0 ? `→ m당 ${perM.toLocaleString("ko-KR")}원` : "0원으로 계산"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <BufferedNumberInput
                    value={lenMm}
                    integer min={0} emptyValue={0}
                    onValueChange={(mm) => onLenChange(lenKey, mm ?? 0)}
                    className="h-11 text-right pr-9 tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">mm</span>
                </div>
                <div className="relative flex-1">
                  <BufferedNumberInput
                    value={pricePerSpec}
                    integer min={0} emptyValue={0}
                    onValueChange={(spec) => onPriceChange(priceKey, lenM > 0 ? Math.round((spec ?? 0) / lenM) : 0)}
                    className="h-11 text-right pr-9 font-semibold tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/개</span>
                </div>
              </div>
              <SavedMark boxes={[`accessoryLengths.${lenKey}`, priceKey]} />
            </div>
          );
        })}
        {/* 규격 없는 단순 단가 — 처마(m당)/엔드캡(개당) */}
        {ACCESSORY_FLAT_ROWS.map(({ priceKey, label, unit }) => (
          <div key={priceKey} className="px-5 py-3 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <Label className="text-sm text-muted-foreground">{label}</Label>
              <SavedMark boxes={[priceKey]} />
            </div>
            <div className="relative w-36 shrink-0">
              <Input
                type="number" inputMode="numeric"
                value={String(Number(values[priceKey] ?? 0))}
                onChange={(e) => onPriceChange(priceKey, parseInt(e.target.value) || 0)}
                className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">{unit}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 추가 자재 그룹 기본값 카드 — 견적 폼 5번(추가 자재) 심플 모드의 "내 기본값".
 * 여기서 바꾸면 이후 모든 새 견적의 자동 라인이 이 값으로 (견적별 조정은 폼에서).
 */
function GroupDefaultsCard({
  values, onChange,
}: {
  values: Record<string, { simpleValue?: number }>;
  onChange: (group: string, simpleValue: number | undefined) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📦</span>
        <h2 className="font-semibold text-foreground">추가 자재 기본값 (심플 모드)</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        견적의 추가 자재 4그룹이 자동 계산에 쓰는 기본값. 비워 두면 앱 기본값.
      </p>
      <div className="divide-y divide-border/40">
        {GROUP_DEFAULT_ROWS.map(({ group, label, unit, pct, base }) => {
          const saved = values[group]?.simpleValue;
          const placeholder = pct ? String(Math.round(base * 1000) / 10) : String(base);
          return (
            <div key={group} className="px-5 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <Label className="text-sm text-muted-foreground">{label}</Label>
                <SavedMark boxes={[`catalogDefaults.${group}`]} />
              </div>
              <div className="relative w-32 shrink-0">
                <BufferedNumberInput
                  value={saved}
                  scale={pct ? 100 : 1}
                  maxDecimals={pct ? 1 : 0}
                  min={0}
                  emptyValue="unset"
                  placeholder={placeholder}
                  onValueChange={(v) => onChange(group, v)}
                  className="h-11 text-right pr-11 font-semibold tabular-nums rounded-xl"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">{unit}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 기성품 단가 카드 — 앱 기본값(천보 단가표) 위에 업체별 실거래가 override.
 * 기본 접힘. 빈 칸 = 앱 기본값(placeholder 표시). 기성품 용마루 자동 라인에도 적용.
 */
function CatalogPricesCard({
  overrides, onChange,
}: {
  overrides: Record<string, number>;
  onChange: (key: string, price: number | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const grouped = groupCatalog(DEFAULT_CATALOG);
  const changedCount = Object.keys(overrides).length;
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-5 pt-4 pb-3 flex items-center gap-2 pressable text-left"
      >
        <span className="text-lg">🏷️</span>
        <h2 className="font-semibold text-foreground flex-1">
          기성품 단가{changedCount > 0 && <span className="ml-2 text-xs font-semibold text-primary">내 단가 {changedCount}개</span>}
        </h2>
        <span className="text-xs text-muted-foreground">{open ? "접기" : "펼치기"}</span>
      </button>
      {open && (
        <div className="px-5 pb-4">
          <p className="text-[11px] text-muted-foreground mb-2">
            빈 칸 = 앱 기본값(천보 단가표). 여기 단가는 기성품 자동 라인과 상세 모드 양쪽에 적용.
          </p>
          {CATALOG_CATEGORIES.map((cat) => {
            const items = grouped[cat.value];
            if (!items || items.length === 0) return null;
            return (
              <div key={cat.value} className="mb-3">
                <div className="text-[10px] font-semibold text-muted-foreground mb-1">{cat.label}</div>
                <div className="divide-y divide-border/30">
                  {items.map((item) => (
                    <div key={item.key} className="py-1.5 flex items-center gap-2">
                      <span className="flex-1 min-w-0 text-xs text-foreground">{item.label}<SavedMark boxes={[`catalogPrices.${item.key}`]} /></span>
                      <div className="relative w-28 shrink-0">
                        <Input
                          type="number" inputMode="numeric"
                          value={overrides[item.key] != null ? String(overrides[item.key]) : ""}
                          placeholder={item.price.toLocaleString("ko-KR")}
                          onChange={(e) => {
                            const raw = parseInt(e.target.value);
                            onChange(item.key, Number.isFinite(raw) && raw > 0 ? raw : undefined);
                          }}
                          className="h-9 text-right pr-9 text-xs font-semibold tabular-nums rounded-lg"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] text-muted-foreground pointer-events-none">원/{item.unit}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * 두께 배수 카드 — 0.45t 기준가에 곱하는 두께별 배수. 빈 칸 = 앱 기본값.
 */
function ThicknessMultCard({
  overrides, onChange,
}: {
  overrides: Record<string, number>;
  onChange: (t: string, mult: number | undefined) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📐</span>
        <h2 className="font-semibold text-foreground">강판 두께 배수</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        0.45t 단가 × 배수 = 해당 두께 단가. 0.45t = 기준(1.0) 고정.
      </p>
      <div className="divide-y divide-border/40">
        {THICKNESS_ROWS.map(({ t, base }) => (
          <div key={t} className="px-5 py-3 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <Label className="text-sm text-muted-foreground">{t}t</Label>
              <SavedMark boxes={[`thicknessMultipliers.${t}`]} />
            </div>
            <div className="relative w-28 shrink-0">
              <Input
                type="number" inputMode="decimal" step={0.01}
                value={overrides[t] != null ? String(overrides[t]) : ""}
                placeholder={String(base)}
                onChange={(e) => {
                  const raw = parseFloat(e.target.value);
                  onChange(t, Number.isFinite(raw) && raw > 0 ? raw : undefined);
                }}
                className="h-11 text-right pr-8 font-semibold tabular-nums rounded-xl"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">배</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 지붕형태별 자동 로스율 카드 — 로스율 '자동' 모드가 쓰는 형태별 값. 빈 칸 = 앱 기본값.
 */
function RoofLossRatesCard({
  overrides, onChange,
}: {
  overrides: Record<string, number>;
  onChange: (shape: string, rate: number | undefined) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📉</span>
        <h2 className="font-semibold text-foreground">지붕 형태별 자동 로스율</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        로스율 &quot;자동&quot; 모드에서 지붕 형태별로 적용되는 값. 빈 칸 = 앱 기본값.
      </p>
      <div className="divide-y divide-border/40">
        {ROOF_LOSS_ROWS.map((s) => {
          const base = Math.round(s.base * 1000) / 10;
          const saved = overrides[s.value];
          return (
            <div key={s.value} className="px-5 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <Label className="text-sm text-muted-foreground">{s.label} <span className="text-[10px]">({s.desc})</span></Label>
                <SavedMark boxes={[`roofShapeLossRates.${s.value}`]} />
              </div>
              <div className="relative w-24 shrink-0">
                <BufferedNumberInput
                  value={saved}
                  scale={100}
                  maxDecimals={1}
                  min={0}
                  max={0.99}
                  emptyValue="unset"
                  placeholder={String(base)}
                  onValueChange={(v) => onChange(s.value, v !== undefined && v > 0 ? v : undefined)}
                  className="h-11 text-right pr-8 font-semibold tabular-nums rounded-xl"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">%</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 하지 단가 카드 — 개당 매입단가 × 개/㎡ 계수 → ㎡당 환산 표시.
 * 옛 "㎡당 한 덩어리" 대신, 사장님이 아는 두 숫자(개당 가격 + 격자 기준 개수)로 쪼갬.
 *   목재 40×50×3.6m 낙송 (30×60 격자 → 1.4개/㎡), 철재 아연각관 40×40×6m (30×80 → 0.76개/㎡).
 * 견적 결과도 "목재 X개" 발주 수량으로 떨어짐.
 */
function SubstructurePricingCard({
  values, onChange,
}: {
  values: SettingValues;
  onChange: (key: string, v: number) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🪵</span>
        <h2 className="font-semibold text-foreground">하지 작업 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        개당 매입단가 × ㎡당 개수(격자 기준) → ㎡당 환산. 견적엔 개수로 떨어짐.
      </p>
      <div className="divide-y divide-border/40">
        {SUBSTRUCTURE_ROWS.map(({ priceKey, coeffKey, label, spec }) => {
          const pricePerPiece = Number(values[priceKey] ?? 0);
          const piecesPerSqm = Number(values[coeffKey] ?? 0);
          const perSqm = Math.round(pricePerPiece * piecesPerSqm);
          const piecesPerPyeong = Math.round(piecesPerSqm * 3.3058 * 10) / 10;
          const perPyeong = Math.round(perSqm * 3.3058);
          return (
            <div key={priceKey} className="px-5 py-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium text-foreground">{label} <span className="text-[10px] text-muted-foreground font-normal">{spec}</span></span>
                <span className="text-[11px] font-semibold text-primary tabular-nums">
                  {perSqm > 0 ? `평당 ${piecesPerPyeong}개 · ${perPyeong.toLocaleString("ko-KR")}원` : "값 입력 필요"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Input
                    type="number" inputMode="numeric"
                    value={String(pricePerPiece)}
                    onChange={(e) => onChange(priceKey, parseInt(e.target.value) || 0)}
                    className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/개</span>
                </div>
                <span className="text-xs text-muted-foreground">×</span>
                <div className="relative flex-1">
                  <Input
                    type="number" inputMode="decimal" step={0.1}
                    value={String(piecesPerSqm)}
                    onChange={(e) => onChange(coeffKey, parseFloat(e.target.value) || 0)}
                    className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">개/㎡</span>
                </div>
              </div>
              <SavedMark boxes={[priceKey, coeffKey]} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 절곡 단가 카드 — 절곡 기준 단가(1mm·3m) + 부재별 넓이(mm)를 한 곳에.
 * 부재마다 3m당 = 넓이 × 기준단가 환산 표시. 강판 카드와 동일 패턴.
 */
function BendingPricingCard({
  values, onChange,
}: {
  values: SettingValues;
  onChange: (key: string, v: number) => void;
}) {
  const unit = Number(values.bendingPricePerMmPer3m ?? 0);
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📐</span>
        <h2 className="font-semibold text-foreground">절곡 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        기준 단가(1mm·3m) × 부재 넓이 → 3m당 절곡 가격 자동 표시
      </p>
      <div className="divide-y divide-border/40">
        {/* 기준 단가 행 */}
        <div className="px-5 py-3 flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <Label className="text-sm text-muted-foreground">절곡 단가 (1mm × 3m 기준)</Label>
            <SavedMark boxes={["bendingPricePerMmPer3m"]} />
          </div>
          <div className="relative w-36 shrink-0">
            <Input
              type="number" inputMode="numeric"
              value={String(unit)}
              onChange={(e) => onChange("bendingPricePerMmPer3m", parseInt(e.target.value) || 0)}
              className="h-11 text-right pr-8 font-semibold tabular-nums rounded-xl"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원</span>
          </div>
        </div>
        {BENDING_ROWS.map(({ key, label }) => {
          const widthMm = Number(values[key] ?? 0);
          const per3m = widthMm > 0 && unit > 0 ? widthMm * unit : 0;
          return (
            <div key={key} className="px-5 py-3">
              {/* 강판 카드와 동일 레이아웃 — 라벨 + 환산단가(우상단), 입력 아래 풀폭 */}
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium text-foreground">{label}</span>
                <span className="text-[11px] font-semibold text-primary tabular-nums">
                  {per3m > 0 ? `→ 3m당 ${per3m.toLocaleString("ko-KR")}원` : "넓이 입력 필요"}
                </span>
              </div>
              <div className="relative">
                <Input
                  type="number" inputMode="numeric"
                  value={String(widthMm)}
                  onChange={(e) => onChange(key, parseInt(e.target.value) || 0)}
                  className="h-11 text-right pr-9 font-semibold tabular-nums rounded-xl"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">mm</span>
              </div>
              <SavedMark boxes={[key]} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 소모품 단가 카드 — 스크류(봉지 환산) + 실리콘(낱개) 한 곳에.
 * 스크류: [봉지당 개수]+[봉지 가격] → "1개당 X원" 환산, priceKey 엔 1개당 저장.
 * 실리콘: 낱개 단가 직접.
 */
function ConsumablesPricingCard({
  values, onChange,
}: {
  values: SettingValues;
  onChange: (key: string, v: number) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🔩</span>
        <h2 className="font-semibold text-foreground">소모품 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        스크류는 봉지당 개수 + 봉지 가격 → 1개당 환산. 실리콘은 낱개 단가.
      </p>
      <div className="divide-y divide-border/40">
        <ScrewRow
          label="스크류 (대)"
          boxes={["screwLargePerBag", "screwLargePerSqm"]}
          perPiece={Number(values.screwLargePrice ?? 0)}
          perBag={Number(values.screwLargePerBag ?? 0)}
          coeff={Number(values.screwLargePerSqm ?? 0)}
          coeffUnit="개/㎡"
          areaDriven
          onPerBagChange={(n) => onChange("screwLargePerBag", n)}
          onPerPieceChange={(p) => onChange("screwLargePrice", p)}
          onCoeffChange={(c) => onChange("screwLargePerSqm", c)}
        />
        <ScrewRow
          label="스크류 (소)"
          boxes={["screwSmallPerBag", "screwSmallPerBendM"]}
          perPiece={Number(values.screwSmallPrice ?? 0)}
          perBag={Number(values.screwSmallPerBag ?? 0)}
          coeff={Number(values.screwSmallPerBendM ?? 0)}
          coeffUnit="개/m"
          onPerBagChange={(n) => onChange("screwSmallPerBag", n)}
          onPerPieceChange={(p) => onChange("screwSmallPrice", p)}
          onCoeffChange={(c) => onChange("screwSmallPerBendM", c)}
        />
        {/* 실리콘 — 낱개 단가 + 1개 커버 길이 */}
        <div className="px-5 py-3">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-sm font-medium text-foreground">실리콘</span>
            <span className="text-[11px] font-semibold text-primary tabular-nums">
              접합부 {Number(values.siliconeCoverageM ?? 6)}m당 1개
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Input
                type="number" inputMode="numeric"
                value={String(Number(values.siliconePrice ?? 0))}
                onChange={(e) => onChange("siliconePrice", parseInt(e.target.value) || 0)}
                className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/개</span>
            </div>
            <span className="text-xs text-muted-foreground">/</span>
            <div className="relative flex-1">
              <Input
                type="number" inputMode="decimal" step={0.5}
                value={String(Number(values.siliconeCoverageM ?? 6))}
                onChange={(e) => onChange("siliconeCoverageM", parseFloat(e.target.value) || 0)}
                className="h-11 text-right pr-12 tabular-nums rounded-xl"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">m/개</span>
            </div>
          </div>
          <SavedMark boxes={["siliconePrice", "siliconeCoverageM"]} />
        </div>
      </div>
    </div>
  );
}

/**
 * 스크류 한 행 — 봉지 가격 로컬 버퍼로 받아서(타이핑 중 재계산 간섭 X)
 * 1개당 = round(봉지가격 / 봉지개수) 저장. InsulationRow 와 동일 패턴.
 */
function ScrewRow({
  label, boxes, perPiece, perBag, coeff, coeffUnit, areaDriven, onPerBagChange, onPerPieceChange, onCoeffChange,
}: {
  label: string;
  boxes: string[];
  perPiece: number;
  perBag: number;
  coeff: number;
  coeffUnit: string;
  areaDriven?: boolean;
  onPerBagChange: (n: number) => void;
  onPerPieceChange: (p: number) => void;
  onCoeffChange: (c: number) => void;
}) {
  const [bagBuf, setBagBuf] = useState(() => String(perBag > 0 ? Math.round(perPiece * perBag) : 0));
  const syncRef = useRef({ perBag, perPiece });
  useEffect(() => {
    if (syncRef.current.perBag !== perBag || syncRef.current.perPiece !== perPiece) {
      syncRef.current = { perBag, perPiece };
      setBagBuf(String(perBag > 0 ? Math.round(perPiece * perBag) : 0));
    }
  }, [perBag, perPiece]);

  // 자기 입력은 syncRef 에 먼저 적어 둔다 — 안 그러면 1개당으로 반올림된 값이 치는 도중에 되돌아와
  // 봉지 가격을 덮었다 (1,000개 봉지에 35000 을 치면 "3500" → 4원/개 → 4000 → 40000. 2026-12-24).
  function commitBagPrice(bp: number) {
    setBagBuf(String(bp));
    const next = perBag > 0 ? Math.round(bp / perBag) : 0;
    syncRef.current = { perBag, perPiece: next };
    onPerPieceChange(next);
  }
  function commitCount(raw: string) {
    const n = parseInt(raw) || 0;
    const next = n > 0 ? Math.round((parseInt(bagBuf) || 0) / n) : 0;
    syncRef.current = { perBag: n, perPiece: next };
    onPerBagChange(n);
    onPerPieceChange(next);
  }

  // 소비량 미리보기 — 면적 기반이면 평당 갯수, 길이 기반이면 단위당 그대로.
  const consumptionNote = coeff > 0
    ? (areaDriven
        ? `평당 ${(Math.round(coeff * 3.3058 * 10) / 10).toLocaleString("ko-KR")}개`
        : `절곡 m당 ${coeff.toLocaleString("ko-KR")}개`)
    : "";

  return (
    <div className="px-5 py-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className="text-[11px] font-semibold text-primary tabular-nums">
          {perPiece > 0 ? `1개당 ${perPiece.toLocaleString("ko-KR")}원` : "0원으로 계산"}
          {consumptionNote && <span className="text-muted-foreground font-normal"> · {consumptionNote}</span>}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Input
            type="number" inputMode="numeric"
            value={String(perBag)}
            onChange={(e) => commitCount(e.target.value)}
            className="h-11 text-right pr-12 tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">개/봉</span>
        </div>
        <div className="relative flex-1">
          <BufferedNumberInput
            // 입력 중엔 친 값 그대로, 칸을 나가면 실제로 저장되는 값 (1개당 단가가 원 단위라 15,900 → 16,000).
            value={perBag > 0 ? Math.round(perPiece * perBag) : parseInt(bagBuf) || 0}
            integer grouping
            min={0}
            emptyValue={0}
            onValueChange={(n) => commitBagPrice(n ?? 0)}
            className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">원/봉</span>
        </div>
      </div>
      {/* 쓰는 양은 다음 줄 — 세 칸을 한 줄에 두면 폰 폭에서 봉지 가격 끝자리가 잘렸다 (30000 → 3000). */}
      <div className="flex items-center gap-2 mt-2">
        <span className="flex-1 text-xs text-muted-foreground">쓰는 양</span>
        <div className="relative flex-1">
          <Input
            type="number" inputMode="decimal" step={0.1}
            value={String(coeff)}
            onChange={(e) => onCoeffChange(parseFloat(e.target.value) || 0)}
            className="h-11 text-right pr-12 tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">{coeffUnit}</span>
        </div>
      </div>
      <SavedMark boxes={boxes} />
    </div>
  );
}

/**
 * 단열재 제품별 단가 카드 — [단위(롤/판) 면적 ㎡] + [단위 가격] → "㎡당 X원" 환산.
 * 단위면적 미입력(0)이면 환산 없이 ㎡당 직접 입력. priceKey 엔 ㎡당 저장 (로직 호환).
 */
function InsulationPricingCard({
  values, unitAreas, onPriceChange, onAreaChange,
}: {
  values: SettingValues;
  unitAreas: Record<string, number>;
  onPriceChange: (key: string, perSqm: number) => void;
  onAreaChange: (typeKey: string, area: number) => void;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">🧊</span>
        <h2 className="font-semibold text-foreground">단열재 단가</h2>
      </div>
      <p className="px-5 pb-2 text-[11px] text-muted-foreground">
        판/롤 면적(㎡) + 장/롤당 가격 입력 → ㎡당 단가 자동 환산. 면적 0이면 ㎡당 직접 입력.
      </p>
      <div className="divide-y divide-border/40">
        {INSULATION_ROWS.map((row) => (
          <InsulationRow
            key={row.typeKey}
            label={row.label}
            boxes={[`insulationUnitAreas.${row.typeKey}`, row.priceKey]}
            unitLabel={row.unitLabel}
            perSqm={Number(values[row.priceKey] ?? 0)}
            area={unitAreas[row.typeKey] ?? 0}
            onAreaChange={(a) => onAreaChange(row.typeKey, a)}
            onPerSqmChange={(p) => onPriceChange(row.priceKey, p)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * 단열재 한 행 — 롤/개당 가격을 로컬 버퍼로 받아서(타이핑 중 재계산 간섭 X)
 * ㎡당 = round(롤가격 / 면적) 으로 저장. 면적 바뀌면 현재 롤가격 유지하며 ㎡당 재계산.
 * 면적 0이면 가격 입력칸이 곧 ㎡당 (환산 없음).
 */
function InsulationRow({
  label, boxes, unitLabel, perSqm, area, onAreaChange, onPerSqmChange,
}: {
  label: string;
  boxes: string[];
  unitLabel: string;  // "장" | "롤"
  perSqm: number;
  area: number;
  onAreaChange: (area: number) => void;
  onPerSqmChange: (perSqm: number) => void;
}) {
  // 가격 입력 버퍼 — 면적>0이면 "롤/개당", 면적 0이면 "㎡당". 저장값에서 역산한 초기값.
  const [priceBuf, setPriceBuf] = useState(() =>
    area > 0 ? String(Math.round(perSqm * area)) : String(perSqm)
  );
  // 면적이나 저장 ㎡당이 바뀌면 버퍼 재동기화 (다른 곳에서 값 변경 시).
  const syncRef = useRef({ area, perSqm });
  useEffect(() => {
    if (syncRef.current.area !== area || syncRef.current.perSqm !== perSqm) {
      syncRef.current = { area, perSqm };
      setPriceBuf(area > 0 ? String(Math.round(perSqm * area)) : String(perSqm));
    }
  }, [area, perSqm]);

  function commitPrice(raw: string) {
    setPriceBuf(raw);
    const v = parseInt(raw) || 0;
    const next = area > 0 ? Math.round(v / area) : v;
    syncRef.current = { area, perSqm: next }; // 자기 입력이 반올림돼 되돌아오지 않게
    onPerSqmChange(next);
  }
  // 면적(규격)만 바꾸면 저장된 ㎡당 단가는 그대로 두고 롤가격 표시만 다시 계산한다.
  // (이전엔 입력 중인 롤가격 기준으로 ㎡가를 재계산해서, "2.5" 를 치는 동안 "2" → ㎡가가 튀고
  //  면적을 0 으로 지우면 롤가격이 그대로 ㎡가로 저장됐다.)
  function commitArea(a: number) {
    onAreaChange(a);
  }

  return (
    <div className="px-5 py-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className="text-[11px] font-semibold text-primary tabular-nums">
          {perSqm > 0 ? `→ ㎡당 ${perSqm.toLocaleString("ko-KR")}원` : "0원으로 계산"}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {/* 단위 면적 ㎡ (롤/판 1개) */}
        <div className="relative flex-1">
          <BufferedNumberInput
            value={area}
            min={0}
            emptyValue={0}
            onValueChange={(a) => commitArea(a ?? 0)}
            className="h-11 text-right pr-10 tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">㎡/{unitLabel}</span>
        </div>
        {/* 장/롤당 가격 (면적 0이면 ㎡당 직접) */}
        <div className="relative flex-1">
          <Input
            type="number" inputMode="numeric"
            value={priceBuf}
            onChange={(e) => commitPrice(e.target.value)}
            className="h-11 text-right pr-12 font-semibold tabular-nums rounded-xl"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">{area > 0 ? `원/${unitLabel}` : "원/㎡"}</span>
        </div>
      </div>
      <SavedMark boxes={boxes} />
    </div>
  );
}

/**
 * 직인 이미지 업로드 + 견적서 안내 문구 카드.
 * 직인은 Supabase Storage 의 site-photos 버킷에 올라감 (PDF에 embedded).
 * 안내 문구는 줄바꿈으로 구분된 자유 텍스트; PDF에서 번호 매김.
 */
function SealAndNoticeCard({
  sealImageUrl, onSealChange, noticeText, onNoticeChange,
}: {
  sealImageUrl: string;
  onSealChange: (url: string) => void;
  noticeText: string;
  onNoticeChange: (t: string) => void;
}) {
  const [uploading, setUploading] = useState(false);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      // PNG(긴 변 512px)로 줄여 올린다 — PDF 는 1MB 이하 PNG/JPEG 직인만 그린다 (lib/upload-photo).
      onSealChange(await uploadSeal(file));
      toast.success("직인 이미지가 업로드되었습니다. 저장해야 견적서에 반영됩니다");
    } catch (err) {
      toastError(err, "업로드에 실패했습니다", { keepInput: true });
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📜</span>
        <h2 className="font-semibold text-foreground">견적서 디테일</h2>
      </div>
      <div className="divide-y divide-border/40">
        {/* Seal upload */}
        <div className="px-5 py-3">
          <Label className="text-sm text-muted-foreground mb-2 block">직인 이미지</Label>
          <div className="flex items-center gap-3">
            {sealImageUrl ? (
              <div className="relative shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={sealImageUrl} alt="직인" className="w-16 h-16 rounded-full object-cover border border-border" />
                <button
                  type="button"
                  onClick={() => onSealChange("")}
                  className="absolute -top-1.5 -right-1.5 w-6 h-6 bg-black/80 text-white rounded-full flex items-center justify-center pressable"
                  aria-label="제거"
                >
                  <X size={13} strokeWidth={3} />
                </button>
              </div>
            ) : (
              <div className="w-16 h-16 rounded-full border-2 border-dashed border-border flex items-center justify-center text-xs text-muted-foreground shrink-0">
                (직인)
              </div>
            )}
            <div className="flex-1">
              <label className="inline-flex items-center gap-1.5 px-3 h-10 rounded-xl bg-primary/10 text-primary text-xs font-semibold cursor-pointer pressable">
                <Upload size={14} />
                {uploading ? "업로드 중..." : sealImageUrl ? "다시 업로드" : "직인 이미지 업로드"}
                <input type="file" accept="image/*" className="hidden" onChange={handleUpload} disabled={uploading} />
              </label>
              <p className="text-[10px] text-muted-foreground mt-1.5">PNG로 자동 변환. 배경이 투명하면 더 깔끔하게 보임</p>
            </div>
          </div>
        </div>

        {/* Notice text */}
        <div className="px-5 py-3">
          <Label className="text-sm text-muted-foreground mb-2 block">안내 문구</Label>
          <Textarea
            value={noticeText}
            onChange={(e) => onNoticeChange(e.target.value)}
            rows={3}
            placeholder="견적서 하단 안내 문구. 줄바꿈으로 항목 구분."
            className="text-sm rounded-xl resize-none"
          />
          <p className="text-[10px] text-muted-foreground mt-1">PDF에 1, 2, ... 자동 번호 매겨짐</p>
          <SavedMark boxes={["noticeText"]} />
        </div>
      </div>
    </div>
  );
}

/**
 * 마진 분배 비율 카드 — 견적서 PDF 에서 마진을 자재/인건비/이윤으로 어떻게
 * 흩뿌릴지 정함. 세 값의 합이 1.0(100%) 이 되어야 자연스럽지만, 합이 100%
 * 가 아니어도 PDF 렌더 시점에 정규화되므로 안전함.
 *
 * UI: 세 입력 + 합계 표시 + 100% 가 아니면 부드러운 경고. "기본값으로
 * 되돌리기" 버튼으로 50/25/25 빠르게 복귀.
 */
function MarginDistributionCard({
  material,
  labor,
  profit,
  onChange,
}: {
  material: number;
  labor: number;
  profit: number;
  onChange: (key: string, val: number) => void;
}) {
  const matPct = Math.round(material * 100);
  const labPct = Math.round(labor * 100);
  const proPct = Math.round(profit * 100);
  const sum = matPct + labPct + proPct;
  const isOk = sum === 100;

  function reset() {
    onChange("marginMaterialRatio", 0.5);
    onChange("marginLaborRatio", 0.25);
    onChange("marginProfitRatio", 0.25);
  }

  return (
    <div className="bg-card rounded-2xl border border-border/60 overflow-hidden">
      <div className="px-5 pt-4 pb-2 flex items-center gap-2">
        <span className="text-lg">📊</span>
        <h2 className="font-semibold text-foreground">마진 분배 비율</h2>
      </div>
      <p className="text-[11px] text-muted-foreground px-5 -mt-1 leading-relaxed">
        견적서 PDF 에서 마진을 어떻게 흩뿌릴지. 자재·인건비는 해당 항목에
        비례 분배되고, &quot;이윤&quot; 은 별도 라인으로 표시됩니다. 합이 100% 가
        되도록 조정해 주세요.
        <span className="block mt-1 text-muted-foreground/80">
          ※ 이윤은 상세 견적서에만 별도 표시되고, 간단 견적서에선 시공비에 포함됩니다.
        </span>
      </p>
      <div className="divide-y divide-border/40 mt-2">
        {[
          { key: "marginMaterialRatio", val: matPct, label: "자재에 분배" },
          { key: "marginLaborRatio", val: labPct, label: "인건비에 분배" },
          { key: "marginProfitRatio", val: proPct, label: "이윤 (별도 라인)" },
        ].map(({ key, val, label }) => {
          return (
            <div key={key} className="px-5 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <Label className="text-sm text-muted-foreground">{label}</Label>
                <SavedMark boxes={[key]} />
              </div>
              <div className="relative w-28 shrink-0">
                <Input
                  type="number"
                  inputMode="numeric"
                  value={String(val)}
                  onChange={(e) => onChange(key, (parseInt(e.target.value) || 0) / 100)}
                  className="h-11 text-right pr-8 font-semibold text-foreground tabular-nums border-border/60 rounded-xl"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium pointer-events-none">%</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className={`px-5 py-3 flex items-center justify-between text-xs ${isOk ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
        <span>
          합계 <b className="tabular-nums">{sum}%</b>
          {!isOk && <span className="ml-1">— 100% 가 아니면 비율대로 자동 정규화됨</span>}
        </span>
        <button
          type="button"
          onClick={reset}
          className="text-[11px] font-semibold text-primary pressable px-2"
        >
          기본값 (50/25/25)
        </button>
      </div>
    </div>
  );
}
