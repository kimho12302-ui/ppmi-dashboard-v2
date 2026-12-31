// 월 확정 마진 (2026-12-31 김호 결정). 순수 함수만 둔다(시험: scripts/tests/margin-close.test.mjs).
//
// 일별 이익(margin_daily)은 수수료·적립·물류비가 추정이다. 달이 끝나고 3PL 청구서와 정산이 오면 브랜드 × 달로 한 번 마감한다.
//   확정 항목 = pnl_ledger(period_type 'month', basis 'actual'), 마감 합계와 메모 = pnl_close(scope 'brand:이름').
// ★ 추정 쪽은 margin_daily 를 더한 값 하나만 쓴다. pnl_ledger 에 추정이나 일별 줄을 쓰지 않는다(같은 값을 두 곳에 두지 않게).
import { MARGIN_BRANDS, MARGIN_ITEMS, closingGap, ITEM_KEYS, ROUND_TOLERANCE, type MarginBrand, type MarginItemKey, type MarginSum } from "./margin";

export const MARGIN_CLOSE_SOURCE = "margin-close";
export const LEDGER_TABLE = "pnl_ledger";
export const CLOSE_TABLE = "pnl_close";
const NOTE_MAX = 200;

export type MarginClose = {
  month: string;
  brand: MarginBrand;
  net: number;
  profit: number;
  uncosted_net: number;
  uncosted_ads: number;
  /** 아직 추정인 항목, 섞인 상자를 나눈 방식 등. 화면에 그대로 나온다 */
  note: string | null;
} & Record<MarginItemKey, number | null>;
const COLUMNS = new Set<string>(["month", "brand", "net", ...ITEM_KEYS, "profit", "uncosted_net", "uncosted_ads", "note"]);

export type CloseCheck = { ok: true; rows: MarginClose[] } | { ok: false; error: string; details: string[] };
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

/** 끝난 달만 받는다. 한 줄이라도 걸리면 통째로 거절한다 */
export function validateCloseRows(input: unknown, today: string): CloseCheck {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: "rows 가 비었습니다", details: [] };
  if (input.length > 60) return { ok: false, error: "rows 가 60줄을 넘습니다", details: [] };
  const details: string[] = [], rows: MarginClose[] = [], seen = new Set<string>();
  input.forEach((raw, i) => {
    const bad = (why: string) => { details.push(`${i + 1}번째 줄: ${why}`); };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("줄 모양이 아님");
    const r = raw as Record<string, unknown>;
    if (Object.keys(r).some((k) => !COLUMNS.has(k))) return bad("받지 않는 칸이 있음");
    if (typeof r.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(r.month) || r.month >= today.slice(0, 7)) return bad("month 는 끝난 달(YYYY-MM)이어야 함");
    if (!(MARGIN_BRANDS as readonly unknown[]).includes(r.brand)) return bad("모르는 brand");
    if (!["net", "profit", "uncosted_net", "uncosted_ads"].every((k) => isInt(r[k]))) return bad("net·profit·uncosted_net·uncosted_ads 는 정수여야 함");
    if (!ITEM_KEYS.every((k) => r[k] === null || isInt(r[k]))) return bad("항목 칸은 정수 또는 null 이어야 함");
    if (r.note !== null && (typeof r.note !== "string" || r.note.length > NOTE_MAX)) return bad(`note 는 ${NOTE_MAX}자 이내 글자 또는 null`);
    const row = r as unknown as MarginClose;
    if (Math.abs(closingGap(row)) > ROUND_TOLERANCE) return bad("항목을 더하고 뺀 값이 profit 과 다름");
    const key = `${row.month}|${row.brand}`;
    if (seen.has(key)) return bad("같은 달·브랜드가 두 번 있음");
    seen.add(key);
    rows.push(row);
  });
  if (details.length) return { ok: false, error: "검사에서 걸린 줄이 있어 아무것도 저장하지 않았습니다", details: details.slice(0, 20) };
  return { ok: true, rows };
}

/** 원장 항목 이름(docs: 정산 표 설계). net 은 revenue */
const LEDGER_ITEM: Record<MarginItemKey, string> = {
  cost: "cogs", fee: "channel_fee", benefit: "points", ship_in: "ship_income", ship_cost: "parcel", storage: "pack_storage", ads: "ads",
};
export const LEDGER_NET = "revenue";
export interface LedgerRow {
  period_type: "month"; period_start: string; brand: string; sub_brand: ""; channel: ""; item: string; basis: "actual"; cost_set: "default";
  amount_excl_vat: number; amount_incl_vat: number; vat_basis: "excl"; source: string;
}

/** 원장 부호: 수익 +, 비용 −. 부가세 포함 칸은 원장이 꼭 받아서 ×1.1 로 채운다(화면은 쓰지 않음) */
export function toLedger(c: MarginClose): LedgerRow[] {
  const line = (item: string, amount: number): LedgerRow => ({
    period_type: "month", period_start: `${c.month}-01`, brand: c.brand, sub_brand: "", channel: "", item, basis: "actual", cost_set: "default",
    amount_excl_vat: amount, amount_incl_vat: Math.round(amount * 1.1), vat_basis: "excl", source: MARGIN_CLOSE_SOURCE,
  });
  return [line(LEDGER_NET, c.net), ...MARGIN_ITEMS.flatMap((i) => (c[i.key] === null ? [] : [line(LEDGER_ITEM[i.key], i.sign * (c[i.key] as number))]))];
}

export interface CloseItems { net: number; items: Record<MarginItemKey, number | null>; profit: number }
/** 원장 줄(한 달·한 브랜드)을 화면 부호로 되돌린다 */
export function fromLedger(rows: readonly { item: string; amount_excl_vat: number | string }[], profit: number): CloseItems {
  const by = new Map(rows.map((r) => [r.item, Number(r.amount_excl_vat)]));
  const items = Object.fromEntries(MARGIN_ITEMS.map((i) => {
    const v = by.get(LEDGER_ITEM[i.key]);
    return [i.key, v === undefined ? null : v === 0 ? 0 : i.sign * v];
  })) as CloseItems["items"];
  return { net: by.get(LEDGER_NET) ?? 0, items, profit };
}

export interface ClosedBrand { month: string; brand: MarginBrand; actual: CloseItems; closedAt: string | null; note: string | null }
export interface MarginCloseResponse { brand: string; year: string; closed: ClosedBrand[]; setup: string | null }

export interface CompareLine { key: string; label: string; estimate: number | null; actual: number | null; /** 이익에 준 영향(확정 − 추정, 비용이 줄면 +) */ effect: number | null }

/** 고른 브랜드들의 추정 합과 확정 합을 항목별로 나란히. 마감된 브랜드만 넣어 같은 범위끼리 견준다 */
export function compareClose(estimates: readonly Pick<MarginSum, "net" | "items" | "profit">[], actuals: readonly CloseItems[]): CompareLine[] {
  const total = (vals: (number | null)[]) => (vals.some((v) => v !== null) ? vals.reduce<number>((s, v) => s + (v ?? 0), 0) : null);
  const line = (key: string, label: string, sign: 1 | -1, e: number | null, a: number | null): CompareLine =>
    ({ key, label, estimate: e, actual: a, effect: e === null && a === null ? null : sign * ((a ?? 0) - (e ?? 0)) || 0 });
  return [
    line("net", "매출", 1, total(estimates.map((x) => x.net)), total(actuals.map((x) => x.net))),
    ...MARGIN_ITEMS.map((i) => line(i.key, i.label, i.sign, total(estimates.map((x) => x.items[i.key])), total(actuals.map((x) => x.items[i.key])))),
    line("profit", "이익", 1, total(estimates.map((x) => x.profit)), total(actuals.map((x) => x.profit))),
  ];
}

const won = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}원`;
/** 원장에 칸이 없는 「원가 모르는 매출」은 메모 앞에 적어 남긴다 */
export function closeNote(c: Pick<MarginClose, "note" | "uncosted_net" | "uncosted_ads">): string | null {
  const parts = [
    c.uncosted_net ? `원가 모르는 매출 ${won(c.uncosted_net)}${c.uncosted_ads ? `과 그 광고비 ${won(c.uncosted_ads)}` : ""}은 넣지 않음` : null,
    c.note,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
