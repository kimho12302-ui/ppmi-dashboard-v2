// 「가격」 보기: 위킵 매칭관리 표로 판매처 상품 자동 연결 (2026-12-04). 순수 함수만(화면·API·시험이 같이 쓴다. 상대 경로 import 만).
//
// ★ 김호 12-04: 「위킵하고 스마트스토어하고 같은 관리코드인데 직접 확인할 필요가 있는지」.
//   위킵 매칭관리(판매처 상품 → 위킵 SKU × 수량)는 위킵·우리가 주문 출고용으로 이미 확정한 연결이다.
//   그래서 가격 줄이 최신 위킵 매칭 스냅샷과 **상품 번호와 지금 이름(+옵션)이 같거나, 이름+옵션이 정확히** 같으면 사람 확인 없이 연결로 친다.
//   그 밖(번호만 같고 이름이 옛 이름, 옵션별로 갈림, 수량 모름, 제품 목록에 없는 SKU, 쿠팡 RG 매칭표와 다름, 구성을 못 정한 세트,
//   스냅샷이 7일 넘음)은 자동 연결하지 않고 「연결 확인 필요」 제안으로 둔다. 비슷한 이름(낱말 겹침)으로는 절대 자동 연결하지 않는다.
//
// 자동 연결은 listing_map 에 쓰지 않고 읽을 때 계산한다(정본은 위킵 스냅샷 raw_wekeep_sku_mapping).
//   위킵에서 매칭을 고치면 다음 날 스냅샷으로 저절로 따라가고, 사람이 확인한 listing_map 과 섞이지 않는다.
// 우선순위: 사람이 확인한 listing_map > 사람이 「연결 풀기」 한 기록(listing_unlink, 자동 연결을 되살리지 않음) > 위킵 자동 연결 > 제안.
//
// 맞추는 순서(먼저 걸린 층만 쓴다)
//   1. 같은 판매처 상품 번호(숫자·코드만. 위킵의 NS ID(NS1x…)는 가격 줄에 없는 번호라 이 층에 안 쓰이고 2층 이름으로만 맞는다)
//      스마트스토어: 위킵 channel_product_no = 가격 줄 url 의 products/{채널상품번호} 또는 product_id(원상품번호)
//      쿠팡:        channel_product_no = product_id(sellerProductId) 이고 옵션명이 같음(낱말 순서 무시)
//      카페24:      channel_product_no(P00000xx) = option_id 앞 8자 이고 옵션명이 같음(둘 다 빈 것 포함)
//      ★ 번호가 같아도 위킵 줄 이름이 가격 줄의 지금 이름과 하나도 같지 않으면 자동 연결하지 않는다(12-04 리뷰 H1:
//        카페24가 상품 번호를 다른 상품에 다시 쓴 일, 설날 세트 ↔ 크리스마스 세트). 확신 높음 제안으로 내린다
//   2. 같은 판매처 이름: 상품명 + 옵션명이 공백 무시 정확히 같음(위킵 이름은 주문에 찍힌 이름이라 일부만 맞는다)
//   3. 판매처 구분이 없는 「사입형B2C」「B2C」 매칭: 이름 정확 일치일 때만(「상품명 / 옵션명」 한 칸 형태도 본다)
import type { CatalogItem, ListingLike, RgMapLike, Suggestion } from "./price-board-match";
import { extractBundle, optionKey, setKey } from "./price-board-match";
import { productKey, type ComponentRow } from "./product-components";
import { addDays } from "./inventory";

export const WEKEEP_MAP_TABLE = "raw_wekeep_sku_mapping";
export const UNLINK_TABLE = "listing_unlink";
/** 위킵 매칭 스냅샷이 이보다 오래되면 화면에 한 줄 알림(자동 연결은 그대로 쓴다) */
export const WEKEEP_STALE_DAYS = 3;
/** 이보다 오래되면 자동 연결을 끄고 제안으로만(12-04 리뷰 M5) */
export const WEKEEP_AUTO_OFF_DAYS = 7;
export const WEKEEP_MAX_ROWS = 5000;

export interface WekeepSku { sku_no: string; qty: number | null }
/** raw_wekeep_sku_mapping 한 줄(맞추기에 쓰는 칸) */
export interface WekeepMapRow {
  mapping_no: string;
  sale_channel_name: string;
  channel_product_no: string | null;
  channel_product_name: string;
  channel_option_name: string;
  legacy_option_no?: string | null;
  wekeep_product_name: string | null;
  skus: WekeepSku[];
  qty_ok: boolean;
}

export type WekeepChannel = "smartstore" | "coupang" | "cafe24" | "any";
/** 위킵 판매처 이름 → 가격판 판매처. 판매처 구분 없는 B2C 묶음은 any. 모르는 판매처는 null(쓰지 않음) */
export function wekeepChannel(name: string): WekeepChannel | null {
  const n = String(name ?? "");
  if (/스토어팜|스마트스토어/.test(n)) return "smartstore";
  if (/쿠팡/.test(n)) return "coupang";
  if (/카페24/.test(n)) return "cafe24";
  if (/B2C/i.test(n)) return "any";
  return null;
}

/** 이름 비교 키: 공백 전부 무시, 소문자 */
export const nameKey = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, "").toLowerCase();

export interface WekeepIndex {
  byNo: Map<string, WekeepMapRow[]>;
  byName: Map<string, WekeepMapRow[]>;
  size: number;
}
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => m.set(k, [...(m.get(k) ?? []), v]);
/** 판매처|번호 · 판매처|이름|옵션 으로 찾기 표 */
export function buildWekeepIndex(rows: readonly WekeepMapRow[]): WekeepIndex {
  const byNo = new Map<string, WekeepMapRow[]>();
  const byName = new Map<string, WekeepMapRow[]>();
  for (const r of rows) {
    const ch = wekeepChannel(r.sale_channel_name);
    if (!ch) continue;
    const no = String(r.channel_product_no ?? "").trim();
    if (no && ch !== "any") push(byNo, `${ch}|${no}`, r);
    push(byName, `${ch}|${nameKey(r.channel_product_name)}|${nameKey(r.channel_option_name)}`, r);
  }
  return { byNo, byName, size: rows.length };
}

export interface AutoLink {
  product_key: string;
  sku_no: string | null;
  /** null = 섞음 세트 */
  bundle_qty: number | null;
  mapping_nos: string[];
  /** 화면 마우스 올림: 일치 방식, 위킵에 등록된 이름 = 제품 × 개수 */
  basis: string[];
  /** 한 줄 요약 「위킵 제품 × 몇 개」 */
  summary: string;
}
export type WekeepMatch = { kind: "auto"; link: AutoLink } | { kind: "suggest"; suggestion: Suggestion } | null;

export interface WekeepContext {
  index: WekeepIndex;
  catalog: readonly CatalogItem[];
  components: readonly ComponentRow[];
  rgMap?: readonly RgMapLike[];
  /** 그 판매처 상품 번호에 있는 서로 다른 옵션명 수(productOptionCounts). 없으면 옵션명이 다른 쿠팡 줄은 번호로 안 본다 */
  optionCount?: (l: ListingLike) => number;
  /** 같은 상품의 다른 옵션(쿠팡 판매자배송 ↔ 로켓그로스) RG 매칭표를 찾을 가격 줄들 */
  siblings?: readonly ListingLike[];
  /** 자동 연결을 끈 이유(스냅샷 7일 넘음 등). 있으면 맞는 줄도 제안으로만 */
  autoOff?: string | null;
}

/** 가격 줄들 → (판매처, 상품 번호)마다 서로 다른 옵션명 수를 돌려주는 함수(쿠팡 판매자배송·로켓그로스는 같은 옵션명이면 하나로 센다) */
export function productOptionCounts(rows: readonly ListingLike[]): (l: ListingLike) => number {
  const by = new Map<string, Set<string>>();
  for (const r of rows) {
    const k = `${r.channel}|${r.store}|${r.product_id}`;
    by.set(k, (by.get(k) ?? new Set<string>()).add(optionKey(r.option_name)));
  }
  return (l) => by.get(`${l.channel}|${l.store}|${l.product_id}`)?.size ?? 0;
}

type Listing = ListingLike & { url?: string | null };
/** 스마트스토어 가격 줄 url 의 채널상품번호 */
const smartstoreChannelNo = (url: string | null | undefined) => String(url ?? "").match(/\/products\/(\d+)/)?.[1] ?? null;
/** 카페24 variant 코드(P00000DW000A)의 상품코드(P00000DW) */
const cafe24Code = (optionId: string) => (/^P[0-9A-Z]{7}/.test(optionId) ? optionId.slice(0, 8) : null);

type Method = "number" | "name";
interface Found {
  rows: WekeepMapRow[];
  method: Method;
  /** 번호만 같고 위킵 이름이 지금 이름과 다름(H1) */
  oldName: boolean;
  /** 쿠팡: 번호는 같은데 옵션명이 바뀜(그 상품 옵션이 하나뿐) */
  optionRenamed: boolean;
}

/** 가격 줄에 맞는 위킵 매칭 줄들. 없으면 null */
function findRows(l: Listing, ctx: WekeepContext): Found | null {
  const idx = ctx.index;
  const optKey = nameKey(l.option_name);
  const name = nameKey(l.product_name);
  // 1. 번호
  let byNo: WekeepMapRow[] = [];
  let optionRenamed = false;
  if (l.channel === "smartstore") {
    const nos = [smartstoreChannelNo(l.url), l.product_id].filter((x): x is string => !!x);
    byNo = [...new Set(nos)].flatMap((n) => idx.byNo.get(`smartstore|${n}`) ?? []);
    // 가격 줄에 옵션이 있으면 옵션까지 같아야 한다(지금 스마트스토어 수집은 상품 단위라 옵션이 비어 있다)
    if (optKey) byNo = byNo.filter((r) => nameKey(r.channel_option_name) === optKey);
  } else if (l.channel === "coupang") {
    const all = idx.byNo.get(`coupang|${l.product_id}`) ?? [];
    byNo = all.filter((r) => optionKey(r.channel_option_name) === optionKey(l.option_name));
    // 옵션명이 바뀐 상품(위킵 「160g 3개 고구마」 ↔ 쿠팡 지금 「24개 고구마 20g」, 12-04 실측): 그 상품 번호에 판매처 옵션이 하나뿐이면 후보로만
    if (!byNo.length && all.length && ctx.optionCount?.(l) === 1) { byNo = all; optionRenamed = true; }
  } else if (l.channel === "cafe24") {
    const code = cafe24Code(l.option_id);
    byNo = code ? (idx.byNo.get(`cafe24|${code}`) ?? []).filter((r) => nameKey(r.channel_option_name) === optKey) : [];
  }
  if (byNo.length) {
    // 지금 이름과 같은 위킵 줄만 쓴다(예전 이름 「[1+1] …」 수량 2 가 섞이는 것, 번호를 다른 상품에 다시 쓴 것을 막음)
    const named = byNo.filter((r) => nameKey(r.channel_product_name) === name);
    return named.length ? { rows: named, method: "number", oldName: false, optionRenamed } : { rows: byNo, method: "number", oldName: true, optionRenamed };
  }
  if (!name) return null;
  // 2. 같은 판매처 이름 + 옵션
  const same = idx.byName.get(`${l.channel}|${name}|${optKey}`) ?? [];
  if (same.length) return { rows: same, method: "name", oldName: false, optionRenamed: false };
  // 3. 판매처 구분 없는 B2C 묶음(「상품명 / 옵션명」 한 칸 형태 포함)
  const any = [
    ...(idx.byName.get(`any|${name}|${optKey}`) ?? []),
    ...(optKey ? idx.byName.get(`any|${nameKey(`${l.product_name} / ${l.option_name}`)}|`) ?? [] : []),
  ];
  if (any.length) return { rows: [...new Map(any.map((r) => [r.mapping_no, r])).values()], method: "name", oldName: false, optionRenamed: false };
  return null;
}

/** 매칭 줄의 SKU·수량 서명(순서 무관). 수량을 하나라도 모르면 null */
function signature(r: WekeepMapRow): string | null {
  if (!r.qty_ok || !r.skus.length || r.skus.some((s) => !(Number.isInteger(s.qty) && (s.qty as number) > 0))) return null;
  return [...r.skus].map((s) => `${s.sku_no}×${s.qty}`).sort().join("+");
}
const shownName = (r: WekeepMapRow) => `${r.channel_product_name.trim()}${r.channel_option_name.trim() ? ` / ${r.channel_option_name.trim()}` : ""}`;
const METHOD_TEXT: Record<Method, string> = { number: "일치 방식: 상품 번호가 같음", name: "일치 방식: 이름이 같음" };

/** 쿠팡 RG 매칭표: 자기 옵션, 없으면 같은 상품·같은 옵션명 형제 옵션(price-board-match suggestListing 과 같은 찾기) */
function rgRowsFor(l: Listing, ctx: WekeepContext): RgMapLike[] {
  const rg = ctx.rgMap ?? [];
  const own = rg.filter((m) => String(m.vendor_item_id) === l.option_id);
  if (own.length) return own;
  const sib = (ctx.siblings ?? []).find((s) => s.channel === "coupang" && s.store === l.store && s.product_id === l.product_id
    && s.option_id !== l.option_id && optionKey(s.option_name) === optionKey(l.option_name) && rg.some((m) => String(m.vendor_item_id) === s.option_id));
  return sib ? rg.filter((m) => String(m.vendor_item_id) === sib.option_id) : [];
}

/** 3품목 이상 세트: 판매 구성표에 같은 구성(품목·수량)의 판매 상품이 정확히 하나면 그 이름. 아니면 null */
function threePlusSetName(items: readonly { item: CatalogItem; qty: number }[], components: readonly ComponentRow[]): string | null {
  const groups = new Map<string, ComponentRow[]>();
  for (const r of components) groups.set(r.sale_product, [...(groups.get(r.sale_product) ?? []), r]);
  const names = (it: CatalogItem) => new Set([it.key, ...it.names].map((n) => productKey(n)));
  const hits = [...groups].filter(([, rows]) => rows.length === items.length
    && items.every((x) => rows.some((r) => names(x.item).has(productKey(r.component)) && Number(r.qty) === x.qty))).map(([n]) => n);
  return hits.length === 1 ? hits[0] : null;
}

/**
 * 판매처 상품 한 줄 → 위킵 자동 연결, 제안, 또는 null(위킵에 맞는 매칭 없음).
 * 자동 연결 조건: 이름까지 맞은 매칭 줄이 전부 같은 SKU·수량이고, 수량을 다 알고, SKU 가 모두 가격판 제품 목록에 있고,
 * 가격 줄이 상품 단위인데 위킵이 옵션 단위가 아니고, 쿠팡 RG 매칭표와 같고, 세트 이름을 정할 수 있음.
 */
export function matchWekeep(l: Listing, ctx: WekeepContext): WekeepMatch {
  const found = findRows(l, ctx);
  if (!found) return null;
  const { rows, method } = found;
  const first = rows[0];
  const keyOf = (sku: string) => ctx.catalog.find((c) => c.sku_no === sku)?.key ?? `SKU ${sku}`;
  const describe = (r: WekeepMapRow) => `위킵에 등록된 「${shownName(r)}」 = ${r.skus.map((s) => `${keyOf(s.sku_no)} ${s.qty ?? "?"}개`).join(" + ")}${r.skus.length === 1 ? " 묶음" : ""}`;
  const basis = [METHOD_TEXT[method], ...rows.slice(0, 3).map(describe), ...(rows.length > 3 ? [`그 밖 위킵 줄 ${rows.length - 3}개`] : []),
    `위킵 매칭 번호 ${rows.slice(0, 3).map((r) => r.mapping_no).join(", ")}`];
  const suggest = (why: string, over: Partial<Suggestion> = {}): WekeepMatch => {
    const one = first.skus.length === 1 ? ctx.catalog.find((c) => c.sku_no === first.skus[0].sku_no) : null;
    return { kind: "suggest", suggestion: {
      product_key: (one?.key ?? first.wekeep_product_name ?? first.channel_product_name.trim()).slice(0, 80) || "위킵 매칭",
      sku_no: one?.sku_no ?? null, bundle_qty: first.skus.length === 1 ? first.skus[0].qty : null, confidence: "low",
      // 왜 제안인지를 맨 앞에(「연결 확인 필요」 표는 첫 줄만 보인다)
      basis: [why, ...basis], ...over,
    } };
  };
  const sigs = new Set(rows.map(signature));
  if (sigs.has(null)) return suggest("위킵 수량을 못 읽음 → 확인 필요");
  if (sigs.size > 1) return suggest(`맞는 위킵 줄 ${rows.length}개의 제품·개수가 서로 다름(옵션별로 갈림) → 확인 필요`);
  // 가격 줄이 상품 단위(옵션 없음)인데 위킵 줄이 옵션 단위면 옵션 하나를 상품 전체에 붙이지 않는다(층과 무관, 리뷰 M1)
  if (!nameKey(l.option_name) && rows.some((r) => nameKey(r.channel_option_name))) return suggest("판매처 줄은 상품 단위인데 위킵 매칭은 옵션 단위 → 확인 필요");
  const missing = first.skus.filter((s) => !ctx.catalog.some((c) => c.sku_no === s.sku_no));
  if (missing.length) return suggest(`가격판 제품 목록(위킵 매칭표 설정)에 없는 SKU ${missing.map((s) => s.sku_no).join(", ")} → 확인 필요`);
  if (l.channel === "coupang") {
    const rg = rgRowsFor(l, ctx);
    if (rg.length) {
      const rgSig = rg.map((m) => `${m.sku_no}×${Number(m.qty) || 1}`).sort().join("+");
      if (rgSig !== signature(first)) return suggest(`쿠팡 로켓그로스 매칭표(${rgSig})와 위킵(${signature(first)})이 다름 → 확인 필요`);
    }
  }

  const items = first.skus.map((s) => ({ item: ctx.catalog.find((c) => c.sku_no === s.sku_no)!, qty: s.qty as number }));
  let link: AutoLink;
  if (items.length === 1) {
    link = { product_key: items[0].item.key, sku_no: items[0].item.sku_no, bundle_qty: items[0].qty, mapping_nos: rows.map((r) => r.mapping_no), basis,
      summary: `${items[0].item.key} × ${items[0].qty}개` };
  } else {
    const parts = items.map((x) => ({ component: x.item.key, qty: x.qty }));
    // 3품목 이상(선물세트)은 판매 구성표에 같은 구성이 정확히 하나일 때만 그 이름으로(리뷰 M3). 두 품목은 구성으로 이름을 맞춘다
    const name = items.length > 2 ? threePlusSetName(items, ctx.components) : setKey(parts, ctx.components);
    const setText = `여러 품목 → 세트(${parts.map((p) => `${p.component} ${p.qty}개`).join(" + ")})`;
    if (!name) return suggest(`${setText}, 판매 구성표에서 같은 구성의 세트 이름을 하나로 못 정함 → 확인 필요`);
    link = { product_key: name, sku_no: null, bundle_qty: null, mapping_nos: rows.map((r) => r.mapping_no), basis: [...basis, setText],
      summary: parts.map((x) => `${x.component} × ${x.qty}개`).join(" + ") };
  }
  const asSuggestion = (confidence: Suggestion["confidence"], why: string): WekeepMatch =>
    ({ kind: "suggest", suggestion: { product_key: link.product_key, sku_no: link.sku_no, bundle_qty: link.bundle_qty, confidence, basis: [why, ...link.basis] } });

  if (found.optionRenamed) {
    const b = items.length === 1 ? extractBundle(l.product_name ?? "", l.option_name, null, null) : null;
    const agree = !!b && !b.conflict && b.qty === items[0].qty;
    return asSuggestion(agree ? "high" : "low", `판매처 옵션명이 위킵(「${first.channel_option_name.trim()}」)과 달라 번호로만 맞음${agree ? ", 이름의 묶음 표시와 위킵 개수는 같음" : " → 묶음 수 확인 필요"}`);
  }
  if (found.oldName) return asSuggestion("high", `위킵에 옛 이름으로 등록됨: 「${shownName(first)}」 (지금 이름과 달라 자동 연결 안 함)`);
  if (ctx.autoOff) return asSuggestion("medium", ctx.autoOff);
  return { kind: "auto", link };
}

export type WekeepFreshState = "none" | "ok" | "stale" | "off";
/** 스냅샷 날짜 상태(화면이 날짜를 md() 로 붙여 한 줄로 보인다)와 자동 연결을 끈 이유 */
export function wekeepFreshness(snapDate: string | null, today: string, rows: number): { state: WekeepFreshState; autoOff: string | null } {
  if (!snapDate || rows === 0) return { state: "none", autoOff: null };
  if (snapDate < addDays(today, -WEKEEP_AUTO_OFF_DAYS)) return { state: "off", autoOff: `위킵 매칭표가 ${WEKEEP_AUTO_OFF_DAYS}일 넘게 오래돼 자동 연결 안 함` };
  if (snapDate < addDays(today, -WEKEEP_STALE_DAYS)) return { state: "stale", autoOff: null };
  return { state: "ok", autoOff: null };
}

// ── 적재 검사 (POST /api/raw-ingest source wekeep-sku-mapping) ──
export interface WekeepIngestRow extends WekeepMapRow {
  snap_date: string;
  sale_channel_no: string | null;
  legacy_option_no: string | null;
  nsid_yn: boolean | null;
  wekeep_updated: string | null;
  read_at: string | null;
}
type V<T> = { ok: true; value: T } | { ok: false; error: string; details: string[] };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 300): string | null | undefined => {
  if (v === null || v === undefined) return null;
  return typeof v === "string" ? v.slice(0, max) : undefined;
};
/** 한 요청 = 한 날짜 전체. 형식이 틀린 줄이 하나라도 있으면 전부 거절 */
export function validateWekeepMapRows(rows: unknown, today: string): V<WekeepIngestRow[]> {
  if (!Array.isArray(rows)) return { ok: false, error: "rows 가 배열이 아닙니다", details: [] };
  if (rows.length === 0) return { ok: false, error: "rows 가 비었습니다", details: [] };
  if (rows.length > WEKEEP_MAX_ROWS) return { ok: false, error: `한 번에 ${WEKEEP_MAX_ROWS}줄까지`, details: [] };
  const out: WekeepIngestRow[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    const fail = (why: string) => errors.push(`${i}번 줄: ${why}`);
    if (!isObj(r)) return fail("객체가 아님");
    if (typeof r.snap_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.snap_date)) return fail("snap_date 는 YYYY-MM-DD");
    if (r.snap_date > today) return fail(`snap_date ${r.snap_date} 가 오늘(${today})보다 뒤`);
    const mapping_no = typeof r.mapping_no === "string" ? r.mapping_no.trim() : "";
    if (!mapping_no || mapping_no.length > 64) return fail("mapping_no 가 비었음");
    if (seen.has(mapping_no)) return fail("mapping_no 중복");
    seen.add(mapping_no);
    const sale_channel_name = typeof r.sale_channel_name === "string" ? r.sale_channel_name.trim().slice(0, 100) : "";
    if (!sale_channel_name) return fail("sale_channel_name 이 비었음");
    if (!Array.isArray(r.skus) || !r.skus.length || r.skus.length > 50) return fail("skus 는 1~50개 배열");
    const skus: WekeepSku[] = [];
    for (const s of r.skus) {
      if (!isObj(s) || typeof s.sku_no !== "string" || !s.sku_no.trim() || s.sku_no.length > 64) return fail("skus[].sku_no 가 틀림");
      if (s.qty !== null && !(Number.isInteger(s.qty) && (s.qty as number) > 0 && (s.qty as number) < 10000)) return fail("skus[].qty 는 양의 정수 또는 null");
      skus.push({ sku_no: s.sku_no.trim(), qty: s.qty as number | null });
    }
    const fields = { channel_product_no: text(r.channel_product_no, 64), channel_product_name: text(r.channel_product_name), channel_option_name: text(r.channel_option_name),
      legacy_option_no: text(r.legacy_option_no, 64), wekeep_product_name: text(r.wekeep_product_name), sale_channel_no: text(r.sale_channel_no, 64),
      wekeep_updated: text(r.wekeep_updated, 32), read_at: text(r.read_at, 40) };
    const bad = Object.entries(fields).find(([, v]) => v === undefined);
    if (bad) return fail(`${bad[0]} 는 문자열 또는 null`);
    if (typeof r.qty_ok !== "boolean") return fail("qty_ok 는 true/false");
    if (r.nsid_yn !== null && r.nsid_yn !== undefined && typeof r.nsid_yn !== "boolean") return fail("nsid_yn 은 true/false/null");
    out.push({
      snap_date: r.snap_date, mapping_no, sale_channel_name, skus, qty_ok: r.qty_ok, nsid_yn: (r.nsid_yn as boolean | undefined) ?? null,
      channel_product_no: fields.channel_product_no ? fields.channel_product_no.trim() || null : null,
      channel_product_name: fields.channel_product_name ?? "", channel_option_name: fields.channel_option_name ?? "",
      legacy_option_no: fields.legacy_option_no ?? null, wekeep_product_name: fields.wekeep_product_name ?? null,
      sale_channel_no: fields.sale_channel_no ?? null, wekeep_updated: fields.wekeep_updated ?? null, read_at: fields.read_at ?? null,
    });
  });
  if (errors.length) return { ok: false, error: `잘못된 줄 ${errors.length}개`, details: errors.slice(0, 20) };
  const dates = new Set(out.map((r) => r.snap_date));
  if (dates.size !== 1) return { ok: false, error: `한 요청에 날짜 하나만(받은 날짜 ${[...dates].join(", ")})`, details: [] };
  return { ok: true, value: out };
}
