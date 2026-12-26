/**
 * 회사 정보 — 고객 견적서에 찍히는 회사명이 채워졌는지, 연락처 표기 (순수, 서버·클라이언트 공용).
 *
 * 2026-12-24 전 신규 계정은 회사명이 "회사명을 설정에서 입력하세요"라는 **진짜 글자**로 채워져 있었다. 그 칸 뒤에
 * 이어서 치면 문장이 붙은 채 저장되고 고객 PDF 에 그대로 찍혔다. 지금은 빈 칸으로 만들고, 예전 계정에 남아 있는
 * 문장은 여기서 '미입력'으로 본다.
 */
import { PLACEHOLDER_COMPANY_NAME } from "./defaults";

/** 예전 자리표시 문장을 뺀 회사명 — 입력칸에 보여 줄 값 (문장만 있으면 빈 칸, 뒤에 붙여 쳤으면 그 부분만). */
export function cleanCompanyName(name: string | null | undefined): string {
  return (name ?? "").split(PLACEHOLDER_COMPANY_NAME).join(" ").replace(/\s+/g, " ").trim();
}

/** 고객 견적서에 찍어도 되는 회사명인가. 자리표시 문장이 조금이라도 섞여 있으면 미입력. */
export function isCompanyNameFilled(name: string | null | undefined): boolean {
  const n = (name ?? "").trim();
  return n !== "" && !n.includes(PLACEHOLDER_COMPANY_NAME);
}

/** 회사명 없이 견적을 만들려 할 때의 400 본문 — 폼은 `code` 를 보고 그 자리에서 회사명을 묻는다. */
export const COMPANY_NAME_REQUIRED_CODE = "company_name_required";
export const COMPANY_NAME_REQUIRED = {
  error: "설정에서 회사명을 먼저 입력해 주세요",
  code: COMPANY_NAME_REQUIRED_CODE,
} as const;

/**
 * 입력칸의 자동 표기 — 끝에 이어 칠 때만 정리하고, 가운데를 고치는 중엔 친 그대로 둔다 (칸을 나갈 때 정리).
 * 고치는 중에 글자를 바꾸면 커서가 끝으로 튀어, 다음에 친 숫자가 맨 뒤에 붙어 다른 번호가 됐다 (2026-12-25).
 */
export function formatWhileTyping(el: { value: string; selectionStart: number | null }, format: (v: string) => string): string {
  return el.selectionStart === null || el.selectionStart === el.value.length ? format(el.value) : el.value;
}

/** 사업자번호 자동 포맷 "123-45-67890" — 10자리를 넘거나 다른 글자가 섞이면 친 그대로 (끝자리가 말없이 잘리지 않게). */
export function formatBizNo(v: string): string {
  const d = v.replace(/[\s-]/g, "");
  if (!/^\d{0,10}$/.test(d)) return v;
  return [d.slice(0, 3), d.slice(3, 5), d.slice(5)].filter(Boolean).join("-");
}

/** 전화번호 자동 포맷 — 010-1234-5678 / 02-123-4567 / 031-123-4567 / 1588-1234 / 0507-1234-5678 등.
 *  02(서울)는 지역번호 2자리, 그 외는 3자리. 입력 중 하이픈 자동 삽입.
 *  +82 는 0 으로 바꾼다. 번호 하나로 읽을 수 없으면(두 개, 글자, 외국 번호, 자릿수 초과) **친 그대로** 둔다 —
 *  11자리에서 자르면 틀린 번호가 고객 견적서에 찍혔다 (2026-12-25). */
export function formatPhone(v: string): string {
  // 번호 뒤에 띄거나 괄호를 열고 더 적는 중 — 그 글자를 지우면 다음 글자가 번호에 붙는다
  const typing = /[^\s(]([\s(]+)$/.exec(v)?.[1];
  if (typing) return formatPhone(v.slice(0, -typing.length)) + typing;
  const korea = v.replace(/^\s*\+\s*82[\s-]*(\(0\)|0)?[\s-]*(?=[2-9]|1[01])/, "0"); // +82 1588-1234 엔 0 을 붙이지 않는다
  if (/[^\d\s().-]/.test(korea)) return v;
  const raw = korea.replace(/\D/g, "");
  const max = /^050\d/.test(raw) ? 12 : /^1[5-9]\d\d/.test(raw) ? 8 : raw.startsWith("02") ? 10 : 11;
  if (raw.length > max) return v;
  // "031-123-4567 0…" — 한 자리 모자란 번호 뒤에 둘째 번호를 치기 시작한 것 (011-1234-567 같은 휴대폰 번호는 없다)
  if (raw.length === max && !raw.startsWith("010") && /[\s(]\d$/.test(v)) return v;
  // 전국 대표번호 (1588·1600·1899 …) 8자리
  if (/^1[5-9]\d\d/.test(raw)) return raw.length <= 4 ? raw : `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
  if (!raw.startsWith("0")) return v; // 지역번호 없는 번호(2345-6789) — 앞자리를 지역번호로 보면 234-5-6789 가 된다
  // 안심번호 (0507·0502 …) 12자리 — 국번 4자리
  if (/^050\d/.test(raw)) {
    const s = raw;
    if (s.length <= 4) return s;
    if (s.length <= 8) return `${s.slice(0, 4)}-${s.slice(4)}`;
    return `${s.slice(0, 4)}-${s.slice(4, s.length - 4)}-${s.slice(s.length - 4)}`;
  }
  const d = raw;
  if (d.startsWith("02")) {
    if (d.length <= 2) return d;
    if (d.length <= 6) return `02-${d.slice(2)}`;
    if (d.length <= 9) return `02-${d.slice(2, d.length - 4)}-${d.slice(d.length - 4)}`;
    return `02-${d.slice(2, 6)}-${d.slice(6)}`;
  }
  if (d.length <= 3) return d;
  if (d.length <= 7) return `${d.slice(0, 3)}-${d.slice(3)}`;
  if (d.length <= 10) return `${d.slice(0, 3)}-${d.slice(3, d.length - 4)}-${d.slice(d.length - 4)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
}
