import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanCompanyName, formatBizNo, formatPhone, formatWhileTyping, isCompanyNameFilled } from "../company";
import { PLACEHOLDER_COMPANY_NAME } from "../defaults";
import { LOGIN_ERROR_TEXT, loginErrorCode } from "../login-error";

describe("회사명 — 미입력 판정과 입력칸 값", () => {
  it.each([
    ["", false, ""],
    ["   ", false, ""],
    [null, false, ""],
    [PLACEHOLDER_COMPANY_NAME, false, ""],
    [`${PLACEHOLDER_COMPANY_NAME}가상지붕`, false, "가상지붕"], // 문장 뒤에 이어 친 계정 — 그 이름만 남겨 보여 준다
    [`가상지붕 ${PLACEHOLDER_COMPANY_NAME}`, false, "가상지붕"],
    ["가상지붕", true, "가상지붕"],
    ["지붕@집", true, "지붕@집"],
  ])("%j", (name, filled, shown) => {
    expect(isCompanyNameFilled(name)).toBe(filled);
    expect(cleanCompanyName(name)).toBe(shown);
  });

  it("전화번호 표기", () => {
    expect(formatPhone("01012345678")).toBe("010-1234-5678");
    expect(formatPhone("0212345678")).toBe("02-1234-5678");
    expect(formatPhone("0311234567")).toBe("031-123-4567");
    expect(formatPhone("15881234")).toBe("1588-1234"); // 이전엔 158-8-1234
    expect(formatPhone("050712345678")).toBe("0507-1234-5678"); // 이전엔 끝자리가 잘려 다른 번호가 됐다
    // 한 글자씩 쳐도 같은 결과 (칸이 매번 다시 포맷한다)
    for (const [digits, want] of [["16001234", "1600-1234"], ["050712345678", "0507-1234-5678"], ["01012345678", "010-1234-5678"], ["0212345678", "02-1234-5678"]]) {
      let v = "";
      for (const c of digits) { v = formatPhone(v + c); expect(v).not.toMatch(/--|-$/); }
      expect(v).toBe(want);
    }
  });

  it.each([
    ["+82 10-1234-5678", "010-1234-5678"],
    ["+82 (0)10 1234 5678", "010-1234-5678"],
    ["+82 2-123-4567", "02-123-4567"],
    ["+1 213-555-0100", "+1 213-555-0100"],
    ["010-1234-5678 / 031-123-4567", "010-1234-5678 / 031-123-4567"],
    ["010-1234-5678 031-123-4567", "010-1234-5678 031-123-4567"],
    ["031-123-4567 010-1234-5678", "031-123-4567 010-1234-5678"],
    ["02-123-4567 (010-1234-5678)", "02-123-4567 (010-1234-5678)"],
    ["0507-123-4567 010-1234-5678", "0507-123-4567 010-1234-5678"],
    ["031 1234 5678", "031-1234-5678"],
    ["02 123 4567", "02-123-4567"],
    ["010-1234-56789", "010-1234-56789"],
    ["2345-6789", "2345-6789"],
    ["2345-6789 010-1234-5678", "2345-6789 010-1234-5678"],
    ["+82 1588-1234", "+82 1588-1234"],
    ["1588-1234(내선 2)", "1588-1234(내선 2)"],
  ])("전화번호를 잘라 다른 번호로 만들지 않는다: %s", (typed, want) => {
    expect(formatPhone(typed)).toBe(want);
    let v = "";
    for (const c of typed) v = formatPhone(v + c);
    expect(v).toBe(want);
  });
});

it("사업자번호 — 10자리까지 자동 표기, 넘치면 자르지 않고 친 그대로", () => {
  expect(["", "123", "1234", "123456", "1234567890", "123 45 67890", "12345678901", "123-45-67890 (개인)"].map(formatBizNo))
    .toEqual(["", "123", "123-4", "123-45-6", "123-45-67890", "123-45-67890", "12345678901", "123-45-67890 (개인)"]);
});

it("가운데 숫자를 고치면 그 자리만 바뀐다 (커서가 끝으로 튀지 않게)", () => {
  // 브라우저의 입력칸: 화면 값이 친 값과 다르면 React 가 다시 써 넣고 커서가 끝으로 간다
  let value = "010-1234-5778", caret = 11;
  const change = (next: string, at: number) => {
    const shown = formatWhileTyping({ value: next, selectionStart: at }, formatPhone);
    [value, caret] = [shown, shown === next ? at : shown.length];
  };
  change(value.slice(0, caret - 1) + value.slice(caret), caret - 1); // 지우기
  change(value.slice(0, caret) + "6" + value.slice(caret), caret + 1);
  expect(formatPhone(value)).toBe("010-1234-5678");
  change("0101", 4); // 끝에 이어 칠 때는 바로 정리
  expect(value).toBe("010-1");
});

// 콜백·설정 라우트
const { exchange, update } = vi.hoisted(() => ({ exchange: vi.fn(), update: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-server", () => ({ supabaseServer: async () => ({ auth: { exchangeCodeForSession: exchange } }) }));
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: (fn: (tx: unknown) => unknown) => fn({ $queryRaw: async () => [], pricingSettings: { update, findUniqueOrThrow: async () => ({ updatedAt: new Date(0) }) }, pricingPreset: { findMany: async () => [] } }) } }));
vi.mock("@/lib/auth", () => ({ requireUserAndSettings: async () => ({ user: { id: "user-1" }, settings: {} }) }));
beforeEach(() => { vi.clearAllMocks(); exchange.mockResolvedValue({ error: null }); update.mockImplementation(async ({ data }) => data); });

describe("POST /api/settings — 회사 정보만 부분 저장", () => {
  const post = async (body: unknown) => {
    const { POST } = await import("../../app/api/settings/route");
    return POST(new Request("http://localhost/api/settings", { method: "POST", body: JSON.stringify(body) }));
  };
  it("보낸 두 칸만 바꾼다 (단가·프리셋은 그대로)", async () => {
    expect((await post({ companyName: "가상지붕", companyPhone: "010-1234-5678" })).status).toBe(200);
    expect(update).toHaveBeenCalledWith({ where: { userId: "user-1" }, data: { companyName: "가상지붕", companyPhone: "010-1234-5678" } });
  });
  it.each(["", "  ", PLACEHOLDER_COMPANY_NAME, `${PLACEHOLDER_COMPANY_NAME}가상지붕`])("%j 는 회사명으로 저장하지 않는다", async (companyName) => {
    const res = await post({ companyName });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("회사명을 입력해 주세요");
    expect(update).not.toHaveBeenCalled();
  });
});

describe("소셜 로그인 거절 → 까닭", () => {
  const code = (q: string) => loginErrorCode(new URLSearchParams(q));
  it("Supabase 가 붙이는 값을 고정 코드로", () => {
    expect(code("error=access_denied&error_code=signup_disabled&error_description=Signups+not+allowed")).toBe("not_registered");
    expect(code("error=access_denied&error_code=user_banned")).toBe("blocked");
    expect(code("error=access_denied&error_description=User+denied+access")).toBe("cancelled");
    expect(code("error=server_error&error_code=unexpected_failure")).toBe("oauth");
    expect(code("error=%3Cb%3E전화주세요")).toBe("oauth"); // 임의 문구는 화면에 안 나간다
    expect(code("next=/settings")).toBeNull();
  });
  it("우리가 붙인 코드도 그대로 읽는다", () => {
    for (const c of Object.keys(LOGIN_ERROR_TEXT)) expect(code(`error=${c}`)).toBe(c);
  });

  const callback = async (q: string) => {
    const { GET } = await import("../../app/auth/callback/route");
    const res = await GET(new Request(`https://app.test/auth/callback?${q}`));
    return new URL(res.headers.get("location")!);
  };
  it("등록 안 된 계정 → 로그인 화면에 까닭 + 가려던 곳, 영문 설명은 버린다", async () => {
    const to = await callback("next=%2Fsettings&error=access_denied&error_code=signup_disabled&error_description=Signups+not+allowed");
    expect(to.pathname + to.search).toBe("/login?error=not_registered&next=%2Fsettings");
    expect(exchange).not.toHaveBeenCalled();
  });
  it("정상 로그인·교환 실패·외부 주소 차단은 그대로", async () => {
    expect((await callback("code=abc&next=%2Fsettings")).href).toBe("https://app.test/settings");
    expect((await callback("code=abc&next=%2F%2Fevil.com")).href).toBe("https://app.test/");
    vi.spyOn(console, "error").mockImplementation(() => {});
    exchange.mockResolvedValue({ error: { message: "bad" } });
    const to = await callback("code=abc");
    expect(to.pathname + to.search).toBe("/login?error=oauth");
  });
});
