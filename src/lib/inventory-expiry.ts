// 재고 화면 유통기한 (2026-12-02 김호 「이번에 입고된 거 유통기한을 재고에서도 볼 수 있게」).
//
// 원천: cs_knowledge 표 key `_expiry_ledger` 한 줄. PC(볼트 settings/collectors/bin/cs_info.py expiry_ledger_card)가
//   구글시트 「CS 문의·리뷰 이력」의 「유통기한원장」 탭을 하루 두 번 통째로 바꿔 쓴다.
//   모양 { pulled_at, rows: [{ barcode, name, expiry, checked_at, source, location, qty, memo }] }. 한 바코드에 줄(로트)이 여럿일 수 있다.
// 표시 원칙(볼트 Work/PPMI/projects/CS-통합응대/README.md 「상품별 유통기한 표시 권장안」):
//   지금 나가는 물건 기준 가장 빠른 날짜 하나를 크게. 기존 재고가 먼저 나가는 입고분 로트는 회색 보조로 따로.
//   남은 기간 3개월 안 「임박」(빨강) · 6개월 안 주황 · 그 밖 기본. 확인일이 30일 넘으면 「재확인」(회색).
// 선입선출로 올리기(2026-12-08 김호 「고쳐」): 「기존 재고 N개 먼저」 입고분은 둘 중 하나면 지금 출고분으로 올린다.
//   (1) 위킵 가용 0 이하(12-02, 문구가 낡았으니 재확인)
//   (2) 그 줄 확인일 다음 날부터 그 SKU 위킵 출고 합이 N 이상(옛 재고가 다 나감, lotFifo). 옛 재고가 다 팔리기 전에 다음 입고가 또 들어오면
//       가용이 0 이 안 돼 (1)만으로는 다 팔린 뒤에도 입고분(회색)으로 남던 것을 고친다. 판정은 화면에서만, 원장 시트는 그대로 둔다
//       원칙: 모르면 올리지 않는다(이른 날짜 쪽). 반품은 출고에서 빼고, 「입고 예정」 줄은 입고 기록이 있어야, 앞선 입고분이 안 끝났으면 뒤 로트는
//       올리지 않는다(12-08 검수 H1·M1·M2). (2)로 올린 큰 날짜에는 「추정」 배지(SkuExpiry.promoted = "fifo")
//
// 읽는 쪽: /api/inventory(재고 행에 expiry 를 붙임), 재고 화면, scripts/tests/inventory-expiry.test.mjs.
// 이 파일은 순수 함수만 둔다(서버 모듈 import 금지, 브라우저 번들에도 들어간다). 날짜 계산은 inventory.ts 것을 쓴다.
import { addDays, daysBetween, isRealDate } from "./inventory";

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
  /** 「기존 재고 N개 먼저 출고」 같은 입고분: 지금 나가는 물건이 아니다(선입선출). 원장 문구 그대로의 사실(판정 결과는 fifo) */
  after_existing: boolean;
  /**
   * 선입선출 판정(summarizeExpiry 가 붙임). after_existing 로트만 값이 있고, N 을 못 읽었거나 확인일이 없거나
   * 날짜별 출고 기록 창 밖이거나 출고 기록을 안 넘겼으면 null(모름: 전처럼 가용 0 규칙만 씀). 원장을 막 읽은 로트에는 없다
   */
  fifo?: LotFifo | null;
}

/** 「기존 재고 N개 먼저」 로트 하나의 선입선출 판정 */
export interface LotFifo {
  /** 위치 문구의 N: 확인일 기준 이 로트 앞에 있던 옛 재고 */
  ahead: number;
  /** 출고를 세기 시작한 날(= 확인일 다음 날, 그날 출고부터 셈) */
  since: string;
  /** since 부터 읽은 기록 끝까지 그 SKU 위킵 출고 합 */
  shipped: number;
  /** since 부터 그 SKU 위킵 반품 입고 합. 옛 재고로 돌아온 것으로 보고 출고에서 뺀다(모르면 이른 날짜 쪽) */
  returned: number;
  /** 「입고 예정」 줄: since 이후 그 SKU 입고 기록이 있는가. 「입고됨」 줄은 null(이미 들어옴) */
  arrived: boolean | null;
  /** 출고는 찼지만 같은 SKU 의 확인일이 같거나 더 이른 「기존 재고 먼저」 로트가 아직 안 끝났거나 모름 */
  blocked: boolean;
  /** 지금 출고분으로 올림 = shipped − returned >= ahead 이고, 입고 기록이 있고(입고 예정 줄), 앞 로트가 끝남 */
  done: boolean;
}

/** 날짜별 위킵 기록 하루(같은 날 두 행이면 둘 다 들어 있어도 됨, 더해서 센다). qty = 출고 */
export interface ShipoutDay {
  ymd: string;
  qty: number;
  /** 반품 입고 */
  ret?: number;
  /** 입고 */
  shipin?: number;
}

/** 날짜별 위킵 출고·반품·입고(재고 API 가 이미 읽은 raw_wekeep_daily). attachExpiry 에 넘긴다 */
export interface ShipoutHistory {
  /** 날짜별 기록을 읽기 시작한 날(그날 포함). 세기 시작하는 날(확인일 다음 날)이 이보다 앞이면 그 사이 출고를 몰라 판정하지 않는다 */
  from: string;
  /** SKU 번호 → 날짜별 기록 */
  bySku: Map<string, ShipoutDay[]>;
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
  /**
   * 대표 날짜가 입고분을 올린 것이면 그 까닭: stock0 = 위킵 가용 0(재확인 배지), fifo = 선입선출 출고 계산(「추정」 배지).
   * 원장 그대로의 지금 출고분이면 null
   */
  promoted: "stock0" | "fifo" | null;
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

/**
 * 「기존 재고 13개 먼저 출고」의 13(쉼표 허용). 입고분 문구가 아니거나, 숫자가 없거나,
 * 「○개」가 둘 이상(「기존 재고 5개 + 입고 40개 먼저」처럼 어느 수가 앞 재고인지 모름)이면 null
 */
export function oldStockAhead(location: string | null | undefined): number | null {
  if (!isAfterExisting(location)) return null;
  const loc = location as string;
  if ((loc.match(/\d[\d,]*\s*개/g) ?? []).length !== 1) return null;
  const m = /기존\s*재고\s*(\d[\d,]*)\s*개/.exec(loc);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/** 재고 API 가 읽은 날짜별 행을 SKU 별 출고·반품·입고로 묶는다(새 Map). from = 읽기 시작한 날. 셋 다 0 인 행은 뺀다 */
export function buildShipoutHistory(daily: readonly { ymd: string; sku_no: string; shipout_qty: number; return_shipin_qty?: number | null; shipin_qty?: number | null }[],
  from: string): ShipoutHistory {
  const bySku = new Map<string, ShipoutDay[]>();
  for (const r of daily) {
    const qty = Number(r.shipout_qty) || 0;
    const ret = Number(r.return_shipin_qty) || 0;
    const shipin = Number(r.shipin_qty) || 0;
    if (!r.sku_no || !isRealDate(r.ymd) || (qty === 0 && ret === 0 && shipin === 0)) continue;
    let list = bySku.get(r.sku_no);
    if (!list) {
      list = [];
      bySku.set(r.sku_no, list);
    }
    list.push({ ymd: r.ymd, qty, ret, shipin });
  }
  return { from, bySku };
}

/** 위치가 「입고됨(MM-DD)」인 줄(볼트 expiry_from_orders.py, 이미 들어온 로트) */
const isReceivedLine = (location: string | null | undefined) => typeof location === "string" && /입고됨/.test(location);

/**
 * 「기존 재고 N개 먼저」 로트 하나의 선입선출 판정(앞 로트 막힘은 summarizeExpiry 가 따로 본다). 원칙: 모르면 올리지 않는다.
 * 확인일 **다음 날**부터 그 SKU (출고 합 − 반품 합)이 N 이상이면 옛 재고가 다 나갔다.
 * 확인일 당일 출고는 세지 않는다(2026-12-08 실데이터 대조):
 *   - 사람이 적은 12-01 줄 「화이트 독 농어 2kg · 기존 재고 9개」는 12-01 시작 10 에서 그날 출고 1 을 뺀 값(그날 마감)이었다.
 *     당일을 세면 그 1개를 두 번 빼 하루 일찍 올린다. 일찍 올리면 아직 나가는 옛 재고보다 늦은 날짜를 고객에게 답하게 되므로 위험한 쪽
 *   - 반대로 12-08 줄들과 「입고됨(MM-DD) · 기존 재고 N개 먼저」(볼트 expiry_from_orders.py location_text, 날짜별 기록 끝 = 어제)는
 *     N 이 확인일 아침 값이라 당일 출고를 빼면 하루 늦게 올린다. 늦게 올리는 쪽(옛 날짜를 하루 더 보임)을 택한다
 * 반품 입고는 어느 로트로 돌아오는지 모르므로 옛 재고로 돌아왔다고 보고 출고에서 뺀다(늦게 올리는 쪽, 12-08 검수 H1).
 * 「입고됨」이 아닌 줄(「입고 예정 …」)은 since 이후 그 SKU 입고 기록이 있어야 올린다(아직 안 들어온 로트를 올리지 않게, M2).
 * 모르면(문구·확인일·기록 창·출고 기록 없음) null
 */
export function lotFifo(lot: Pick<ExpiryLot, "after_existing" | "location" | "checked_at">, days: readonly ShipoutDay[] | null | undefined,
  from: string | null | undefined): LotFifo | null {
  if (!lot.after_existing || !days || !from || !isRealDate(from)) return null;
  const ahead = oldStockAhead(lot.location);
  if (ahead === null || !lot.checked_at || !isRealDate(lot.checked_at)) return null;
  const since = addDays(lot.checked_at, 1);
  if (since < from) return null;
  let shipped = 0;
  let returned = 0;
  let shipin = 0;
  for (const d of days) {
    if (d.ymd < since) continue;
    shipped += d.qty;
    returned += d.ret ?? 0;
    shipin += d.shipin ?? 0;
  }
  const arrived = isReceivedLine(lot.location) ? null : shipin > 0;
  return { ahead, since, shipped, returned, arrived, blocked: false, done: arrived !== false && shipped - returned >= ahead };
}

/**
 * 같은 SKU 안에서 앞 로트가 안 끝났으면 뒤 로트를 올리지 않는다(12-08 검수 M1). 로트 B 는 확인일이 B 보다 이른 「기존 재고 먼저」 로트가
 * 모두 (막힘까지 따져) 끝났고, 확인일이 같은 로트가 모두 제 계산으로 끝났을 때만 done. 확인일·판정을 모르는 앞 로트도 막는다(모르면 올리지 않음).
 * 새 배열·새 객체를 돌려준다
 */
export function applyFifoOrder<L extends Pick<ExpiryLot, "after_existing" | "checked_at" | "fifo">>(lots: readonly L[]): L[] {
  const order = lots
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.after_existing)
    .sort((a, b) => ((a.l.checked_at ?? "") < (b.l.checked_at ?? "") ? -1 : (a.l.checked_at ?? "") > (b.l.checked_at ?? "") ? 1 : 0));
  const effective = new Map<number, boolean>();
  for (const { l, i } of order) {
    const raw = !!l.fifo?.done;
    const blocked = raw && order.some(({ l: a, i: j }) => {
      if (j === i) return false;
      if (!a.checked_at || !l.checked_at) return true;
      if (a.checked_at < l.checked_at) return effective.get(j) !== true;
      if (a.checked_at === l.checked_at) return !a.fifo?.done;
      return false;
    });
    effective.set(i, raw && !blocked);
  }
  return lots.map((l, i) => (l.fifo && effective.has(i) && l.fifo.done !== effective.get(i)
    ? { ...l, fifo: { ...l.fifo, blocked: true, done: false } }
    : l));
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

/** summarizeExpiry 선입선출 재료: 날짜별 기록 시작일과 그 SKU 출고·반품·입고 */
export interface FifoInput {
  from: string;
  shipouts: readonly ShipoutDay[];
}

/** 로트들을 행 하나의 요약으로. 로트가 없으면 null. fifo 를 안 주면 선입선출 판정 없이 가용 0 규칙만 쓴다(12-02 동작) */
export function summarizeExpiry(lots: readonly ExpiryLot[] | null | undefined, today: string, available?: number | null, fifo?: FifoInput | null): SkuExpiry | null {
  if (!lots || lots.length === 0) return null;
  const sorted = applyFifoOrder([...lots]
    .sort((a, b) => (a.expiry < b.expiry ? -1 : a.expiry > b.expiry ? 1 : 0))
    .map((l) => ({ ...l, fifo: lotFifo(l, fifo?.shipouts, fifo?.from) })));
  // 「기존 재고 먼저」인데 위킵 가용이 0이면 기존 재고는 다 나갔다(12-02 검수): 입고분을 지금 출고분으로 올리고, 문구가 낡았으니 재확인
  const stale = typeof available === "number" && available <= 0 && sorted.some((l) => l.after_existing);
  // 확인일 다음 날부터 출고가 N 을 넘은 입고분도 지금 출고분(12-08). 이유는 로트 줄(lotLine), 큰 날짜에는 「추정」 배지. 재확인은 강제하지 않는다
  const current = (l: ExpiryLot) => stale || !l.after_existing || !!l.fifo?.done;
  const primary = earliest(sorted.filter(current));
  const incoming = earliest(sorted.filter((l) => !current(l)));
  const shown = primary ?? incoming;
  const promoted = !primary || !primary.after_existing ? null : stale ? "stock0" : "fifo";
  return {
    primary,
    incoming,
    lots: sorted,
    tone: primary ? expiryTone(primary.expiry, today) : null,
    months_left: primary ? monthsLeft(primary.expiry, today) : null,
    recheck: stale || (shown ? needsRecheck(shown.checked_at, today) : false),
    promoted,
  };
}

/**
 * 재고 행마다 바코드로 원장을 찾아 expiry 를 붙인다(새 배열·새 객체). 원장이 없으면 전부 null.
 * history(날짜별 위킵 출고)를 주면 행의 sku_no 로 선입선출 판정을 한다. 없거나 sku_no 가 없으면 가용 0 규칙만
 */
export function attachExpiry<T extends { barcode: string | null; available?: number | null; sku_no?: string | null }>(rows: readonly T[], ledger: ExpiryLedger | null, today: string,
  history?: ShipoutHistory | null): (T & { expiry: SkuExpiry | null })[] {
  return rows.map((r) => {
    const key = ledger ? barcodeKey(r.barcode) : null;
    const fifo = history && r.sku_no ? { from: history.from, shipouts: history.bySku.get(r.sku_no) ?? [] } : null;
    return { ...r, expiry: key && ledger ? summarizeExpiry(ledger.byBarcode.get(key), today, r.available, fifo) : null };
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

const mmdd = (ymd: string) => ymd.slice(5);

/**
 * 선입선출 판정 글자. 모르면 빈 문자열.
 *   다 나감 「옛 재고 13개 출고 끝(12-02~ 출고 15개·반품 1개)」(날짜 = 세기 시작한 날, 확인일 다음 날. 반품 0 이면 안 씀)
 *   입고 전 「입고 기록 아직 없음(옛 재고 남은 약 5개)」 · 앞 로트 대기 「앞 입고분이 아직 안 끝남」 · 그 밖 「옛 재고 남은 약 5개」
 * 「약」: 적은 시각을 모르고 반품이 어느 로트로 돌아왔는지 모른다(lotFifo)
 */
export function fifoText(l: Pick<ExpiryLot, "fifo">): string {
  const f = l.fifo;
  if (!f) return "";
  if (f.done) return `옛 재고 ${f.ahead}개 출고 끝(${mmdd(f.since)}~ 출고 ${f.shipped}개${f.returned ? `·반품 ${f.returned}개` : ""})`;
  if (f.blocked) return "앞 입고분이 아직 안 끝남";
  const left = `옛 재고 남은 약 ${Math.max(0, f.ahead - (f.shipped - f.returned))}개`;
  return f.arrived === false ? `입고 기록 아직 없음(${left})` : left;
}

/** 로트 한 줄 설명(마우스 올림·상세): 「2027-12-15 · 입고분(기존 재고 먼저) · 옛 재고 남은 약 5개 · 공급사 명세서 · 12-01 확인 · 40개 · 위치 문구」 */
export function lotLine(l: ExpiryLot): string {
  const drained = l.after_existing && !!l.fifo?.done;
  return [
    l.expiry,
    drained ? "지금 출고분(선입선출)" : l.after_existing ? "입고분(기존 재고 먼저)" : null,
    l.after_existing ? fifoText(l) || null : null,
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
