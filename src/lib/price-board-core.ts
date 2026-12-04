// 재고 화면 「가격」 보기 규칙 (2026-12-03). 순수 함수만 둔다(API·화면·시험이 같이 쓴다. 상대 경로 import 만).
//   기획: 볼트 Work/PPMI/projects/마케팅-대시보드/판매가-관리판-기획-2026-12-03.md 4·5·7절
//   「★ 12-03 김호 확정: 같은 제품을 묶어서 같이 봐야 가격 비교 및 조정이 가능」 → 제품 × 묶음 수 행 × 판매처 열 × 개당가
//   표: docs/sql/2026-12-03-price-board.sql. DB 연결: src/lib/price-board.ts. 연결 제안: src/lib/price-board-match.ts
//
// 가격 세 층(기획 5절). 칸에 따로 보이고 섞지 않는다.
//   정상가 list_price(할인 전) · 판매가 sale_price(판매자 즉시할인 뺀 값, 상품 페이지에 보이는 값) · 고객가 customer_price(쿠폰까지 뺀 값, 알 때만)
// ★ 개당가와 판매처 간 차이 경보는 판매가(sale_price) ÷ 묶음 수 하나로만 낸다. 쿠팡만 고객가(쿠폰가)를 알아서
//   고객가로 비교하면 쿠팡만 싸게 보인다. 고객가는 판매가와 다를 때 칸에 작게 보인다.
// ★ 최저·최고·차이 경보는 판매 중(on_sale !== false)인 칸만으로 낸다. 판매중지 옵션에 세워 둔 가격(50,000 등)이 가짜 경보를 낸다.

import type { InvBrand } from "./inventory";
import { addDays } from "./inventory";
import { kstDate } from "./date";
import type { Confidence, Suggestion } from "./price-board-match";

export const LISTING_TABLE = "raw_listing_price";
export const MAP_TABLE = "listing_map";
export const CHANGE_TABLE = "price_change_log";
export const PRICE_SETUP_MESSAGE = "표 없음, SQL 실행 필요 (docs/sql/2026-12-03-price-board.sql)";

export const CHANNELS = ["smartstore", "coupang", "cafe24"] as const;
export type Channel = (typeof CHANNELS)[number];
export const SALES_TYPES = ["normal", "seller", "rocket_growth"] as const;
export type SalesType = (typeof SALES_TYPES)[number];
export const PRICE_FIELDS = ["list_price", "sale_price", "customer_price"] as const;
export type PriceField = (typeof PRICE_FIELDS)[number];
export const PRICE_FIELD_LABEL: Record<PriceField, string> = { list_price: "정상가", sale_price: "판매가", customer_price: "고객가" };

/** 판매처 간 개당가 차이 경보 기준(%). 최저 개당가 대비 */
export const SPREAD_ALERT_PCT = 15;
/** 한 요청에 받는 줄 수 상한 */
export const INGEST_MAX_ROWS = 5000;
/** 화면이 읽는 스냅샷 기간: 전체 최신 날짜에서 이만큼 앞까지 안에서 열(판매처 화면)별 최신 날짜를 고른다 */
export const SNAPSHOT_LOOKBACK_DAYS = 14;
/** 바뀐 가격 감지: 이 기간 안의 그 상품 마지막 값과 비교한다(더 오래 안 읽힌 상품은 새 상품처럼 이력 없음) */
export const DIFF_LOOKBACK_DAYS = 30;
/** 연결 쓰기 때 「스냅샷에 있는 상품인지」 보는 기간 */
export const MAP_CHECK_DAYS = 30;
/** 화면 이력 기간 */
export const CHANGE_LOOKBACK_DAYS = 180;
/**
 * 범위 밖 스토어. 밸런스랩은 재고 화면에 없다(기획 3절).
 * 카페24 3번 몰(ironpet.cafe24.com/shop3, 사이트 이름 「너티」)은 안 쓰는 몰이다(2026-12-04 김호). 진열이 켜져 있어 수집에는 잡히지만 비교·고칠 것에 넣지 않는다
 */
export const OUT_OF_SCOPE_STORES: readonly string[] = ["smartstore:balancelab", "cafe24:shop3"];

/** raw_listing_price 한 줄(계약: 볼트 Work/세션로그/2026-12-03-판매가-관리판-구축.md 「적재 한 줄 형식」) */
export interface ListingRow {
  snap_date: string;
  channel: Channel;
  store: string;
  sales_type: SalesType | null;
  product_id: string;
  option_id: string;
  product_name: string | null;
  option_name: string | null;
  list_price: number | null;
  sale_price: number;
  customer_price: number | null;
  discount_note: string | null;
  status: string | null;
  on_sale: boolean | null;
  bundle_qty: number | null;
  stock: number | null;
  item_winner: boolean | null;
  auto_pricing: boolean | null;
  seller_code: string | null;
  barcode: string | null;
  url: string | null;
  brand: string | null;
}

export interface MapRow {
  channel: string;
  store: string;
  product_id: string;
  option_id: string;
  product_key: string;
  sku_no: string | null;
  bundle_qty: number | null;
  confirmed: boolean;
  note?: string | null;
  updated_at?: string | null;
  updated_by?: string | null;
}

export interface ChangeRow {
  id?: number;
  detected_at?: string;
  snap_date: string;
  channel: string;
  store: string;
  product_id: string;
  option_id: string;
  field: PriceField;
  before: number | null;
  after: number | null;
  source: "detected" | "dashboard";
  note?: string | null;
  dedup_key?: string | null;
}

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string; details: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const MAX_TEXT = 300;

/** 판매처 상품 하나의 키(판매처|스토어|상품|옵션) */
export const listingKey = (r: { channel: string; store: string; product_id: string; option_id: string }) =>
  `${r.channel}|${r.store}|${r.product_id}|${r.option_id}`;

// ── 적재 검사 ──
function validDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
/** 문자열 또는 숫자 → 공백 뗀 문자열. 빈 값이면 null */
function idText(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t && t.length <= 64 ? t : null;
}
function optText(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t.slice(0, MAX_TEXT) : null;
}
/** 0 이상 유한 수 또는 null. 그 밖은 undefined(오류) */
function money(v: unknown): number | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100_000_000) return undefined;
  return v;
}
function optInt(v: unknown, min: number, max: number): number | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return undefined;
  return v;
}
function optBool(v: unknown): boolean | null | undefined {
  if (v === null || v === undefined) return null;
  return typeof v === "boolean" ? v : undefined;
}

/** 한 줄 검사. 받는 칸은 허용 목록으로만 고른다(모르는 칸은 버린다) */
export type RowCheck = Validated<ListingRow> | { ok: "skip"; reason: string };
/** 판매가를 못 읽은 줄(sale_price null)은 틀린 형식이 아니라 「못 읽음」이라 건너뛴다(그 줄만). today 보다 뒤 날짜는 틀린 형식 */
export function validateListingRow(raw: unknown, i: number, today: string = kstDate()): RowCheck {
  const fail = (why: string): Validated<ListingRow> => ({ ok: false, error: `${i}번 줄: ${why}`, details: [] });
  if (!isObj(raw)) return fail("객체가 아님");
  if (!validDate(raw.snap_date)) return fail("snap_date 는 YYYY-MM-DD");
  if (raw.snap_date > today) return fail(`snap_date ${raw.snap_date} 가 한국 날짜 오늘(${today})보다 뒤`);
  if (!CHANNELS.includes(raw.channel as Channel)) return fail(`channel 은 ${CHANNELS.join("|")}`);
  const store = idText(raw.store);
  if (!store) return fail("store 가 비었음");
  const product_id = idText(raw.product_id);
  if (!product_id) return fail("product_id 가 비었음");
  const option_id = raw.option_id === null || raw.option_id === undefined || raw.option_id === "" ? "" : idText(raw.option_id);
  if (option_id === null) return fail("option_id 는 문자열·숫자(없으면 빈 문자열)");
  const sales_type = raw.sales_type === null || raw.sales_type === undefined ? null : raw.sales_type;
  if (sales_type !== null && !SALES_TYPES.includes(sales_type as SalesType)) return fail(`sales_type 은 ${SALES_TYPES.join("|")} 또는 null`);
  if (raw.sale_price === null || raw.sale_price === undefined) return { ok: "skip", reason: "판매가 없음(못 읽음)" };
  const sale_price = money(raw.sale_price);
  if (sale_price === null || sale_price === undefined) return fail("sale_price 는 0 이상 숫자(못 읽었으면 null)");
  const list_price = money(raw.list_price);
  if (list_price === undefined) return fail("list_price 는 0 이상 숫자 또는 null");
  const customer_price = money(raw.customer_price);
  if (customer_price === undefined) return fail("customer_price 는 0 이상 숫자 또는 null");
  const bundle_qty = optInt(raw.bundle_qty, 1, 999);
  if (bundle_qty === undefined) return fail("bundle_qty 는 1~999 정수 또는 null");
  const stock = optInt(raw.stock, -1_000_000, 10_000_000);
  if (stock === undefined) return fail("stock 은 정수 또는 null");
  const on_sale = optBool(raw.on_sale);
  const item_winner = optBool(raw.item_winner);
  const auto_pricing = optBool(raw.auto_pricing);
  if (on_sale === undefined || item_winner === undefined || auto_pricing === undefined) return fail("on_sale·item_winner·auto_pricing 은 true/false/null");
  const texts = ["product_name", "option_name", "discount_note", "status", "seller_code", "barcode", "url", "brand"] as const;
  const t: Record<(typeof texts)[number], string | null> = {} as Record<(typeof texts)[number], string | null>;
  for (const k of texts) {
    const v = optText(raw[k]);
    if (v === undefined) return fail(`${k} 는 문자열 또는 null`);
    t[k] = v;
  }
  // https 가 아닌 주소는 그 칸만 버린다(주소 하나 때문에 그 스토어 하루치가 통째로 거절되지 않게)
  if (t.url && !/^https:\/\//.test(t.url)) t.url = null;
  return {
    ok: true,
    value: {
      snap_date: raw.snap_date, channel: raw.channel as Channel, store, sales_type: sales_type as SalesType | null, product_id, option_id,
      product_name: t.product_name, option_name: t.option_name, list_price, sale_price, customer_price, discount_note: t.discount_note,
      status: t.status, on_sale, bundle_qty, stock, item_winner, auto_pricing, seller_code: t.seller_code, barcode: t.barcode, url: t.url, brand: t.brand,
    },
  };
}

export interface Skipped { count: number; reasons: Record<string, number> }
export type RowsCheck = { ok: true; value: ListingRow[]; skipped: Skipped } | { ok: false; error: string; details: string[] };
/**
 * 적재 본문의 rows 검사. 형식이 틀린 줄이 하나라도 있으면 전부 거절(조용히 일부만 넣지 않는다). 사유는 앞 20개.
 * 판매가를 못 읽은 줄은 그 줄만 건너뛰고 skipped 에 센다. 받을 줄이 하나도 안 남으면 거절
 */
export function validateListingRows(rows: unknown, today: string = kstDate()): RowsCheck {
  if (!Array.isArray(rows)) return { ok: false, error: "rows 가 배열이 아닙니다", details: [] };
  // 0건은 성공이 아니라 실패(못 읽은 것과 없는 것을 여기서 가를 수 없다. raw-ingest 공통 규칙)
  if (rows.length === 0) return { ok: false, error: "rows 가 비었습니다", details: [] };
  if (rows.length > INGEST_MAX_ROWS) return { ok: false, error: `한 번에 ${INGEST_MAX_ROWS}줄까지`, details: [] };
  const out: ListingRow[] = [];
  const errors: string[] = [];
  const skipped: Skipped = { count: 0, reasons: {} };
  rows.forEach((r, i) => {
    const v = validateListingRow(r, i, today);
    if (v.ok === "skip") {
      skipped.count += 1;
      skipped.reasons[v.reason] = (skipped.reasons[v.reason] ?? 0) + 1;
    } else if (v.ok) out.push(v.value);
    else errors.push(v.error);
  });
  if (errors.length) return { ok: false, error: `잘못된 줄 ${errors.length}개`, details: errors.slice(0, 20) };
  if (!out.length) return { ok: false, error: `받을 줄이 없습니다(건너뛴 줄 ${skipped.count}개: 판매가 없음)`, details: [] };
  return { ok: true, value: out, skipped };
}

/** 같은 기본키(날짜·판매처·스토어·상품·옵션)가 한 요청에 두 번 오면 뒤 줄이 이긴다(upsert 가 통째로 실패하지 않게) */
export function dedupeListingRows(rows: readonly ListingRow[]): { rows: ListingRow[]; duplicates: number } {
  const by = new Map<string, ListingRow>();
  for (const r of rows) by.set(`${r.snap_date}|${listingKey(r)}`, r);
  return { rows: [...by.values()], duplicates: rows.length - by.size };
}

// ── 바뀐 가격 감지 ──
/** detected 이력 줄의 중복 막이 키 */
export const detectedKey = (snapDate: string, r: { channel: string; store: string; product_id: string; option_id: string }, f: PriceField) =>
  `detected|${snapDate}|${listingKey(r)}|${f}`;
/** 이 상품들의 그날 detected 이력 키 전부(같은 날 다시 적재할 때 지우고 새로 쓴다) */
export const detectedKeysFor = (snapDate: string, rows: readonly { channel: string; store: string; product_id: string; option_id: string }[]) =>
  rows.flatMap((r) => PRICE_FIELDS.map((f) => detectedKey(snapDate, r, f)));
const readPrice = (v: unknown): number | null => (v === null || v === undefined || !(Number(v) > 0) ? null : Number(v));
type PriceLike = Pick<ListingRow, "channel" | "store" | "product_id" | "option_id" | "list_price" | "sale_price" | "customer_price">;

/**
 * 직전 스냅샷과 이번 스냅샷 → 바뀐 칸 이력 줄(source detected).
 *   - 직전에 없던 상품(새 상품·첫 적재)은 적지 않는다
 *   - 한쪽이 null 이면 바뀐 것이 아니다(못 읽은 것)
 *   - dedup_key 로 같은 날 다시 적재해도 줄이 두 배가 되지 않는다
 */
export function diffSnapshots(prev: readonly PriceLike[], curr: readonly PriceLike[], snapDate: string): ChangeRow[] {
  const before = new Map(prev.map((r) => [listingKey(r), r]));
  const out: ChangeRow[] = [];
  for (const c of curr) {
    const p = before.get(listingKey(c));
    if (!p) continue;
    for (const f of PRICE_FIELDS) {
      // 0원은 「못 읽음」으로 본다(카페24 소비자가 0 · 판매가 0 은 실제 값이 아님). null 과 같이 변경으로 치지 않는다
      const a = readPrice(p[f]);
      const b = readPrice(c[f]);
      if (a === null || b === null || a === b) continue;
      out.push({
        snap_date: snapDate, channel: c.channel, store: c.store, product_id: c.product_id, option_id: c.option_id,
        field: f, before: a, after: b, source: "detected", dedup_key: detectedKey(snapDate, c, f),
      });
    }
  }
  return out;
}

/** 적재 줄을 (판매처, 스토어, 날짜) 묶음으로 가른다. 직전 스냅샷은 묶음마다 따로 찾는다 */
/** 날짜순(같은 날은 판매처·스토어 순). 앞 날짜를 먼저 저장해야 뒤 날짜의 「직전 값」이 된다 */
export function groupForDiff(rows: readonly ListingRow[]): { channel: Channel; store: string; snap_date: string; rows: ListingRow[] }[] {
  const by = new Map<string, { channel: Channel; store: string; snap_date: string; rows: ListingRow[] }>();
  for (const r of rows) {
    const k = `${r.channel}|${r.store}|${r.snap_date}`;
    const g = by.get(k) ?? { channel: r.channel, store: r.store, snap_date: r.snap_date, rows: [] };
    g.rows.push(r);
    by.set(k, g);
  }
  return [...by.values()].sort((a, b) => a.snap_date.localeCompare(b.snap_date) || a.channel.localeCompare(b.channel) || a.store.localeCompare(b.store));
}

// ── 판매처 열 ──
export interface Column { key: string; label: string; channel: string; store: string; sales_type: string | null; snap_date: string | null }
const COLUMN_ORDER: readonly { key: string; label: string }[] = [
  { key: "smartstore:ironpet", label: "스마트스토어" },
  { key: "coupang:seller", label: "쿠팡 판매자배송" },
  { key: "coupang:rocket_growth", label: "쿠팡 로켓그로스" },
  { key: "cafe24:shop1", label: "카페24 아이언펫몰" },
];
/** 열 키. 쿠팡은 업체코드가 하나라 판매 방식으로, 나머지는 스토어로 가른다 */
export function columnKey(r: { channel: string; store: string; sales_type?: string | null }): string {
  if (r.channel === "coupang") return `coupang:${r.sales_type === "rocket_growth" ? "rocket_growth" : "seller"}`;
  return `${r.channel}:${r.store}`;
}
export function columnLabel(key: string): string {
  return COLUMN_ORDER.find((c) => c.key === key)?.label ?? key.replace(":", " ");
}
const columnRank = (key: string) => {
  const i = COLUMN_ORDER.findIndex((c) => c.key === key);
  return i < 0 ? COLUMN_ORDER.length : i;
};
/** 열의 읽은 날이 한국 오늘 기준 하루 넘게 지났거나 없음(모든 열이 같이 멈춰도 보이게 오늘과 비교) */
export const isStaleColumn = (snapDate: string | null, today: string) => !snapDate || snapDate < addDays(today, -1);
export const isOutOfScope = (r: { channel: string; store: string }) => OUT_OF_SCOPE_STORES.includes(`${r.channel}:${r.store}`);
/** 범위 안 줄만. buildBoard 를 안 거치는 계산(수집 누락 경고·열 날짜)에 쓴다. buildBoard 에는 전체를 넘긴다(out_of_scope 를 센다) */
export const inScopeRows = <T extends { channel: string; store: string }>(rows: readonly T[]): T[] => rows.filter((r) => !isOutOfScope(r));

/**
 * 열(판매처 화면)별 최신 날짜의 줄만. 한 판매처 수집이 빠진 날 그 열이 통째로 사라지지 않게 열마다 고른다.
 * 쿠팡은 판매자배송과 로켓그로스가 같은 업체코드(store)라도 수집 조각이 따로라 열 키(columnKey)로 가른다.
 * dates 의 키는 열 키다.
 */
export function latestPerColumn<T extends { channel: string; store: string; sales_type?: string | null; snap_date: string }>(rows: readonly T[]): { rows: T[]; dates: Record<string, string> } {
  const latest = new Map<string, string>();
  for (const r of rows) {
    const k = columnKey(r);
    if ((latest.get(k) ?? "") < r.snap_date) latest.set(k, r.snap_date);
  }
  return { rows: rows.filter((r) => latest.get(columnKey(r)) === r.snap_date), dates: Object.fromEntries(latest) };
}

/**
 * 열마다 「직전 날짜에 있던 상품이 최신 날짜에 안 들어온 수」(판매가를 못 읽어 수집기가 뺐거나 적재에서 건너뛴 줄 등).
 * 적재 응답 skipped 를 따로 저장하지 않아도 화면에서 빠진 것을 알 수 있게(12-03 2차 리뷰)
 */
export function droppedSincePrevious<T extends { channel: string; store: string; sales_type?: string | null; product_id: string; option_id: string; snap_date: string }>(
  rows: readonly T[],
): Record<string, { date: string; prev_date: string; missing: number }> {
  const byCol = new Map<string, Map<string, Set<string>>>();
  for (const r of rows) {
    const col = columnKey(r);
    const dates = byCol.get(col) ?? new Map<string, Set<string>>();
    const keys = dates.get(r.snap_date) ?? new Set<string>();
    keys.add(listingKey(r));
    dates.set(r.snap_date, keys);
    byCol.set(col, dates);
  }
  const out: Record<string, { date: string; prev_date: string; missing: number }> = {};
  byCol.forEach((dates, col) => {
    const sorted = [...dates.keys()].sort();
    if (sorted.length < 2) return;
    const date = sorted[sorted.length - 1];
    const prev = sorted[sorted.length - 2];
    const now = dates.get(date)!;
    const missing = [...dates.get(prev)!].filter((k) => !now.has(k)).length;
    if (missing > 0) out[col] = { date, prev_date: prev, missing };
  });
  return out;
}

/** 상품마다 가장 최근 줄 하나(바뀐 가격 감지의 「직전 값」. 한 판매처 화면이 빠진 날이 있어도 그 상품의 마지막 값과 비교) */
export function latestPerListing<T extends { channel: string; store: string; product_id: string; option_id: string; snap_date: string }>(rows: readonly T[]): T[] {
  const by = new Map<string, T>();
  for (const r of rows) {
    const k = listingKey(r);
    const cur = by.get(k);
    if (!cur || cur.snap_date < r.snap_date) by.set(k, r);
  }
  return [...by.values()];
}

// ── 표 만들기 ──
/** 제품 하나(위킵 SKU) 정보 */
export interface ProductInfo { key: string; sku_no: string | null; brand: InvBrand; supplier: string | null; unit_cost: number | null }

export interface Cell {
  listing: string;
  column: string;
  channel: string;
  store: string;
  sales_type: string | null;
  product_id: string;
  option_id: string;
  product_name: string | null;
  option_name: string | null;
  snap_date: string;
  list_price: number | null;
  sale_price: number;
  customer_price: number | null;
  /** 정상가 대비 판매가 할인율(%, 정수). 정상가가 없거나 판매가 이하가 아니면 null */
  discount_pct: number | null;
  /** 판매가 0원 = 못 읽음(확인 필요). 개당가·마진·비교에서 뺀다 */
  price_unknown: boolean;
  /** 이벤트·샘플가(이름에 「N원딜」처럼 가격이 박혔거나 다른 판매처·정상가의 10% 미만). 대표값·경보·마진에서 뺀다 */
  promo: boolean;
  /** 이름에 맛보기·샘플·이벤트·증정 등이 있음(표시만 「이벤트·샘플?」. 가격 조건이 안 걸리면 비교에 남는다) */
  promo_hint: boolean;
  /** 판매가 ÷ 묶음 수(원, 반올림). 세트·묶음 수 모름·판매가 0원이면 null */
  unit_price: number | null;
  on_sale: boolean;
  status: string | null;
  stock: number | null;
  item_winner: boolean | null;
  auto_pricing: boolean | null;
  url: string | null;
  /** 원가 × 묶음 수 대비 남는 돈(수수료 빼기 전). 원가·묶음 수를 모르면 null */
  margin: number | null;
  margin_pct: number | null;
  /** 판매 상태를 넷으로 묶은 것(원문은 status) */
  state: SaleState;
  /** 이 판매처 열의 대표값(판매 중 최저 개당가, 쿠팡 로켓그로스는 위너 우선). 판매처끼리 비교는 대표값으로만 */
  rep: boolean;
  /** 차이 경보 줄의 대표값만: 최저면 low, 최저보다 기준 이상 비싸면 high. 같은 판매처 안 다른 옵션에는 색을 안 붙인다 */
  flag: "low" | "high" | null;
  /** 대표값이 그 줄 최저 개당가보다 얼마 비싼가(원). 최저·비교 없음이면 null */
  over_min: number | null;
  last_change: ChangeRow | null;
  /** 위킵 매칭관리로 자동 연결된 칸(사람 확인 없이). 근거는 화면 마우스 올림. 사람이 확인한 칸은 없음 */
  auto?: { source: "wekeep"; basis: string[]; summary: string } | null;
}
export type SaleState = "판매 중" | "품절" | "판매 중지" | "승인 반려";
/** 판매처 원문 상태(「승인완료/판매꺼짐/재고0」「SUSPENSION」「진열F/판매F」…) → 넷으로 */
export function saleState(r: { status: string | null; on_sale: boolean | null; stock: number | null }): SaleState {
  const st = String(r.status ?? "");
  if (/반려|reject/i.test(st)) return "승인 반려";
  const soldOut = /품절|재고\s*0|out\s*of\s*stock|outofstock|sold_?out/i.test(st) || (r.stock !== null && r.stock <= 0);
  if (r.on_sale === false) return soldOut ? "품절" : "판매 중지";
  return soldOut ? "품절" : "판매 중";
}
/** 줄 비교 결과. columns = 판매 중 대표값이 있는 판매처 수. 2곳 미만이면 status none(「비교 대상 없음」) */
export interface RowCompare {
  status: "none" | "same" | "diff";
  columns: number;
  cheap_column: string | null;
  dear_column: string | null;
  cheap_unit: number | null;
  dear_unit: number | null;
  diff_won: number | null;
  diff_pct: number | null;
}
export interface BoardRow {
  /** null = 섞음 세트 */
  bundle_qty: number | null;
  cells: Record<string, Cell[]>;
  /** 판매처 대표값 기준 최저·최고 개당가(판매처 2곳 이상일 때만) */
  min_unit: number | null;
  max_unit: number | null;
  spread_pct: number | null;
  alert: boolean;
  compare: RowCompare;
  /** 원가 × 묶음 수 */
  bundle_cost: number | null;
  /** 판매 중 최저 판매가 기준 마진(수수료 빼기 전) */
  margin_min: number | null;
  margin_min_pct: number | null;
  changes: ChangeRow[];
}
export interface BoardGroup {
  product_key: string;
  sku_no: string | null;
  brand: InvBrand;
  supplier: string | null;
  unit_cost: number | null;
  alert: boolean;
  /** 경보 난 줄 중 차이 가장 큰 줄의 묶음 수(머리줄 결론 문장). 경보 없으면 null */
  top_bundle: number | null;
  top_pct: number | null;
  /** 판매 중인 칸이 하나라도 있나(없으면 맨 아래 접힘) */
  live: boolean;
  rows: BoardRow[];
}
export interface UnmatchedListing {
  listing: string;
  column: string;
  channel: string;
  store: string;
  product_id: string;
  option_id: string;
  product_name: string | null;
  option_name: string | null;
  sale_price: number;
  list_price: number | null;
  on_sale: boolean;
  url: string | null;
  brand: string | null;
  /** 연결표에 있지만 확인 안 한 줄이면 그 값 */
  pending: MapRow | null;
  suggested: Suggestion | null;
  /** 브랜드 탭(서버가 정함). null = 못 정함(「전체」 탭에만 보임) */
  tab: TabTarget | null;
}
export interface TabTarget { brand: InvBrand; supplier: string | null }
export interface BoardInput {
  rows: readonly ListingRow[];
  maps: readonly MapRow[];
  products: readonly ProductInfo[];
  changes: readonly ChangeRow[];
  suggest: (row: ListingRow) => Suggestion | null;
  /** 제품 이름 → 브랜드 탭(위킵 SKU 없는 세트 등). 못 정하면 null */
  productTab?: (productKey: string) => TabTarget | null;
  /** 판매처 상품(수집기 brand·상품명) → 브랜드 탭. 못 정하면 null */
  listingTab?: (row: ListingRow) => TabTarget | null;
  /** 위킵 매칭관리 자동 연결(src/lib/price-board-wekeep.ts). 사람이 확인한 listing_map 과 끊은 기록(unlinked)이 이긴다 */
  auto?: (row: ListingRow) => AutoLinkLike | null;
  /** 사람이 「끊기」 한 판매처 상품 키(listingKey). 자동 연결을 되살리지 않는다 */
  unlinked?: ReadonlySet<string>;
}
/** 자동 연결 한 건(price-board-wekeep.ts AutoLink 와 같은 모양. 순환 import 를 피해 여기 둔다) */
export interface AutoLinkLike { product_key: string; sku_no: string | null; bundle_qty: number | null; basis: string[]; summary?: string }
export interface Board {
  columns: Column[];
  groups: BoardGroup[];
  unmatched: UnmatchedListing[];
  out_of_scope: number;
}

const round = (n: number) => Math.round(n);
const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null);

export function discountPct(list: number | null, sale: number): number | null {
  if (list === null || !(list > 0) || sale > list) return null;
  return Math.round(((list - sale) / list) * 100);
}

// ── 이벤트·샘플가 (2026-12-03 실제 카탈로그 모의: 「[100원딜⏰] 너티 굿모닝 퓨레」 100원이 결론 1위 「7,900% 비쌈」을 만듦) ──
const PROMO_WORDS = /100\s*원\s*딜|\d+\s*원\s*딜|맛보기|샘플|이벤트|프로모션|증정|체험|사은품/;
/** 이름만 보고 이벤트·샘플 상품인지 */
export const isPromoName = (text: string | null | undefined): boolean => PROMO_WORDS.test(String(text ?? ""));
/** 다른 판매처 판매 중 개당가·자기 정상가의 이 비율 미만이면 이벤트·샘플가로 본다 */
export const PROMO_PRICE_RATIO = 0.1;
/** 줄 안 칸들에 이벤트·샘플가 표시(새 칸들, 원본 불변) */
/** 이름에 가격이 박힌 이벤트(「100원딜」). 이름만으로 이벤트가로 본다 */
const PRICE_IN_NAME = /\d+\s*원\s*딜/;
/**
 * 이벤트·샘플가 표시. 이름 낱말(맛보기·이벤트·증정…)만으로는 promo_hint(「이벤트·샘플?」)만 붙이고 비교에 남긴다
 * (너티 맛보기 세트·고네이티브 40g 맛보기는 정가 상품, 12-03 2차 리뷰). 비교에서 빼는 것(promo)은 가격 조건(10% 미만)이 걸리거나
 * 이름에 「N원딜」처럼 가격이 박힌 경우만. 기준값은 이름 낱말이 없는 다른 판매처 칸으로 잡는다.
 */
export function markPromo(cells: readonly Cell[]): Cell[] {
  const byName = cells.map((c) => isPromoName(`${c.product_name ?? ""} ${c.option_name ?? ""}`));
  return cells.map((c, i) => {
    const text = `${c.product_name ?? ""} ${c.option_name ?? ""}`;
    const hinted = byName[i] ? { ...c, promo_hint: true } : c;
    if (PRICE_IN_NAME.test(text)) return { ...hinted, promo: true, margin: null, margin_pct: null };
    if (c.price_unknown) return hinted;
    const others = cells.filter((o, j) => o.column !== c.column && !byName[j] && o.on_sale && !o.price_unknown && o.unit_price !== null);
    const ref = others.length ? Math.max(...others.map((o) => o.unit_price!)) : null;
    const lowVsOthers = ref !== null && c.unit_price !== null && c.unit_price < ref * PROMO_PRICE_RATIO;
    const lowVsList = c.list_price !== null && c.list_price > 0 && c.sale_price < c.list_price * PROMO_PRICE_RATIO;
    return lowVsOthers || lowVsList ? { ...hinted, promo: true, margin: null, margin_pct: null } : hinted;
  });
}

/** 판매처 열 하나의 대표 칸: 판매 중·가격 앎·개당가 있음 중 최저. 쿠팡 로켓그로스는 위너인 칸이 있으면 그중에서 */
export function columnRep(cells: readonly Cell[]): Cell | null {
  // 화면 상태가 「판매 중」인 칸만(판매처가 판매 중이라도 재고 0 이면 「품절」이라 대표값·경보에 안 넣는다, 12-03 2차 리뷰)
  const live = cells.filter((c) => c.on_sale && c.state === "판매 중" && !c.price_unknown && !c.promo && c.unit_price !== null && c.unit_price > 0);
  if (!live.length) return null;
  const winners = live.filter((c) => c.item_winner === true);
  const pool = winners.length && live[0].column === "coupang:rocket_growth" ? winners : live;
  return pool.reduce((m, c) => (c.unit_price! < m.unit_price! ? c : m));
}

/**
 * 한 줄 요약: 판매처마다 대표값 하나(columnRep)로만 비교한다. 같은 판매처 안 옵션끼리(정상 ↔ 옛 상품) 차이는 경보·색이 아니다.
 * 판매처 2곳 미만이면 비교 없음. 경보와 칸 색은 같은 기준(반올림 전 값, 최저 × (1 + 기준%) 이상)
 */
export function summarizeRow(cells: readonly Cell[], threshold = SPREAD_ALERT_PCT): {
  min: number | null; max: number | null; spread: number | null; alert: boolean; flags: Map<Cell, "low" | "high">; reps: Set<Cell>; compare: RowCompare;
} {
  const byCol = new Map<string, Cell[]>();
  for (const c of cells) byCol.set(c.column, [...(byCol.get(c.column) ?? []), c]);
  const reps = [...byCol.values()].map(columnRep).filter((c): c is Cell => !!c);
  const flags = new Map<Cell, "low" | "high">();
  const none: RowCompare = { status: "none", columns: reps.length, cheap_column: null, dear_column: null, cheap_unit: null, dear_unit: null, diff_won: null, diff_pct: null };
  if (reps.length < 2) return { min: null, max: null, spread: null, alert: false, flags, reps: new Set(reps), compare: none };
  const cheap = reps.reduce((m, c) => (c.unit_price! < m.unit_price! ? c : m));
  const dear = reps.reduce((m, c) => (c.unit_price! > m.unit_price! ? c : m));
  const min = cheap.unit_price!;
  const max = dear.unit_price!;
  const spread = pct(max, min);
  const alert = max >= min * (1 + threshold / 100);
  if (alert) {
    // 최저가 동률이면 둘 다 최저
    for (const c of reps) if (c.unit_price === min) flags.set(c, "low");
    for (const c of reps) if (c.unit_price! >= min * (1 + threshold / 100)) flags.set(c, "high");
  }
  return {
    min, max, spread, alert, flags, reps: new Set(reps),
    compare: { status: max === min ? "same" : "diff", columns: reps.length, cheap_column: cheap.column, dear_column: dear.column, cheap_unit: min, dear_unit: max, diff_won: max - min, diff_pct: spread },
  };
}

/** 스냅샷 + 연결표 + 제품 정보 → 제품 묶음 표 */
export function buildBoard(input: BoardInput): Board {
  const mapBy = new Map(input.maps.map((m) => [listingKey(m), m]));
  const productBy = new Map(input.products.map((p) => [p.key, p]));
  const productBySku = new Map(input.products.filter((p) => p.sku_no).map((p) => [p.sku_no!, p]));
  const lastChange = new Map<string, ChangeRow>();
  const changesBy = new Map<string, ChangeRow[]>();
  for (const c of [...input.changes].sort(changeOrder)) {
    const k = listingKey(c);
    if (!lastChange.has(k)) lastChange.set(k, c);
    changesBy.set(k, [...(changesBy.get(k) ?? []), c]);
  }
  // 네 열은 늘 그린다(수집이 빠진 열은 snap_date null = 화면 「수집 없음」)
  const columns = new Map<string, Column>(COLUMN_ORDER.map((c) => {
    const [channel, store] = c.key.split(":");
    return [c.key, { key: c.key, label: c.label, channel, store: channel === "coupang" ? "" : store, sales_type: channel === "coupang" ? store : null, snap_date: null }];
  }));
  const groups = new Map<string, { info: ProductInfo; rows: Map<string, { bundle: number | null; cells: Cell[]; keys: string[] }> }>();
  const unmatched: UnmatchedListing[] = [];
  let outOfScope = 0;

  for (const r of input.rows) {
    if (isOutOfScope(r)) { outOfScope += 1; continue; }
    const col = columnKey(r);
    if (!columns.has(col)) columns.set(col, { key: col, label: columnLabel(col), channel: r.channel, store: r.store, sales_type: r.channel === "coupang" ? r.sales_type : null, snap_date: r.snap_date });
    const colInfo = columns.get(col)!;
    if (colInfo.snap_date === null || colInfo.snap_date < r.snap_date) colInfo.snap_date = r.snap_date;
    const key = listingKey(r);
    const human = mapBy.get(key);
    // 사람이 확인한 연결 > 끊은 기록 > 위킵 자동 연결
    const autoLink = human?.confirmed || input.unlinked?.has(key) ? null : input.auto?.(r) ?? null;
    const m: MapRow | undefined = human?.confirmed ? human
      : autoLink ? { channel: r.channel, store: r.store, product_id: r.product_id, option_id: r.option_id, product_key: autoLink.product_key, sku_no: autoLink.sku_no, bundle_qty: autoLink.bundle_qty, confirmed: true }
      : human;
    if (!m || !m.confirmed) {
      const sug = input.suggest(r);
      unmatched.push({
        listing: key, column: col, channel: r.channel, store: r.store, product_id: r.product_id, option_id: r.option_id,
        product_name: r.product_name, option_name: r.option_name, sale_price: r.sale_price, list_price: r.list_price,
        on_sale: r.on_sale !== false, url: r.url, brand: r.brand, pending: m ?? null, suggested: sug,
        tab: (sug && input.productTab?.(sug.product_key)) || input.listingTab?.(r) || null,
      });
      continue;
    }
    const fallbackTab = input.productTab?.(m.product_key) ?? input.listingTab?.(r) ?? { brand: brandGuess(r.brand), supplier: null };
    const info = (m.sku_no && productBySku.get(m.sku_no)) || productBy.get(m.product_key)
      || { key: m.product_key, sku_no: m.sku_no, brand: fallbackTab.brand, supplier: fallbackTab.supplier, unit_cost: null };
    const gk = info.key;
    const g = groups.get(gk) ?? { info, rows: new Map() };
    groups.set(gk, g);
    const bundle = m.bundle_qty ?? null;
    const rk = bundle === null ? "set" : String(bundle);
    const row = g.rows.get(rk) ?? { bundle, cells: [], keys: [] };
    g.rows.set(rk, row);
    const unknownPrice = !(r.sale_price > 0);
    const unit = bundle && !unknownPrice ? round(r.sale_price / bundle) : null;
    const cost = bundle && info.unit_cost !== null ? info.unit_cost * bundle : null;
    const margin = cost !== null && !unknownPrice ? r.sale_price - cost : null;
    row.keys.push(key);
    row.cells.push({
      listing: key, column: col, channel: r.channel, store: r.store, sales_type: r.sales_type, product_id: r.product_id, option_id: r.option_id,
      product_name: r.product_name, option_name: r.option_name, snap_date: r.snap_date,
      list_price: r.list_price, sale_price: r.sale_price, customer_price: r.customer_price, discount_pct: discountPct(r.list_price, r.sale_price),
      price_unknown: unknownPrice, promo: false, promo_hint: false, unit_price: unit, on_sale: r.on_sale !== false, status: r.status, stock: r.stock, item_winner: r.item_winner, auto_pricing: r.auto_pricing, url: r.url,
      margin, margin_pct: margin !== null && r.sale_price > 0 ? Math.round((margin / r.sale_price) * 1000) / 10 : null,
      state: saleState(r), rep: false, flag: null, over_min: null, last_change: lastChange.get(key) ?? null,
      auto: autoLink ? { source: "wekeep", basis: autoLink.basis, summary: autoLink.summary ?? autoLink.product_key } : null,
    });
  }

  const outGroups: BoardGroup[] = [...groups.values()].map(({ info, rows }) => {
    const built: BoardRow[] = [...rows.values()]
      .sort((a, b) => (a.bundle ?? Infinity) - (b.bundle ?? Infinity))
      .map((row) => {
        const marked = markPromo(row.cells);
        const s = summarizeRow(marked);
        const cells: Record<string, Cell[]> = {};
        for (const c of marked) {
          const isRep = s.reps.has(c);
          const flag = s.flags.get(c) ?? null;
          const withFlag = { ...c, rep: isRep, flag, over_min: isRep && s.min !== null && flag === "high" ? c.unit_price! - s.min : null };
          cells[c.column] = [...(cells[c.column] ?? []), withFlag].sort(cellOrder);
        }
        const bundleCost = row.bundle && info.unit_cost !== null ? info.unit_cost * row.bundle : null;
        // 마진은 판매처 대표값(판매 중 최저, 이벤트·샘플가 제외) 중 최저 판매가 기준
        const liveSale = [...s.reps].map((c) => c.sale_price);
        const minSale = liveSale.length ? Math.min(...liveSale) : null;
        const marginMin = bundleCost !== null && minSale !== null ? minSale - bundleCost : null;
        return {
          bundle_qty: row.bundle, cells, min_unit: s.min, max_unit: s.max, spread_pct: s.spread, alert: s.alert, compare: s.compare, bundle_cost: bundleCost,
          margin_min: marginMin, margin_min_pct: marginMin !== null && minSale ? Math.round((marginMin / minSale) * 1000) / 10 : null,
          changes: row.keys.flatMap((k) => changesBy.get(k) ?? []).sort(changeOrder).slice(0, 50),
        };
      });
    const top = built.filter((r) => r.alert).sort((a, b) => (b.spread_pct ?? 0) - (a.spread_pct ?? 0))[0] ?? null;
    return {
      product_key: info.key, sku_no: info.sku_no, brand: info.brand, supplier: info.supplier, unit_cost: info.unit_cost,
      alert: !!top, top_bundle: top?.bundle_qty ?? null, top_pct: top?.spread_pct ?? null,
      live: built.some((r) => Object.values(r.cells).flat().some((c) => c.on_sale)), rows: built,
    };
  }).sort(groupOrder);

  return {
    columns: [...columns.values()].sort((a, b) => columnRank(a.key) - columnRank(b.key) || (a.key < b.key ? -1 : 1)),
    groups: outGroups,
    unmatched: unmatched.sort((a, b) => columnRank(a.column) - columnRank(b.column) || String(a.product_name).localeCompare(String(b.product_name), "ko") || (a.listing < b.listing ? -1 : 1)),
    out_of_scope: outOfScope,
  };
}

const BRAND_RANK: Record<InvBrand, number> = { nutty: 0, saip: 1, ironpet: 2, other: 3 };
/** 경보 제품(차이 큰 순) → 판매 중인 제품 → 판매 중인 칸이 하나도 없는 제품. 같은 단계 안은 브랜드·공급처·이름 순 */
const groupOrder = (a: BoardGroup, b: BoardGroup) =>
  Number(b.alert) - Number(a.alert) || (b.top_pct ?? 0) - (a.top_pct ?? 0) || Number(b.live) - Number(a.live) ||
  BRAND_RANK[a.brand] - BRAND_RANK[b.brand] || String(a.supplier ?? "").localeCompare(String(b.supplier ?? ""), "ko") || a.product_key.localeCompare(b.product_key, "ko");
/** 판매 중 칸 먼저, 그다음 개당가 낮은 순 */
/** 0원·가격 모름·이벤트가 칸은 맨 뒤 */
const cellOrder = (a: Cell, b: Cell) => Number(a.price_unknown || a.promo) - Number(b.price_unknown || b.promo) || Number(b.on_sale) - Number(a.on_sale)
  || a.sale_price - b.sale_price || (a.listing < b.listing ? -1 : 1);
/** 최근 것 먼저 */
const changeOrder = (a: ChangeRow, b: ChangeRow) =>
  (b.snap_date ?? "").localeCompare(a.snap_date ?? "") || String(b.detected_at ?? "").localeCompare(String(a.detected_at ?? "")) || (b.id ?? 0) - (a.id ?? 0);

// ── 결론 문장 ──
/** 마지막 글자 받침에 맞는 이/가(「아이언펫몰이」「쿠팡 로켓그로스가」). 한글이 아니면 「가」 */
export function josaIGa(word: string): string {
  const ch = word.trim().slice(-1);
  const code = ch.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return "가";
  return code % 28 === 0 ? "가" : "이";
}
export const bundleLabel = (b: number | null) => (b === null ? "세트" : `×${b}`);
export const pctLabel = (n: number | null | undefined) => (n === null || n === undefined ? "-" : `${n.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`);
const wonText = (n: number | null) => (n === null ? "-" : Math.round(n).toLocaleString("ko-KR"));
/** 줄 하나의 비교 결론. 비교 대상이 없으면 null */
export function rowSentence(row: Pick<BoardRow, "bundle_qty" | "compare">, label: (key: string) => string): string | null {
  const c = row.compare;
  if (c.status === "none") return null;
  if (c.status === "same") return `${bundleLabel(row.bundle_qty)} 판매처끼리 개당가 같음`;
  const dear = label(c.dear_column!);
  return `${bundleLabel(row.bundle_qty)} ${dear}${josaIGa(dear)} ${label(c.cheap_column!)}보다 개당 ${wonText(c.diff_won)}원(${pctLabel(c.diff_pct)}) 비쌈`;
}

/** 경보 없는 제품 머리줄 문구: 판매처 2곳 이상 비교한 줄이 하나라도 있으면 「판매처 차이 없음」, 없으면 「한 곳에서만 판매(비교 대상 없음)」 */
export function quietHeadline(g: Pick<BoardGroup, "rows">): string {
  return g.rows.some((r) => r.compare.status !== "none") ? "판매처 차이 없음" : "한 곳에서만 판매(비교 대상 없음)";
}

/** 수집기가 보낸 brand 글자 → 재고 화면 브랜드 */
export function brandGuess(brand: string | null | undefined): InvBrand {
  const b = String(brand ?? "").trim();
  if (b === "너티" || b === "nutty") return "nutty";
  if (b === "아이언펫" || b === "ironpet") return "ironpet";
  if (b === "사입" || b === "saip") return "saip";
  return "other";
}

// ── 연결 쓰기 검사 (POST /api/price-board/map) ──
export const MAP_MAX_ITEMS = 300;
export interface MapItem {
  channel: Channel;
  store: string;
  product_id: string;
  option_id: string;
  remove: boolean;
  product_key: string | null;
  sku_no: string | null;
  bundle_qty: number | null;
  note: string | null;
}
export function validateMapItems(body: unknown): Validated<MapItem[]> {
  if (!isObj(body) || !Array.isArray(body.items)) return { ok: false, error: "본문은 { items: [...] }", details: [] };
  if (body.items.length === 0) return { ok: false, error: "items 가 비었습니다", details: [] };
  if (body.items.length > MAP_MAX_ITEMS) return { ok: false, error: `한 번에 ${MAP_MAX_ITEMS}개까지`, details: [] };
  const out: MapItem[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  body.items.forEach((raw, i) => {
    const fail = (why: string) => errors.push(`${i}번: ${why}`);
    if (!isObj(raw)) return fail("객체가 아님");
    if (!CHANNELS.includes(raw.channel as Channel)) return fail("channel 이 틀림");
    const store = idText(raw.store);
    const product_id = idText(raw.product_id);
    const option_id = raw.option_id === "" || raw.option_id === null || raw.option_id === undefined ? "" : idText(raw.option_id);
    if (!store || !product_id || option_id === null) return fail("store·product_id·option_id 가 틀림");
    if (isOutOfScope({ channel: raw.channel as string, store })) return fail("범위 밖 스토어(밸런스랩·안 쓰는 카페24 3번 몰)");
    const key = listingKey({ channel: raw.channel as string, store, product_id, option_id });
    if (seen.has(key)) return fail("같은 상품이 두 번");
    seen.add(key);
    if (raw.remove === true) {
      out.push({ channel: raw.channel as Channel, store, product_id, option_id, remove: true, product_key: null, sku_no: null, bundle_qty: null, note: null });
      return;
    }
    const product_key = typeof raw.product_key === "string" ? raw.product_key.replace(/\s+/g, " ").trim() : "";
    if (!product_key || product_key.length > 80) return fail("product_key 는 1~80자");
    const bundle = optInt(raw.bundle_qty, 1, 999);
    if (bundle === undefined) return fail("bundle_qty 는 1~999 정수 또는 null(세트)");
    const sku = raw.sku_no === null || raw.sku_no === undefined || raw.sku_no === "" ? null : idText(raw.sku_no);
    if (sku === null && raw.sku_no !== null && raw.sku_no !== undefined && raw.sku_no !== "") return fail("sku_no 가 틀림");
    const note = optText(raw.note);
    if (note === undefined) return fail("note 는 문자열");
    out.push({ channel: raw.channel as Channel, store, product_id, option_id, remove: false, product_key, sku_no: sku, bundle_qty: bundle, note: note ? note.slice(0, 200) : null });
  });
  if (errors.length) return { ok: false, error: `잘못된 항목 ${errors.length}개`, details: errors.slice(0, 20) };
  return { ok: true, value: out };
}

/** 확인 버튼 「확신 높음 모두」에 들어갈 제안들 */
export const isBulkConfirmable = (u: Pick<UnmatchedListing, "suggested">): boolean => !!u.suggested && u.suggested.confidence === ("high" satisfies Confidence);
