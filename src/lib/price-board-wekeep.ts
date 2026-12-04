// 「가격」 보기: 위킵 매칭관리 표로 판매처 상품 자동 연결 (2026-12-04). 순수 함수만(화면·API·시험이 같이 쓴다. 상대 경로 import 만).
//
// ★ 김호 12-04: 「위킵하고 스마트스토어하고 같은 관리코드인데 직접 확인할 필요가 있는지」.
//   위킵 매칭관리(판매처 상품 → 위킵 SKU × 수량)는 위킵·우리가 주문 출고용으로 이미 확정한 연결이다.
//   그래서 가격 줄이 최신 위킵 매칭 스냅샷과 **번호 또는 이름+옵션이 정확히** 맞으면 사람 확인 없이 연결로 친다.
//   맞는 것이 없거나, 맞는 매칭끼리 SKU·수량이 다르거나, 수량을 못 읽었거나, SKU 가 가격판 제품 목록(wekeep_sku_map)에 없으면
//   자동 연결하지 않고 「연결 확인 필요」 제안으로 둔다. 비슷한 이름(낱말 겹침)으로는 절대 자동 연결하지 않는다.
//
// 자동 연결은 listing_map 에 쓰지 않고 읽을 때 계산한다(정본은 위킵 스냅샷 raw_wekeep_sku_mapping).
//   위킵에서 매칭을 고치면 다음 날 스냅샷으로 저절로 따라가고, 사람이 확인한 listing_map 과 섞이지 않는다.
// 우선순위: 사람이 확인한 listing_map > 사람이 「끊기」 한 기록(listing_unlink, 자동 연결을 되살리지 않음) > 위킵 자동 연결 > 제안.
//
// 맞추는 순서(먼저 걸린 층만 쓴다)
//   1. 같은 판매처 번호
//      스마트스토어: 위킵 channel_product_no(채널상품번호 또는 NS ID) = 가격 줄 url 의 products/{채널상품번호} 또는 product_id(원상품번호)
//                    가격 줄은 상품 단위(옵션 없음)라 그 번호의 위킵 매칭이 옵션별로 갈리면(SKU·수량이 다르면) 제안으로
//      쿠팡:        channel_product_no = product_id(sellerProductId) 이고 옵션명이 같음(낱말 순서 무시)
//      카페24:      channel_product_no(P00000xx) = option_id 앞 8자 이고 옵션명이 같음(둘 다 빈 것 포함)
//   2. 같은 판매처 이름: 상품명 + 옵션명이 공백 무시 정확히 같음(위킵 이름은 주문에 찍힌 이름이라 일부만 맞는다)
//   3. 판매처 구분이 없는 「사입형B2C」「B2C」 매칭: 이름 정확 일치일 때만(「상품명 / 옵션명」 한 칸 형태도 본다)
import type { CatalogItem, ListingLike, RgMapLike, Suggestion } from "./price-board-match";
import { extractBundle, optionKey, setKey } from "./price-board-match";
import type { ComponentRow } from "./product-components";
import { addDays } from "./inventory";

export const WEKEEP_MAP_TABLE = "raw_wekeep_sku_mapping";
export const UNLINK_TABLE = "listing_unlink";
/** 위킵 매칭 스냅샷이 이보다 오래되면 화면에 한 줄 알림(자동 연결은 그대로 쓴다) */
export const WEKEEP_STALE_DAYS = 3;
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
  /** 화면 마우스 올림: 위킵 매칭 번호·상품명 */
  basis: string[];
}
export type WekeepMatch = { kind: "auto"; link: AutoLink } | { kind: "suggest"; suggestion: Suggestion } | null;

export interface WekeepContext {
  index: WekeepIndex;
  catalog: readonly CatalogItem[];
  components: readonly ComponentRow[];
  rgMap?: readonly RgMapLike[];
  /** 그 판매처 상품 번호에 있는 서로 다른 옵션명 수(productOptionCounts). 없으면 번호만으로는 안 맞춘다 */
  optionCount?: (l: ListingLike) => number;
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

/** 가격 줄에 맞는 위킵 매칭 줄들과 그 층 이름. 없으면 null */
function findRows(l: Listing, idx: WekeepIndex, optionCount?: (l: Listing) => number): { rows: WekeepMapRow[]; tier: string } | null {
  const optKey = nameKey(l.option_name);
  // 1. 번호
  let byNo: WekeepMapRow[] = [];
  if (l.channel === "smartstore") {
    const nos = [smartstoreChannelNo(l.url), l.product_id].filter((x): x is string => !!x);
    byNo = [...new Set(nos)].flatMap((n) => idx.byNo.get(`smartstore|${n}`) ?? []);
    // 가격 줄에 옵션이 있으면 옵션까지 같아야 한다(지금 스마트스토어 수집은 상품 단위라 옵션이 비어 있다)
    if (optKey) byNo = byNo.filter((r) => nameKey(r.channel_option_name) === optKey);
  } else if (l.channel === "coupang") {
    const all = idx.byNo.get(`coupang|${l.product_id}`) ?? [];
    byNo = all.filter((r) => optionKey(r.channel_option_name) === optionKey(l.option_name));
    // 옵션명이 바뀐 상품(위킵 「160g 3개 고구마」 ↔ 쿠팡 지금 「24개 고구마 20g」, 12-04 실측): 그 상품 번호에 판매처 옵션이 하나뿐이고
    // 위킵 매칭도 전부 같은 SKU·수량이면 번호만으로 맞춘다. 옵션이 둘 이상이면 어느 옵션인지 몰라 안 맞춘다
    if (!byNo.length && all.length && optionCount?.(l) === 1 && new Set(all.map(signature)).size === 1) {
      return { rows: all, tier: "번호(옵션 하나뿐)" };
    }
  } else if (l.channel === "cafe24") {
    const code = cafe24Code(l.option_id);
    byNo = code ? (idx.byNo.get(`cafe24|${code}`) ?? []).filter((r) => nameKey(r.channel_option_name) === optKey) : [];
  }
  if (byNo.length) {
    // 같은 번호에 예전 이름(「[1+1] …」 수량 2)과 지금 이름(수량 1)이 같이 걸리는 일이 있다(카페24 12-04 실측).
    // SKU·수량이 갈리면 지금 이름과 정확히 같은 줄로 좁혀 본다
    const sigs = new Set(byNo.map(signature));
    if (sigs.size > 1) {
      const named = byNo.filter((r) => nameKey(r.channel_product_name) === nameKey(l.product_name));
      if (named.length && new Set(named.map(signature)).size === 1) return { rows: named, tier: "번호+이름" };
    }
    return { rows: byNo, tier: "번호" };
  }
  // 2. 같은 판매처 이름 + 옵션
  const name = nameKey(l.product_name);
  if (!name) return null;
  const same = idx.byName.get(`${l.channel}|${name}|${optKey}`) ?? [];
  if (same.length) return { rows: same, tier: "이름" };
  // 3. 판매처 구분 없는 B2C 묶음(「상품명 / 옵션명」 한 칸 형태 포함)
  const any = [
    ...(idx.byName.get(`any|${name}|${optKey}`) ?? []),
    ...(optKey ? idx.byName.get(`any|${nameKey(`${l.product_name} / ${l.option_name}`)}|`) ?? [] : []),
  ];
  if (any.length) return { rows: [...new Map(any.map((r) => [r.mapping_no, r])).values()], tier: "이름(B2C)" };
  return null;
}

/** 매칭 줄의 SKU·수량 서명(순서 무관). 수량을 하나라도 모르면 null */
function signature(r: WekeepMapRow): string | null {
  if (!r.qty_ok || !r.skus.length || r.skus.some((s) => !(Number.isInteger(s.qty) && (s.qty as number) > 0))) return null;
  return [...r.skus].map((s) => `${s.sku_no}×${s.qty}`).sort().join("+");
}
const describe = (r: WekeepMapRow) =>
  `위킵 매칭 ${r.mapping_no}: 「${r.channel_product_name.trim()}${r.channel_option_name.trim() ? ` / ${r.channel_option_name.trim()}` : ""}」 → ${r.skus.map((s) => `${s.sku_no}×${s.qty ?? "?"}`).join(" + ")}`;

/**
 * 판매처 상품 한 줄 → 위킵 자동 연결, 제안, 또는 null(위킵에 맞는 매칭 없음).
 * 자동 연결 조건: 맞은 매칭 줄이 전부 같은 SKU·수량이고, 수량을 다 알고, SKU 가 모두 가격판 제품 목록에 있음.
 * 쿠팡 로켓그로스 매칭표가 그 옵션에 있고 위킵과 다르면 자동 연결하지 않는다(둘 다 사람이 만든 표라 어느 쪽이 맞는지 모른다).
 */
export function matchWekeep(l: Listing, ctx: WekeepContext): WekeepMatch {
  const found = findRows(l, ctx.index, ctx.optionCount);
  if (!found) return null;
  const { rows, tier } = found;
  const basis = [`위킵 매칭관리(${tier} 일치)`, ...rows.slice(0, 3).map(describe), ...(rows.length > 3 ? [`그 밖 ${rows.length - 3}개`] : [])];
  const sigs = new Set(rows.map(signature));
  const first = rows[0];
  const suggest = (why: string, over: Partial<Suggestion> = {}): WekeepMatch => {
    const one = first.skus.length === 1 ? ctx.catalog.find((c) => c.sku_no === first.skus[0].sku_no) : null;
    return { kind: "suggest", suggestion: {
      product_key: (one?.key ?? first.wekeep_product_name ?? first.channel_product_name.trim()).slice(0, 80) || "위킵 매칭",
      sku_no: one?.sku_no ?? null, bundle_qty: first.skus.length === 1 ? first.skus[0].qty : null, confidence: "low",
      basis: [...basis, why], ...over,
    } };
  };
  if (sigs.has(null)) return suggest("위킵 수량을 못 읽음 → 확인 필요");
  if (sigs.size > 1) return suggest(`맞는 위킵 매칭 ${rows.length}개의 SKU·수량이 서로 다름(옵션별로 갈림) → 확인 필요`);

  const missing = first.skus.filter((s) => !ctx.catalog.some((c) => c.sku_no === s.sku_no));
  if (missing.length) return suggest(`가격판 제품 목록(위킵 매칭표 설정)에 없는 SKU ${missing.map((s) => s.sku_no).join(", ")} → 확인 필요`);

  if (l.channel === "coupang" && ctx.rgMap) {
    const rg = ctx.rgMap.filter((m) => String(m.vendor_item_id) === l.option_id);
    if (rg.length) {
      const rgSig = rg.map((m) => `${m.sku_no}×${Number(m.qty) || 1}`).sort().join("+");
      if (rgSig !== signature(first)) return suggest(`쿠팡 로켓그로스 매칭표(${rgSig})와 위킵(${signature(first)})이 다름 → 확인 필요`);
    }
  }

  // 번호만으로 맞춘 층(옵션명 비교 없이)은 정확 일치가 아니라서 한 번 더 본다
  //   쿠팡 「옵션 하나뿐」: 판매처 이름·옵션의 묶음 표시가 위킵 수량과 같을 때만(옛 옵션의 옛 수량이 붙는 것을 막음). 세트는 제안
  //   스마트스토어 상품 단위 줄인데 위킵 매칭에 옵션명이 있으면 제안(옵션 하나를 상품 전체에 붙이지 않음)
  if (tier === "번호(옵션 하나뿐)") {
    const b = first.skus.length === 1 ? extractBundle(l.product_name ?? "", l.option_name, null, null) : null;
    if (!b || b.conflict || b.qty !== first.skus[0].qty) return suggest(`판매처 옵션명이 위킵과 달라 번호로만 맞음, 묶음 표시(${b ? b.qty : "세트"})가 위킵 수량과 같은지 확인 필요`);
  }
  if (l.channel === "smartstore" && tier === "번호" && !nameKey(l.option_name) && rows.some((r) => nameKey(r.channel_option_name))) {
    return suggest("판매처 줄은 상품 단위인데 위킵 매칭은 옵션 단위 → 확인 필요");
  }

  const items = first.skus.map((s) => ({ item: ctx.catalog.find((c) => c.sku_no === s.sku_no)!, qty: s.qty as number }));
  if (items.length === 1) {
    const { item, qty } = items[0];
    return { kind: "auto", link: { product_key: item.key, sku_no: item.sku_no, bundle_qty: qty, mapping_nos: rows.map((r) => r.mapping_no), basis } };
  }
  const parts = items.map((x) => ({ component: x.item.key, qty: x.qty }));
  return { kind: "auto", link: {
    product_key: setKey(parts, ctx.components), sku_no: null, bundle_qty: null, mapping_nos: rows.map((r) => r.mapping_no),
    basis: [...basis, `여러 품목 → 세트(${parts.map((p) => `${p.component}×${p.qty}`).join(" + ")})`],
  } };
}

/** 스냅샷 날짜 알림 한 줄. 문제없으면 null */
export function wekeepFreshness(snapDate: string | null, today: string, rows: number): string | null {
  if (!snapDate || rows === 0) return "위킵 매칭표 스냅샷이 없어 위킵 자동 연결이 꺼져 있습니다(아침 수집이 한 번 돌면 켜짐)";
  if (snapDate < addDays(today, -WEKEEP_STALE_DAYS)) return `위킵 매칭표가 ${snapDate} 것입니다(${WEKEEP_STALE_DAYS}일 넘음). 자동 연결은 그 날짜 기준이라 그 뒤 위킵에서 바꾼 매칭은 빠졌을 수 있습니다`;
  return null;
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
