// 이익(일별 매출 보고 마진과 같은 기준) 계산 (2026-12-31 김호 결정). 순수 함수만 둔다(시험: scripts/tests/margin.test.mjs).
//
// 정의: 이익 = 부가세 뺀 매출 − 원가 − 판매 수수료 − 적립·쿠폰 + 고객이 낸 배송비 − 출고·배송비 − 보관·입고비 − 광고비(모두 부가세 제외).
// ★ 여기서 다시 계산하지 않는다. 일별 매출 보고가 쓰는 계산 결과를 날짜 × 브랜드로 받아 더하기만 한다. 식을 두 곳에 두면 다시 어긋난다.
// ★ 값이 없는 날은 0 이 아니라 「빠진 날」이다. 판매나 광고비가 있는데 줄이 없는 날을 세어 숫자 옆에 적는다.
import { isYmd } from "./bl-retest";

export const MARGIN_TABLE = "margin_daily";
export const MARGIN_SOURCE = "margin-daily";
export const MARGIN_BRANDS = ["saip", "nutty", "ironpet", "balancelab"] as const;
export type MarginBrand = (typeof MARGIN_BRANDS)[number];

/** 부호: 1 = 더함, -1 = 뺌. 모두 양수로 받는다. 순서가 화면의 순서다 */
export const MARGIN_ITEMS = [
  { key: "cost", label: "원가", sign: -1 },
  { key: "fee", label: "판매 수수료", sign: -1 },
  { key: "benefit", label: "적립·쿠폰", sign: -1 },
  { key: "ship_in", label: "받은 배송비", sign: 1 },
  { key: "ship_cost", label: "출고·배송비", sign: -1 },
  { key: "storage", label: "보관·입고비", sign: -1 },
  { key: "ads", label: "광고비", sign: -1 },
] as const;
export type MarginItemKey = (typeof MARGIN_ITEMS)[number]["key"];

export type MarginRow = {
  date: string;
  brand: MarginBrand;
  /** 부가세 포함 상품 매출 */
  revenue: number;
  /** 부가세를 뺀 매출 */
  net: number;
  profit: number;
  /** 원가를 몰라 net 에 넣지 않은 매출(부가세 제외) */
  uncosted_net: number;
  /** 원가를 모르는 상품에 나간 광고비. ads 와 profit 에 넣지 않은 금액 */
  uncosted_ads: number;
  /** 추정 비율이 섞였는지 */
  estimated: boolean;
  /** 판매처 하나의 계산이 빠진 채 나온 날(값이 뒤에 바뀔 수 있음) */
  held: boolean;
} & Record<MarginItemKey, number | null>;

/** 이익 표가 없을 때 보여 주는 옛 계산(매출 − 광고비 − 등록된 원가)의 이름. 수수료·배송비·부가세를 안 뺀 값이라 「이익」이라 부르지 않는다 */
export const LEGACY_PROFIT_LABEL = "광고·원가만 뺀 금액";

export const ITEM_KEYS = MARGIN_ITEMS.map((i) => i.key);
export const MARGIN_COLUMNS = ["date", "brand", "revenue", "net", ...ITEM_KEYS, "profit", "uncosted_net", "uncosted_ads", "estimated", "held"] as const;
const MAX_ROWS = 500;
/** 원 단위 반올림으로 어긋날 수 있는 폭 */
export const ROUND_TOLERANCE = 10;

export type MarginCheck = { ok: true; rows: MarginRow[] } | { ok: false; error: string; details: string[] };

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
/** 항목을 더하고 뺀 값과 profit 의 차이. 따로 없는 칸(null)은 다른 항목에 묶였거나 계산하지 않는 값이라 이익에도 없다 */
export const closingGap = (r: { net: number; profit: number } & Record<MarginItemKey, number | null>) =>
  MARGIN_ITEMS.reduce((s, i) => s + i.sign * (r[i.key] ?? 0), r.net) - r.profit;

/** 적재 검사. 한 줄이라도 걸리면 통째로 거절한다. 오류 글에 값은 적지 않는다 */
export function validateMarginRows(input: unknown, today: string): MarginCheck {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: "rows 가 비었습니다", details: [] };
  if (input.length > MAX_ROWS) return { ok: false, error: `rows 가 ${MAX_ROWS}줄을 넘습니다`, details: [] };
  const allowed = new Set<string>(MARGIN_COLUMNS);
  const seen = new Set<string>();
  const details: string[] = [];
  const rows: MarginRow[] = [];
  input.forEach((raw, i) => {
    const bad = (why: string) => { details.push(`${i + 1}번째 줄: ${why}`); };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("줄 모양이 아님");
    const r = raw as Record<string, unknown>;
    if (Object.keys(r).some((k) => !allowed.has(k))) return bad("받지 않는 칸이 있음");
    if (!isYmd(r.date) || r.date >= today) return bad("date 는 어제까지의 날짜여야 함");
    if (!(MARGIN_BRANDS as readonly unknown[]).includes(r.brand)) return bad("모르는 brand");
    if (!["revenue", "net", "profit", "uncosted_net", "uncosted_ads"].every((k) => isInt(r[k]))) return bad("revenue·net·profit·uncosted_net·uncosted_ads 는 정수여야 함");
    // 안 보낸 칸을 「묶임」으로 넘기면 빠진 비용이 조용히 0 이 된다. null 은 직접 적어야 한다
    if (!ITEM_KEYS.every((k) => r[k] === null || isInt(r[k]))) return bad("항목 칸은 정수 또는 null 이어야 함");
    if (typeof r.estimated !== "boolean" || typeof r.held !== "boolean") return bad("estimated·held 는 true 또는 false");
    const row = r as unknown as MarginRow;
    if (Math.abs(closingGap(row)) > ROUND_TOLERANCE) return bad("항목을 더하고 뺀 값이 profit 과 다름");
    const key = `${row.date}|${row.brand}`;
    if (seen.has(key)) return bad("같은 날짜·브랜드가 두 번 있음");
    seen.add(key);
    rows.push(row);
  });
  if (details.length) return { ok: false, error: "검사에서 걸린 줄이 있어 아무것도 저장하지 않았습니다", details: details.slice(0, 20) };
  return { ok: true, rows };
}

export interface MarginMissing { brand: string; from: string; to: string; days: number }
export interface MarginSum {
  /** 줄이 하나도 없으면 null (0 이 아니다) */
  profit: number | null;
  revenue: number;
  net: number;
  /** 고른 줄에 그 항목이 하나도 없으면 null (0 과 다름) */
  items: Record<MarginItemKey, number | null>;
  /** 이익 ÷ 부가세 뺀 매출 × 100 */
  rate: number | null;
  uncosted: number;
  uncostedAds: number;
  estimated: boolean;
  /** 계산이 덜 끝난 (브랜드, 날) 수 */
  held: number;
  days: number;
  /** 판매나 광고비가 있었는데 이익 자료가 없는 날 */
  missing: MarginMissing[];
}

/** 판매나 광고비가 있었던 (브랜드, 날짜) */
export interface Activity { brand: string; date: string }

export function sumMargin(rows: readonly MarginRow[], activity: readonly Activity[]): MarginSum {
  const items = Object.fromEntries(ITEM_KEYS.map((k) => [k, rows.some((r) => r[k] !== null) ? rows.reduce((s, r) => s + (r[k] ?? 0), 0) : null])) as MarginSum["items"];
  const add = (k: "revenue" | "net" | "profit" | "uncosted_net" | "uncosted_ads") => rows.reduce((s, r) => s + r[k], 0);
  const net = add("net");
  const have = new Set(rows.map((r) => `${r.brand}|${r.date}`));
  const lost = new Map<string, Set<string>>();
  for (const a of activity) {
    if (have.has(`${a.brand}|${a.date}`)) continue;
    lost.set(a.brand, (lost.get(a.brand) ?? new Set()).add(a.date));
  }
  const missing = Array.from(lost, ([brand, set]) => {
    const d = Array.from(set).sort();
    return { brand, from: d[0], to: d[d.length - 1], days: d.length };
  }).sort((a, b) => (a.brand < b.brand ? -1 : 1));
  const profit = rows.length ? add("profit") : null;
  return {
    profit, revenue: add("revenue"), net, items, rate: profit !== null && net > 0 ? (profit / net) * 100 : null,
    uncosted: add("uncosted_net"), uncostedAds: add("uncosted_ads"), estimated: rows.some((r) => r.estimated), held: rows.filter((r) => r.held).length, days: new Set(rows.map((r) => r.date)).size, missing,
  };
}

export interface MarginResponse {
  /** 요청한 범위. 브랜드·기간을 바꾼 직후 옛 응답을 새 범위의 값으로 그리지 않게 화면이 견준다 */
  brand: string;
  from: string;
  to: string;
  total: MarginSum;
  brands: Partial<Record<MarginBrand, MarginSum>>;
  months: { month: string; sum: MarginSum }[];
  /** 표가 없거나 첫 적재 전이라 못 읽을 때의 이유. 있으면 화면은 옛 계산을 옛 이름으로 보여 준다 */
  setup: string | null;
}

/** 날짜 × 브랜드 줄을 전체·브랜드별·달별로 묶는다 */
export function buildMargin(rows: readonly MarginRow[], activity: readonly Activity[]): Pick<MarginResponse, "total" | "brands" | "months"> {
  const brands: MarginResponse["brands"] = {};
  for (const b of MARGIN_BRANDS) {
    const r = rows.filter((x) => x.brand === b), a = activity.filter((x) => x.brand === b);
    if (r.length || a.length) brands[b] = sumMargin(r, a);
  }
  const keys = Array.from(new Set([...rows, ...activity].map((x) => x.date.slice(0, 7)))).sort();
  const months = keys.map((month) => {
    const inMonth = (x: { date: string }) => x.date.startsWith(month);
    return { month, sum: sumMargin(rows.filter(inMonth), activity.filter(inMonth)) };
  });
  return { total: sumMargin(rows, activity), brands, months };
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
/** 숫자 옆에 붙는 짧은 말. 알릴 것이 없으면 빈 목록 */
export function marginNotes(s: MarginSum, brandLabel: (b: string) => string): string[] {
  const notes = s.missing.map((m) => `${brandLabel(m.brand)} ${m.from === m.to ? md(m.from) : `${md(m.from)}~${md(m.to)}`} 중 ${m.days}일 이익 자료 없음`);
  if (s.uncosted > 0) notes.push(`원가 모르는 매출 ${Math.round(s.uncosted).toLocaleString("ko-KR")}원${s.uncostedAds > 0 ? `과 그 광고비 ${Math.round(s.uncostedAds).toLocaleString("ko-KR")}원` : ""}은 넣지 않음`);
  if (s.held > 0) notes.push(`${s.held}일은 계산이 덜 끝남`);
  if (s.estimated) notes.push("수수료·적립 일부는 추정 비율");
  return notes;
}
