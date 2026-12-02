// 재고 화면 유통기한 (2026-12-02 김호 「이번에 입고된 거 유통기한을 재고에서도 볼 수 있게」).
//
// 원천: cs_knowledge 표 key `_expiry_ledger` 한 줄. PC(볼트 settings/collectors/bin/cs_info.py expiry_ledger_card)가
//   구글시트 「CS 문의·리뷰 이력」의 「유통기한원장」 탭을 하루 두 번 통째로 바꿔 쓴다.
//   모양 { pulled_at, rows: [{ barcode, name, expiry, checked_at, source, location, qty, memo }] }. 한 바코드에 줄(로트)이 여럿일 수 있다.
// 표시 원칙(볼트 Work/PPMI/projects/CS-통합응대/README.md 「상품별 유통기한 표시 권장안」):
//   지금 나가는 물건 기준 가장 빠른 날짜 하나를 크게. 기존 재고가 먼저 나가는 입고분 로트는 회색 보조로 따로.
//   남은 기간 3개월 안 「임박」(빨강) · 6개월 안 주황 · 그 밖 기본. 확인일이 30일 넘으면 「재확인」(회색).
//
// 읽는 쪽: /api/inventory(재고 행에 expiry 를 붙임), 재고 화면, scripts/tests/inventory-expiry.test.mjs.
// 이 파일은 순수 함수만 둔다(서버 모듈 import 금지, 브라우저 번들에도 들어간다). 날짜 계산은 inventory.ts 것을 쓴다.
import { daysBetween, isRealDate } from "./inventory";

/** cs_knowledge 안 원장 줄의 key. 밑줄로 시작하는 key 는 「바로 물어보기」 상품 목록에서 빠진다(review-cs-links.ts) */
export const EXPIRY_LEDGER_KEY = "_expiry_ledger";
/** 남은 기간이 이 개월 수 안(같은 날 포함)이면 「임박」 */
export const EXPIRY_SOON_MONTHS = 3;
/** 남은 기간이 이 개월 수 안(같은 날 포함)이면 주황 */
export const EXPIRY_WARN_MONTHS = 6;
/** 확인일에서 이 일수를 **넘으면** 「재확인」 */
export const EXPIRY_RECHECK_DAYS = 30;

/** 로트 하나(원장 한 줄) */
export interface ExpiryLot {
  expiry: string;
  checked_at: string | null;
  source: string | null;
  location: string | null;
  qty: string | null;
  memo: string | null;
  name: string | null;
  /** 「기존 재고 N개 먼저 출고」 같은 입고분: 지금 나가는 물건이 아니다(선입선출) */
  after_existing: boolean;
}

export type ExpiryTone = "past" | "soon" | "warn" | "normal";

/** 재고 행 하나에 붙는 요약 */
export interface SkuExpiry {
  /** 지금 출고분 기준 가장 빠른 로트. 원장에 기존 재고 먼저인 입고분만 있으면 null(지금 나가는 기존 재고 날짜는 모름) */
  primary: ExpiryLot | null;
  /** 기존 재고가 먼저 나가는 입고분 중 가장 빠른 로트(회색 보조). 없으면 null */
  incoming: ExpiryLot | null;
  /** 이 바코드의 모든 로트, 유통기한 빠른 순 */
  lots: ExpiryLot[];
  /** primary 기준 색. primary 가 없으면 null(입고분은 회색으로만 보임) */
  tone: ExpiryTone | null;
  /** primary 까지 남은 달(달력 기준, 내림). 지났으면 음수. primary 가 없으면 null */
  months_left: number | null;
  /** 보이는 날짜(primary, 없으면 incoming)의 확인일이 30일 넘었거나 없음 */
  recheck: boolean;
}

export interface ExpiryLedger {
  pulled_at: string | null;
  /** 바코드 키(barcodeKey) → 로트 */
  byBarcode: Map<string, ExpiryLot[]>;
  /** 날짜까지 읽힌 줄 수 */
  rows: number;
  /** 바코드·유통기한이 없거나 날짜가 아니라 버린 줄 수 */
  skipped: number;
}

/**
 * 바코드 비교 키. 시트를 거치며 숫자로 바뀐 값(「8010276036520.0」), 앞 0 이 빠진 값(UPC 12자리 ↔ EAN 13자리 0 붙임)이
 * 같은 상품으로 맞게 공백·끝 「.0」·앞 0 을 뗀다. 비면 null
 */
export function barcodeKey(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  let s = String(v).trim().replace(/\s+/g, "");
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, "");
  s = s.replace(/^0+(?=.)/, "");
  return s && s !== "0" ? s : null;
}

/** 「입고 예정 · 기존 재고 13개 먼저 출고」처럼 기존 재고가 먼저 나가는 입고분인가. 모르는 문구는 지금 출고분으로 본다 */
export function isAfterExisting(location: string | null | undefined): boolean {
  return typeof location === "string" && /기존\s*재고.*먼저/.test(location);
}

/** 사람이 시트에 적은 날짜를 ISO 로(12-02 검수: 「2027.05.11」·「2027/5/11」·「2027-5-11」이 조용히 버려지던 것). 못 읽으면 원문 그대로 */
export function normalizeDate(v: string | null): string | null {
  if (!v) return v;
  const m = /^(\d{4})[.\/-]\s?(\d{1,2})[.\/-]\s?(\d{1,2})\.?$/.exec(v.trim());
  return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : v;
}

const text = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s : null;
};

/** 원장 json(외부 데이터)을 읽는다. 모양이 틀리면 빈 원장 */
export function parseExpiryLedger(json: unknown): ExpiryLedger {
  const obj = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  const list = Array.isArray(obj.rows) ? obj.rows : [];
  const byBarcode = new Map<string, ExpiryLot[]>();
  let rows = 0;
  let skipped = 0;
  for (const raw of list) {
    const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    const key = r ? barcodeKey(r.barcode) : null;
    const expiry = r ? normalizeDate(text(r.expiry)) : null;
    if (!r || !key || !isRealDate(expiry)) {
      skipped++;
      continue;
    }
    const checked = normalizeDate(text(r.checked_at));
    const location = text(r.location);
    const lot: ExpiryLot = {
      expiry,
      checked_at: isRealDate(checked) ? checked : null,
      source: text(r.source),
      location,
      qty: text(r.qty),
      memo: text(r.memo),
      name: text(r.name),
      after_existing: isAfterExisting(location),
    };
    const prev = byBarcode.get(key);
    byBarcode.set(key, prev ? [...prev, lot] : [lot]);
    rows++;
  }
  return { pulled_at: text(obj.pulled_at), byBarcode, rows, skipped };
}

/** n 달 뒤 같은 날(그 달에 없는 날이면 그 달 말일). 2026-11-30 + 3 = 2027-02-28 */
export function addMonths(ymd: string, n: number): string {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7)) - 1 + n;
  const d = Number(ymd.slice(8, 10));
  const ty = y + Math.floor(m / 12);
  const tm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${String(ty).padStart(4, "0")}-${String(tm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** 오늘부터 유통기한까지 달 수(내림) = addMonths(today, n) <= expiry 인 가장 큰 n. 지났으면 음수(-1 = 한 달 안에 지남) */
export function monthsLeft(expiry: string, today: string): number {
  let n = 0;
  if (expiry < today) {
    while (addMonths(today, n) > expiry) n--;
    return n;
  }
  while (addMonths(today, n + 1) <= expiry) n++;
  return n;
}

/** 남은 기간 색: 지남 · 3개월 안 임박 · 6개월 안 주황 · 그 밖 기본. 경계 날(정확히 3개월 뒤)은 안쪽으로 센다 */
export function expiryTone(expiry: string, today: string): ExpiryTone {
  if (expiry < today) return "past";
  if (expiry <= addMonths(today, EXPIRY_SOON_MONTHS)) return "soon";
  if (expiry <= addMonths(today, EXPIRY_WARN_MONTHS)) return "warn";
  return "normal";
}

/** 확인일이 없거나 30일을 넘었으면 재확인. 정확히 30일 지난 날은 아직 아니다 */
export function needsRecheck(checkedAt: string | null, today: string): boolean {
  if (!checkedAt || !isRealDate(checkedAt)) return true;
  return daysBetween(checkedAt, today) > EXPIRY_RECHECK_DAYS;
}

const earliest = (lots: readonly ExpiryLot[]): ExpiryLot | null =>
  lots.reduce<ExpiryLot | null>((best, l) => (!best || l.expiry < best.expiry ? l : best), null);

/** 로트들을 행 하나의 요약으로. 로트가 없으면 null */
export function summarizeExpiry(lots: readonly ExpiryLot[] | null | undefined, today: string, available?: number | null): SkuExpiry | null {
  if (!lots || lots.length === 0) return null;
  const sorted = [...lots].sort((a, b) => (a.expiry < b.expiry ? -1 : a.expiry > b.expiry ? 1 : 0));
  // 「기존 재고 먼저」인데 위킵 가용이 0이면 기존 재고는 다 나갔다(12-02 검수): 입고분을 지금 출고분으로 올리고, 문구가 낡았으니 재확인
  const stale = typeof available === "number" && available <= 0 && sorted.some((l) => l.after_existing);
  const primary = earliest(sorted.filter((l) => stale || !l.after_existing));
  const incoming = stale ? null : earliest(sorted.filter((l) => l.after_existing));
  const shown = primary ?? incoming;
  return {
    primary,
    incoming,
    lots: sorted,
    tone: primary ? expiryTone(primary.expiry, today) : null,
    months_left: primary ? monthsLeft(primary.expiry, today) : null,
    recheck: stale || (shown ? needsRecheck(shown.checked_at, today) : false),
  };
}

/** 재고 행마다 바코드로 원장을 찾아 expiry 를 붙인다(새 배열·새 객체). 원장이 없으면 전부 null */
export function attachExpiry<T extends { barcode: string | null; available?: number | null }>(rows: readonly T[], ledger: ExpiryLedger | null, today: string):
  (T & { expiry: SkuExpiry | null })[] {
  return rows.map((r) => {
    const key = ledger ? barcodeKey(r.barcode) : null;
    return { ...r, expiry: key && ledger ? summarizeExpiry(ledger.byBarcode.get(key), today, r.available) : null };
  });
}

/** 원장 바코드 중 재고 행에 안 붙은 것(응답 요약용). 이름이 있으면 이름, 없으면 바코드 */
export function unmatchedLedger(rows: readonly { barcode: string | null }[], ledger: ExpiryLedger): string[] {
  const have = new Set(rows.map((r) => barcodeKey(r.barcode)).filter((k): k is string => k !== null));
  const out: string[] = [];
  ledger.byBarcode.forEach((lots, key) => {
    if (!have.has(key)) out.push(lots[0]?.name ?? key);
  });
  return out;
}

/** 로트 한 줄 설명(마우스 올림·상세): 「2027-12-15 · 입고분(기존 재고 먼저) · 공급사 명세서 · 12-01 확인 · 40개 · 위치 문구」 */
export function lotLine(l: ExpiryLot): string {
  return [
    l.expiry,
    l.after_existing ? "입고분(기존 재고 먼저)" : null,
    l.source,
    l.checked_at ? `${l.checked_at} 확인` : "확인일 없음",
    l.qty ? `${l.qty}개` : null,
    l.location,
    l.memo,
  ].filter(Boolean).join(" · ");
}

/** 남은 기간 글자: 지남 · 임박 · 남은 N개월 */
export function expiryToneText(e: Pick<SkuExpiry, "tone" | "months_left">): string {
  if (e.tone === null || e.months_left === null) return "";
  if (e.tone === "past") return "지남";
  if (e.tone === "soon") return "임박";
  return `남은 ${e.months_left}개월`;
}
