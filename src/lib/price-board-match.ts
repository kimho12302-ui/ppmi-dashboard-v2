// 「가격」 보기: 판매처 상품 → 제품·묶음 수 자동 연결 제안 (2026-12-03). 순수 함수만 둔다(화면·API·시험이 같이 쓴다).
//
// 제안은 제안일 뿐이다. 화면에서 「확인」을 눌러야 listing_map 에 confirmed 로 들어간다(김호 12-03).
// 묶음 수의 단위는 위킵 SKU 한 개(한 박스·한 봉)다. 수집기가 보내는 bundle_qty 는 힌트로만 쓴다
//   (쿠팡 속성값이 같은 옵션에서 1과 15, 3과 24, 1과 30으로 어긋난 실측, 2026-12-03 수집).
//
// 제품을 고르는 순서(먼저 걸린 것이 이긴다. 이름이 코드보다 앞선다)
//   1. 쿠팡 로켓그로스 매칭표(coupang_rg_sku_map, 옵션ID → 위킵 SKU·수량). 사람이 확인한 표라 확신 높음
//   2. 같은 상품ID + 같은 옵션명인 형제 줄(쿠팡 판매자배송 ↔ 로켓그로스)의 매칭표 값
//   3. 판매 구성표(product_components)의 판매 상품 이름과 같거나 서로 포함
//   4. 너티 별칭(덴탈껌 → 스트레스제로껌 등). 두 품목 이상이 걸리면 세트
//   5. 사입: 위킵 이름 낱말 겹침(용량이 다르면 탈락, 공급사 이름이 다르면 탈락)
//   6. 판매자관리코드·바코드가 위킵 품목코드·바코드와 같음(보조. 이름과 다르면 이름을 따르고 확신 낮춤)
//      스마트스토어 모델명 칸은 틀린 상품이 있어(에너젯바에 「너티 사운드 냠 고구마」) 아예 보지 않는다.
// 이 파일은 상대 경로 import 만 쓴다(node 시험이 @/ 별칭을 못 푼다).
import { parseWekeepName, type InvBrand } from "./inventory";
import { productKey, type ComponentRow } from "./product-components";

export type Confidence = "high" | "medium" | "low";

/** 위킵 SKU 한 개 = 가격판 제품 후보 하나 */
export interface CatalogItem {
  /** 제품 이름(가격판 묶음 이름. listing_map.product_key) */
  key: string;
  sku_no: string;
  brand: InvBrand;
  supplier: string | null;
  product_code: string | null;
  barcode: string | null;
  /** 비교용 이름들(구성 품목 이름, 위킵 이름에서 머리표 뗀 것) */
  names: string[];
}

/** wekeep_sku_map 한 줄(가격판이 쓰는 칸만) */
export interface CatalogSourceRow {
  sku_no: string;
  product_name?: string | null;
  product_code?: string | null;
  barcode?: string | null;
  component?: string | null;
  brand?: string | null;
  supplier?: string | null;
  exclude?: boolean | null;
}

const BRANDS: readonly InvBrand[] = ["nutty", "saip", "ironpet", "other"];

/** 위킵 매칭표 → 제품 후보. 판정 제외(exclude) SKU 는 뺀다. 같은 제품 이름이 둘이면 먼저 나온 SKU 하나만 */
export function buildCatalog(rows: readonly CatalogSourceRow[]): CatalogItem[] {
  const out: CatalogItem[] = [];
  const seen = new Set<string>();
  const sorted = [...rows].sort((a, b) => (a.sku_no < b.sku_no ? -1 : a.sku_no > b.sku_no ? 1 : 0));
  for (const r of sorted) {
    if (r.exclude || !r.sku_no) continue;
    const parsed = parseWekeepName(r.product_name ?? "");
    const brand = BRANDS.includes(r.brand as InvBrand) ? (r.brand as InvBrand) : parsed.brand;
    const key = (r.component || parsed.bare || r.product_name || r.sku_no).trim();
    const nk = productKey(key);
    if (!nk || seen.has(nk)) continue;
    seen.add(nk);
    out.push({
      key, sku_no: r.sku_no, brand, supplier: r.supplier ?? parsed.supplier,
      product_code: clean(r.product_code), barcode: clean(r.barcode),
      names: [...new Set([r.component, parsed.bare].filter((s): s is string => !!s && !!s.trim()))],
    });
  }
  return out;
}
const clean = (s: string | null | undefined) => (s && s.trim() && s.trim() !== "-" ? s.trim() : null);

// ── 너티 품목 크기와 별칭 ──
// 낱개(조각) 수·무게는 위킵 이름에 없어 여기 둔다(제품 라벨 기준, 2026-12-03 판매처 옵션명 실측과 맞춤).
export interface UnitSpec { grams: number | null; pieces: number | null; pieceGrams: number | null }
export const NUTTY_UNITS: Readonly<Record<string, UnitSpec>> = {
  "에너젯바": { grams: 165, pieces: 15, pieceGrams: 11 },
  "스트레스제로껌": { grams: 225, pieces: 15, pieceGrams: 15 },
  "굿모닝퓨레": { grams: 180, pieces: 15, pieceGrams: 12 },
  "냠 단호박": { grams: 160, pieces: 8, pieceGrams: 20 },
  "바삭 닭가슴살": { grams: 80, pieces: null, pieceGrams: null },
};
/** 이 낱말이 들어 있으면 그 품목. 앞쪽 줄이 이기는 단독 별칭(맛보기 세트는 이름에 네 품목이 다 들어 있어도 한 SKU) */
const NUTTY_EXCLUSIVE: readonly [string, string][] = [["맛보기", "4종 맛보기 세트"]];
const NUTTY_ALIASES: readonly [string, string][] = [
  ["에너젯바", "에너젯바"], ["에너지스틱", "에너젯바"],
  ["스트레스제로껌", "스트레스제로껌"], ["제로껌", "스트레스제로껌"], ["덴탈껌", "스트레스제로껌"],
  ["굿모닝퓨레", "굿모닝퓨레"], ["퓨레", "굿모닝퓨레"], ["짜먹는", "굿모닝퓨레"],
  ["냠", "냠 단호박"], ["양갱", "냠 단호박"], ["노견간식", "냠 단호박"],
  ["바삭", "바삭 닭가슴살"],
];
/** 너티 표시(이름의 「너티」·수집기 brand)가 있을 때만 쓰는 약한 별칭. 사입에도 흔한 낱말이라 따로 둔다 */
const NUTTY_WEAK_ALIASES: readonly [string, string][] = [["고구마", "냠 단호박"], ["단호박", "냠 단호박"], ["연어맛", "굿모닝퓨레"]];
/** 너티 별칭으로 고른 품목 이름들(중복 없음, 나온 순서). 단독 별칭이 걸리면 그것 하나 */
export function nuttyComponentsIn(text: string, nuttyMarked = false): string[] {
  const t = productKey(text);
  for (const [word, comp] of NUTTY_EXCLUSIVE) if (t.includes(productKey(word))) return [comp];
  const found: string[] = [];
  for (const [word, comp] of NUTTY_ALIASES) if (t.includes(productKey(word)) && !found.includes(comp)) found.push(comp);
  if (!found.length && nuttyMarked) {
    for (const [word, comp] of NUTTY_WEAK_ALIASES) if (t.includes(productKey(word)) && !found.includes(comp)) found.push(comp);
  }
  return found;
}

// ── 묶음 수 ──
export interface BundleGuess {
  /** 위킵 SKU 몇 개인가. null = 모름 */
  qty: number | null;
  confidence: Confidence;
  /** 어디서 읽었나(화면 마우스 올림) */
  basis: string[];
  /** 읽은 값끼리 어긋남 → 확인 필요 */
  conflict: boolean;
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, b * 0.05);
const toGrams = (n: string, unit: string) => (unit.toLowerCase() === "kg" ? Number(n) * 1000 : Number(n));
/** 끝의 「(X)」·「(샘플)」 같은 괄호 토막을 뗀다 */
const stripTailParens = (s: string) => s.replace(/(\s*\([^()]*\))+\s*$/g, "").trim();

interface Cand { qty: number; src: string; strong: boolean }

/** 「16개 고구마 20g」「80g 1개 닭가슴살」「닭가슴살 11g 45개」 → 개수·무게. 「15개입」은 개수로 안 본다 */
function piecesAndGrams(s: string): { count: number; grams: number } | null {
  const c = s.match(/(\d+)\s*개(?!입)/);
  const g = s.match(/(\d+(?:\.\d+)?)\s*(kg|g)(?![a-z])/i);
  if (!c || !g) return null;
  return { count: Number(c[1]), grams: toGrams(g[1], g[2]) };
}

/**
 * 판매처 상품명·옵션명 → 위킵 SKU 몇 개 묶음인가.
 * unit 을 알면(너티) 옵션의 「낱개 수 × 낱개 무게」를 SKU 수로 바꾼다(「15개 11g」 = 에너젯바 1, 「16개 20g」 = 냠 2).
 * 제목 [N박스]·끝 「, N개」·옵션 「N박스」·낱개 환산이 서로 다르면 제목을 따르고 확인 필요로 표시한다.
 */
export function extractBundle(title: string, option: string | null | undefined, unit: UnitSpec | null = null, hint: number | null = null): BundleGuess {
  const basis: string[] = [];
  const cands: Cand[] = [];
  const name = String(title ?? "");
  const opt = String(option ?? "").trim();

  const bracket = name.match(/\[\s*(\d+)\s*(박스|세트|개입|개|팩|봉|입|box)\s*\]/i);
  if (bracket) cands.push({ qty: Number(bracket[1]), src: `제목 [${bracket[1]}${bracket[2]}]`, strong: true });

  const bare = stripTailParens(name);
  const tail = bare.match(/(?:,|\s|\*)\s*(\d+)\s*개\s*$/);
  if (tail && !/개입\s*$/.test(bare)) cands.push({ qty: Number(tail[1]), src: `제목 끝 ${tail[1]}개`, strong: true });

  const optBox = opt.match(/(\d+)\s*(박스|세트)/);
  if (optBox) cands.push({ qty: Number(optBox[1]), src: `옵션 ${optBox[1]}${optBox[2]}`, strong: true });

  // 옵션(없으면 제목)의 낱개 수·무게
  const pg = piecesAndGrams(opt) ?? (opt ? null : piecesAndGrams(bare));
  if (pg && !optBox) {
    if (unit?.pieceGrams && unit.pieces && near(pg.grams, unit.pieceGrams)) {
      const q = pg.count / unit.pieces;
      if (Number.isInteger(q) && q > 0) cands.push({ qty: q, src: `옵션 ${pg.count}개 × ${pg.grams}g = ${unit.pieces}개입 ${q}개`, strong: true });
      else basis.push(`옵션 ${pg.count}개가 ${unit.pieces}개입으로 안 나눠짐`);
    } else if (unit?.grams && near(pg.grams, unit.grams)) {
      cands.push({ qty: pg.count, src: `옵션 ${pg.count}개 × ${pg.grams}g`, strong: true });
    } else if (!unit && pg.grams >= 50) {
      cands.push({ qty: pg.count, src: `옵션 ${pg.count}개 × ${pg.grams}g`, strong: false });
    }
  }
  // 옵션 「칩(바삭)3개」처럼 무게 없이 개수만
  if (!pg && !optBox) {
    const oc = opt.match(/(\d+)\s*개(?!입)/);
    if (oc) cands.push({ qty: Number(oc[1]), src: `옵션 ${oc[1]}개`, strong: !unit?.pieces || Number(oc[1]) < unit.pieces });
  }
  // 「15개입 330g」 → 총무게 ÷ 한 개 무게(확인용)
  const pack = `${name} ${opt}`.match(/(\d+)\s*개입\s*(\d+(?:\.\d+)?)\s*(kg|g)/i);
  if (pack && unit?.grams) {
    const q = toGrams(pack[2], pack[3]) / unit.grams;
    if (Number.isInteger(q) && q > 0) cands.push({ qty: q, src: `총 ${pack[2]}${pack[3]} ÷ ${unit.grams}g`, strong: true });
  }
  if (/\[?\s*1\s*\+\s*1\s*\]?/.test(name) && !cands.length) cands.push({ qty: 2, src: "1+1", strong: false });
  if (hint && hint > 0 && !cands.length) cands.push({ qty: hint, src: `수집기 묶음 ${hint}`, strong: false });

  // 묶음 표시가 아무것도 없으면 낱개 하나로 본다(사입 단품 대부분). 확신은 중간
  if (!cands.length) return { qty: 1, confidence: "medium", basis: [...basis, "묶음 표시 없음 → 1"], conflict: false };
  const first = cands[0];
  const strongVals = new Set(cands.filter((c) => c.strong).map((c) => c.qty));
  const conflict = strongVals.size > 1;
  const agree = cands.filter((c) => c.qty === first.qty).length;
  const confidence: Confidence = conflict ? "low" : first.strong && (agree > 1 || bracket || tail || optBox) ? "high" : "medium";
  return { qty: first.qty, confidence, basis: [...cands.map((c) => c.src), ...basis, ...(conflict ? ["읽은 값이 서로 다름 → 확인 필요"] : [])], conflict };
}

// ── 사입 이름 비교 ──
/** 개·고양이 구분 낱말. 판매처 이름과 위킵 이름이 서로 다른 쪽이면 탈락 */
const SPECIES: readonly (readonly string[])[] = [["독", "dog", "강아지", "반려견"], ["캣", "cat", "고양이", "반려묘"]];
const speciesOf = (s: string): number => {
  const t = ` ${String(s ?? "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, " ")} `;
  const hits = SPECIES.map((ws, i) => (ws.some((w) => t.includes(` ${w} `)) ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
};
const STOP = new Set(["사입", "강아지", "고양이", "반려견", "반려묘", "사료", "프리미엄", "대용량", "간식", "샘플", "the", "and"]);
/** 낱말로 쪼갠다(소문자, 괄호·구두점은 띄어쓰기로). 무게 낱말은 따로 */
export function tokenize(s: string): { words: Set<string>; grams: Set<number> } {
  const text = String(s ?? "").toLowerCase().replace(/[[\](){}·,/+*!~_|:]/g, " ");
  const grams = new Set<number>();
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(kg|g)(?![a-z])/g)) grams.add(toGrams(m[1], m[2]));
  const words = new Set(text.replace(/(\d+(?:\.\d+)?)\s*(kg|g)(?![a-z])/g, " ").split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+(개|개입|p|ea)?$/.test(w)));
  return { words, grams };
}

/** 위킵 후보와 판매처 이름의 겹침 점수(0~1). 용량이 다르면 0 */
export function nameScore(listing: string, item: CatalogItem): number {
  const L = tokenize(listing);
  const ls = speciesOf(listing);
  let best = 0;
  for (const n of item.names) {
    const cs = speciesOf(n);
    if (ls >= 0 && cs >= 0 && ls !== cs) continue;
    const C = tokenize(n);
    if (C.grams.size && L.grams.size && ![...C.grams].some((g) => L.grams.has(g))) continue;
    if (C.grams.size && !L.grams.size) continue;
    if (!C.words.size) continue;
    let hit = 0;
    for (const w of C.words) if (L.words.has(w) || [...L.words].some((lw) => lw.includes(w) && w.length >= 3)) hit += 1;
    best = Math.max(best, hit / C.words.size);
  }
  return best;
}
// 위킵 이름 낱말 중 판매처 이름에 든 비율. 0.75(4개 중 3개)면 맛만 다른 상품(오션 캣 청어 ↔ 대구)이 붙어서 0.8
const SAIP_SCORE_MIN = 0.8;
const SAIP_SCORE_GAP = 0.15;

// ── 제안 ──
export interface ListingLike {
  channel: string;
  store: string;
  product_id: string;
  option_id: string;
  product_name: string | null;
  option_name: string | null;
  seller_code?: string | null;
  barcode?: string | null;
  bundle_qty?: number | null;
  brand?: string | null;
}
export interface RgMapLike { vendor_item_id: number | string; sku_no: string; qty: number }

export interface Suggestion {
  product_key: string;
  sku_no: string | null;
  /** null = 섞음 세트 */
  bundle_qty: number | null;
  confidence: Confidence;
  basis: string[];
  /** 고를 만한 다른 제품(이름 겹침이 비슷할 때) */
  candidates?: string[];
}

export interface MatchContext {
  catalog: readonly CatalogItem[];
  components: readonly ComponentRow[];
  rgMap: readonly RgMapLike[];
}

const rank: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };
const minConf = (a: Confidence, b: Confidence): Confidence => (rank[a] <= rank[b] ? a : b);

/** 판매 구성표에서 이름이 같거나 서로 포함되는 판매 상품(가장 긴 일치 하나) → 조각들 */
function componentMatch(text: string, rows: readonly ComponentRow[]): { sale: string; parts: { component: string; qty: number; brand: string }[] } | null {
  const t = productKey(stripTailParens(text));
  if (t.length < 2) return null;
  const by = new Map<string, ComponentRow[]>();
  for (const r of rows) {
    const k = productKey(r.sale_product);
    if (k.length < 4) continue;
    // 판매처 이름이 판매 상품 이름을 품는 경우만(반대로 판매 상품 이름이 더 길면 「2개입」 같은 묶음 표시가 거기 붙어 있어 틀린다)
    if (k === t || (t.includes(k) && k.length >= 6)) by.set(r.sale_product, [...(by.get(r.sale_product) ?? []), r]);
  }
  if (!by.size) return null;
  const exact = [...by.keys()].find((k) => productKey(k) === t);
  const sale = exact ?? [...by.keys()].sort((a, b) => productKey(b).length - productKey(a).length || (a < b ? -1 : 1))[0];
  return { sale, parts: by.get(sale)!.map((r) => ({ component: r.component, qty: Number(r.qty), brand: r.brand })) };
}

const findByComponent = (catalog: readonly CatalogItem[], name: string) =>
  catalog.find((c) => productKey(c.key) === productKey(name)) ?? catalog.find((c) => c.names.some((n) => productKey(n) === productKey(name))) ?? null;

/** 판매자관리코드·바코드 → 위킵 후보(정확히 같거나 「_숫자」 꼬리를 뗀 품목코드) */
function codeMatch(l: ListingLike, catalog: readonly CatalogItem[]): CatalogItem | null {
  const code = clean(l.seller_code);
  const bar = clean(l.barcode);
  if (bar) { const hit = catalog.find((c) => c.barcode === bar); if (hit) return hit; }
  if (code) {
    // 판매처 코드의 「_숫자」 꼬리만 뗀다(P00000CV_3 → P00000CV). 위킵 쪽 꼬리는 다른 상품일 수 있어(P00000BG_2 = 오리 4kg) 떼지 않는다
    const base = code.replace(/_\d+$/, "");
    const hit = catalog.find((c) => c.product_code === code) ?? catalog.find((c) => c.product_code === base);
    if (hit) return hit;
  }
  return null;
}

const unitOf = (key: string): UnitSpec | null => NUTTY_UNITS[key] ?? null;

/** 섞음 세트 제안 */
const setSuggestion = (name: string, basis: string[], confidence: Confidence): Suggestion =>
  ({ product_key: name.slice(0, 80), sku_no: null, bundle_qty: null, confidence, basis });

/** 판매처 상품 한 줄 → 제품·묶음 수 제안. 아무것도 못 찾으면 null */
export function suggestListing(l: ListingLike, ctx: MatchContext, siblings: readonly ListingLike[] = []): Suggestion | null {
  const title = l.product_name ?? "";
  const opt = l.option_name ?? "";
  const text = `${title} ${opt}`.trim();

  // 1·2. 쿠팡 로켓그로스 매칭표(자기 옵션, 없으면 같은 상품·같은 옵션명 형제)
  if (l.channel === "coupang") {
    const own = ctx.rgMap.filter((m) => String(m.vendor_item_id) === l.option_id);
    const sib = own.length ? null : siblings.find((s) => s.channel === "coupang" && s.store === l.store && s.product_id === l.product_id
      && s.option_id !== l.option_id && optionKey(s.option_name) === optionKey(l.option_name) && ctx.rgMap.some((m) => String(m.vendor_item_id) === s.option_id));
    const rows = own.length ? own : sib ? ctx.rgMap.filter((m) => String(m.vendor_item_id) === sib.option_id) : [];
    if (rows.length) {
      const src = own.length ? "쿠팡 로켓그로스 매칭표" : `같은 상품 로켓그로스 옵션 ${sib!.option_id} 의 매칭표`;
      if (rows.length > 1) return setSuggestion(stripTailParens(title) || text, [src, "여러 품목 → 세트"], own.length ? "high" : "medium");
      const item = ctx.catalog.find((c) => c.sku_no === rows[0].sku_no);
      if (item) return { product_key: item.key, sku_no: item.sku_no, bundle_qty: Number(rows[0].qty) || 1, confidence: own.length ? "high" : "medium", basis: [`${src}: ${item.key} ×${rows[0].qty}`] };
    }
  }

  const code = codeMatch(l, ctx.catalog);
  const named = nameSuggestion(l, ctx);
  if (named && code && named.sku_no && named.sku_no !== code.sku_no) {
    return packedSkuFix({ ...named, confidence: "low", basis: [...named.basis, `판매자코드는 ${code.key} 를 가리킴(이름을 따름) → 확인 필요`] }, ctx.catalog);
  }
  if (named) return packedSkuFix(named, ctx.catalog);
  if (code) {
    const b = extractBundle(title, opt, unitOf(code.key), l.bundle_qty ?? null);
    return packedSkuFix({ product_key: code.key, sku_no: code.sku_no, bundle_qty: b.qty, confidence: minConf("medium", b.confidence), basis: [`판매자코드·바코드 → ${code.key}`, ...b.basis] }, ctx.catalog);
  }
  return null;
}

/**
 * 위킵 SKU 자체가 묶음인 경우(위킵 이름 「퀴노아 캣 유리너리 오리 50g 5개」): 판매처 이름 끝 「5개」를 또 곱하면 개당가·원가가 5배 어긋난다.
 * 위킵 이름의 「N개」와 읽은 묶음 수가 같으면 1로 둔다. 쿠팡 RG 매칭표 값(사람이 확인함)에는 쓰지 않는다
 */
export function packedSkuFix(s: Suggestion, catalog: readonly CatalogItem[]): Suggestion {
  if (!s.sku_no || !s.bundle_qty || s.bundle_qty <= 1) return s;
  const item = catalog.find((c) => c.sku_no === s.sku_no);
  if (!item) return s;
  const packed = [item.key, ...item.names].map((n) => stripTailParens(n).match(/(\d+)\s*개(?!입)\s*$/)).find(Boolean);
  if (!packed || Number(packed[1]) !== s.bundle_qty) return s;
  return { ...s, bundle_qty: 1, basis: [...s.basis, `위킵 SKU 가 이미 ${packed[1]}개 묶음 → 1`] };
}

/** 이름으로 고르기(구성표 → 너티 별칭 → 사입 낱말) */
function nameSuggestion(l: ListingLike, ctx: MatchContext): Suggestion | null {
  const title = l.product_name ?? "";
  const opt = l.option_name ?? "";
  const text = `${title} ${opt}`.trim();

  // 3. 판매 구성표
  const cm = componentMatch(title, ctx.components) ?? (opt ? componentMatch(text, ctx.components) : null);
  if (cm) {
    if (cm.parts.length > 1) return setSuggestion(cm.sale, [`판매 구성표 「${cm.sale}」: 여러 품목 → 세트`], "high");
    const p = cm.parts[0];
    const item = findByComponent(ctx.catalog, p.component);
    const exact = productKey(cm.sale) === productKey(stripTailParens(title));
    // 판매처 이름의 묶음 표시를 늘 다시 읽는다. 이름이 구성표와 똑같고 구성표 수량이 2 이상이면 구성표 수량을 따르되, 읽은 값과 다르면 확인 필요
    const b = extractBundle(title, opt, unitOf(item?.key ?? p.component), l.bundle_qty ?? null);
    const useTable = exact && p.qty > 1;
    const qty = useTable ? p.qty : b.qty;
    const clash = useTable && b.confidence === "high" && b.qty !== p.qty;
    const conf: Confidence = clash ? "low" : useTable ? (exact ? "high" : "medium") : minConf(exact ? "high" : "medium", b.confidence);
    return {
      product_key: item?.key ?? p.component, sku_no: item?.sku_no ?? null, bundle_qty: qty, confidence: item ? conf : "low",
      basis: [`판매 구성표 「${cm.sale}」 → ${p.component} ×${p.qty}`, ...b.basis, ...(clash ? ["구성표 수량과 이름의 묶음 표시가 다름 → 확인 필요"] : []),
        ...(item ? [] : ["위킵 SKU 를 못 찾음"])],
    };
  }

  // 4. 너티 별칭(너티 표시가 있거나 사입 후보에 안 걸릴 때)
  const looksNutty = /너티/.test(text) || l.brand === "너티" || l.brand === "nutty";
  const nutty = nuttyComponentsIn(text, looksNutty);
  if (nutty.length > 1) return setSuggestion(stripTailParens(title) || text, [`너티 품목 ${nutty.join("·")} → 세트`], looksNutty ? "medium" : "low");
  if (nutty.length === 1) {
    const saip = saipMatch(text, ctx.catalog);
    if (looksNutty || !saip.best) {
      const item = findByComponent(ctx.catalog, nutty[0]);
      const b = extractBundle(title, opt, unitOf(nutty[0]), l.bundle_qty ?? null);
      return {
        product_key: item?.key ?? nutty[0], sku_no: item?.sku_no ?? null, bundle_qty: b.qty,
        confidence: minConf(looksNutty ? "high" : "medium", b.confidence),
        basis: [`너티 별칭 → ${nutty[0]}`, ...b.basis, ...(item ? [] : ["위킵 SKU 를 못 찾음"])],
      };
    }
  }

  // 5. 사입(그 외 위킵 후보) 낱말 겹침
  const saip = saipMatch(text, ctx.catalog);
  if (saip.best) {
    const b = extractBundle(title, opt, null, l.bundle_qty ?? null);
    return {
      product_key: saip.best.key, sku_no: saip.best.sku_no, bundle_qty: b.qty,
      confidence: minConf(saip.sure ? "high" : "medium", b.confidence),
      basis: [`이름 낱말 겹침 ${Math.round(saip.score * 100)}% → ${saip.best.key}`, ...b.basis],
      ...(saip.others.length ? { candidates: saip.others } : {}),
    };
  }
  if (saip.others.length) {
    return { product_key: saip.others[0], sku_no: ctx.catalog.find((c) => c.key === saip.others[0])?.sku_no ?? null, bundle_qty: 1, confidence: "low",
      basis: ["이름이 비슷한 후보가 여럿 → 확인 필요"], candidates: saip.others };
  }
  return null;
}

/** 공급사 이름이 판매처 이름에 다른 공급사로 들어 있으면 그 후보는 뺀다 */
function saipMatch(text: string, catalog: readonly CatalogItem[]): { best: CatalogItem | null; score: number; sure: boolean; others: string[] } {
  const t = productKey(text);
  const suppliers = [...new Set(catalog.map((c) => c.supplier).filter((s): s is string => !!s))];
  const named = suppliers.filter((s) => t.includes(productKey(s)));
  const pool = catalog.filter((c) => c.brand !== "nutty" && (!named.length || !c.supplier || named.includes(c.supplier) || !suppliers.includes(c.supplier)));
  const scored = pool.map((c) => ({ c, s: nameScore(text, c) })).filter((x) => x.s >= SAIP_SCORE_MIN)
    .sort((a, b) => b.s - a.s || (a.c.key < b.c.key ? -1 : 1));
  if (!scored.length) return { best: null, score: 0, sure: false, others: [] };
  const [top, second] = scored;
  const clear = !second || top.s - second.s >= SAIP_SCORE_GAP;
  if (!clear) return { best: null, score: top.s, sure: false, others: scored.slice(0, 3).map((x) => x.c.key) };
  return { best: top.c, score: top.s, sure: top.s >= 0.99 && named.length > 0, others: scored.slice(1, 3).map((x) => x.c.key) };
}

/** 옵션명 비교 키(낱말 순서 무시: 「80g 1개 닭가슴살」 = 「1개 닭가슴살 80g」) */
export function optionKey(s: string | null | undefined): string {
  return String(s ?? "").toLowerCase().split(/\s+/).filter(Boolean).sort().join(" ");
}

