// 재고 화면 「가격」 보기 시안 B(깔끔한 표형, 2026-12-04 김호 선택)의 화면 분류. 판정은 다시 계산하지 않고 서버 값만 쓴다:
//   대표 칸 = cell.rep, 비싼 칸 = cell.flag === "high", 줄 경보 = row.alert, 차이 = row.compare.
// 브랜드 탭 거르기가 화면에서 일어나므로 분류·「고칠 것」·열 고르기는 탭마다 화면이 이 함수들을 부른다(API 응답 모양은 그대로).
import { SPREAD_ALERT_PCT, type BoardGroup, type BoardRow, type Cell, type Column } from "./price-board-core";

/** 판매처 대표 칸 하나(판매 중 최저). dear = 최저보다 기준% 이상 비쌈(서버 flag) */
export interface Sell { column: string; cell: Cell; dear: boolean; over_pct: number | null }
export interface RowView { row: BoardRow; sells: Sell[]; min: number | null; max: number | null }
export type ProductKind = "compare" | "single" | "none";
export interface ProductView {
  group: BoardGroup;
  kind: ProductKind;
  rows: RowView[];
  /** 표에 늘 보이는 줄: ×1(판매 중 대표 칸이 있을 때), 없으면 대표 칸 있는 가장 작은 묶음, 그것도 없으면 첫 줄 */
  base: RowView;
  /** 「묶음 N개 더」에 접히는 줄 */
  rest: RowView[];
  /** 접힌 줄 중 경보 난 줄 */
  hidden_alert: RowView[];
  /** 판매 중 대표 칸이 있는 판매처 수(묶음 전체) */
  store_count: number;
  /** 줄 차이 중 가장 큰 값(정렬용) */
  max_spread: number;
}
export interface FixItem {
  product_key: string;
  bundle_qty: number | null;
  dear_columns: string[];
  cheap_columns: string[];
  dear_unit: number;
  cheap_unit: number;
  diff_won: number;
  diff_pct: number;
  /** 이 줄이 표에서 접힌 묶음인지(누르면 「묶음 더」를 먼저 연다) */
  folded: boolean;
}
export interface BoardView { compare: ProductView[]; single: ProductView[]; none: ProductView[]; fixes: FixItem[] }

const round1 = (n: number) => Math.round(n * 10) / 10;

export function rowView(row: BoardRow, columns?: readonly string[]): RowView {
  const order = columns ?? Object.keys(row.cells);
  const reps: { column: string; cell: Cell }[] = [];
  for (const k of order) {
    const rep = (row.cells[k] ?? []).find((c) => c.rep && c.on_sale && c.unit_price !== null);
    if (rep) reps.push({ column: k, cell: rep });
  }
  const units = reps.map((s) => s.cell.unit_price!);
  const min = units.length ? Math.min(...units) : null;
  const max = units.length ? Math.max(...units) : null;
  const sells = reps.map((s) => {
    const dear = s.cell.flag === "high";
    return { ...s, dear, over_pct: dear && min ? round1(((s.cell.unit_price! - min) / min) * 100) : null };
  });
  return { row, sells, min, max };
}

function pickBase(rows: readonly RowView[]): RowView {
  const selling = rows.filter((r) => r.sells.length > 0);
  return selling.find((r) => r.row.bundle_qty === 1) ?? selling[0] ?? rows[0];
}

export function productView(group: BoardGroup, columns?: readonly string[]): ProductView {
  const rows = group.rows.map((r) => rowView(r, columns));
  const base = pickBase(rows);
  const rest = rows.filter((r) => r !== base);
  // 「한 곳」은 제품 전체 판매처 수 기준(12-04 리뷰): ×1 은 스마트스토어, ×2 는 로켓그로스처럼 묶음마다 판매처가 갈리면 두 곳에서 파는 제품이다
  const stores = new Set(rows.flatMap((r) => r.sells.map((s) => s.column)));
  const kind: ProductKind = stores.size >= 2 ? "compare" : stores.size === 1 ? "single" : "none";
  return {
    group, kind, rows, base, rest, store_count: stores.size,
    hidden_alert: rest.filter((r) => r.row.alert),
    max_spread: Math.max(0, ...rows.map((r) => r.row.compare.diff_pct ?? 0)),
  };
}

/** 금액 큰 순, 같으면 % 큰 순, 그다음 제품 이름 */
const fixOrder = (a: FixItem, b: FixItem) => b.diff_won - a.diff_won || b.diff_pct - a.diff_pct || a.product_key.localeCompare(b.product_key, "ko");

export function fixesOf(products: readonly ProductView[]): FixItem[] {
  const out: FixItem[] = [];
  for (const p of products) {
    for (const r of p.rows) {
      if (!r.row.alert || r.min === null || r.max === null) continue;
      const c = r.row.compare;
      out.push({
        product_key: p.group.product_key, bundle_qty: r.row.bundle_qty,
        dear_columns: r.sells.filter((s) => s.cell.unit_price === r.max).map((s) => s.column),
        cheap_columns: r.sells.filter((s) => s.cell.unit_price === r.min).map((s) => s.column),
        dear_unit: r.max, cheap_unit: r.min,
        diff_won: c.diff_won ?? r.max - r.min,
        diff_pct: c.diff_pct ?? round1(((r.max - r.min) / r.min) * 100),
        folded: r !== p.base,
      });
    }
  }
  return out.sort(fixOrder);
}

/** 판매처 순서(columns)를 지켜 제품을 세 갈래로 나누고 「고칠 것」을 만든다. 비교 제품은 차이 큰 순 */
export function classifyBoard(groups: readonly BoardGroup[], columns?: readonly string[]): BoardView {
  const all = groups.map((g) => productView(g, columns));
  const compare = all.filter((p) => p.kind === "compare")
    .map((p, i) => ({ p, i }))
    .sort((a, b) => b.p.max_spread - a.p.max_spread || a.i - b.i)
    .map(({ p }) => p);
  return {
    compare,
    single: all.filter((p) => p.kind === "single"),
    none: all.filter((p) => p.kind === "none"),
    fixes: fixesOf(all),
  };
}

/** 표에 그릴 판매처 열: 주어진 제품들의 대표 칸이 하나라도 있는 열(원래 순서) */
export function usedColumns(columns: readonly Column[], products: readonly ProductView[]): Column[] {
  const used = new Set(products.flatMap((p) => p.rows.flatMap((r) => r.sells.map((s) => s.column))));
  return columns.filter((c) => used.has(c.key));
}

/** 좁은 화면·카드용 짧은 판매처 이름 */
export function shortLabel(key: string, label: string): string {
  if (key === "coupang:seller") return "쿠팡 판매자";
  if (key === "coupang:rocket_growth") return "로켓그로스";
  return label.replace(/^카페24\s+/, "");
}

const COUNT_WORD: Record<number, string> = { 2: "두", 3: "세", 4: "네" };
/** 같은 값을 가진 판매처 묶음 이름: 하나면 그 이름, 쿠팡끼리 「쿠팡 두 곳」, 카페24 끼리 「카페24 두 몰」, 섞이면 짧은 이름을 「·」로 */
export function storeGroupName(keys: readonly string[], label: (key: string) => string): string {
  if (keys.length === 1) return label(keys[0]);
  const n = COUNT_WORD[keys.length] ?? String(keys.length);
  if (keys.every((k) => k.startsWith("coupang:"))) return `쿠팡 ${n} 곳`;
  if (keys.every((k) => k.startsWith("cafe24:"))) return `카페24 ${n} 몰`;
  return keys.map((k) => shortLabel(k, label(k))).join("·");
}

/** 「지금 파는 판매처가 없는 제품」 줄에 붙일 실제 상태(세트 판매 중인데 「판매처 없음」으로 보이지 않게) */
export function idleReason(p: Pick<ProductView, "group">): string {
  const cells = p.group.rows.flatMap((r) => Object.values(r.cells).flat().map((c) => ({ c, set: r.bundle_qty === null })));
  if (!cells.length) return "연결된 판매처 상품 없음";
  const parts: string[] = [];
  const setLive = cells.filter(({ c, set }) => set && c.on_sale && c.state === "판매 중" && !c.price_unknown);
  if (setLive.length) parts.push(`세트로 판매 중(개당가 비교 안 함) ${Math.min(...setLive.map(({ c }) => c.sale_price)).toLocaleString("ko-KR")}원부터`);
  const rest = cells.filter((x) => !setLive.includes(x)).map(({ c }) => c);
  if (rest.some((c) => c.price_unknown)) parts.push("0원(확인 필요)");
  if (rest.some((c) => c.promo && !c.price_unknown)) parts.push("이벤트·샘플가만");
  const states = [...new Set(rest.filter((c) => !c.price_unknown && !c.promo).map((c) => c.state))].filter((s) => s !== "판매 중");
  parts.push(...states);
  return parts.length ? parts.join(" · ") : "판매 중인 칸 없음";
}

/** 「차이 N% 이상만」: 고칠 것이 있을 때만 거른다(없으면 켜져 있어도 전체) */
export function shownCompare(compare: readonly ProductView[], alertOnly: boolean, fixCount: number): readonly ProductView[] {
  return alertOnly && fixCount > 0 ? compare.filter((p) => p.rows.some((r) => r.row.alert)) : compare;
}

/** 표 칸에 대표 칸이 없을 때 보일 말. null = 그 판매처에 연결된 상품 없음(빈칸) */
export interface CellStatus { text: string; warn: boolean; title: string }
export function cellStatus(row: BoardRow, column: string): CellStatus | null {
  const cells = row.cells[column] ?? [];
  if (!cells.length) return null;
  if (cells.some((c) => c.rep && c.on_sale && c.unit_price !== null)) return null;
  if (cells.some((c) => c.price_unknown)) return { text: "0원?", warn: true, title: "판매가 0원을 읽었습니다(못 읽은 값일 수 있음). 비교에서 뺐습니다" };
  if (row.bundle_qty === null && cells.some((c) => c.on_sale && c.state === "판매 중")) return { text: "세트", warn: false, title: "섞음 세트는 개당가를 내지 않습니다" };
  if (cells.some((c) => c.promo)) return { text: "이벤트가", warn: false, title: "이벤트·샘플가로 보여 비교에서 뺐습니다" };
  const states = [...new Set(cells.map((c) => c.state))].filter((s) => s !== "판매 중");
  const word = states[0] ?? "판매 안 함";
  return { text: word, warn: false, title: `판매처 상태: ${states.join(", ") || word}` };
}

/** 「판매 안 함·비교 제외」 한 줄 요약: 「품절 2 · 판매 중지 1」 */
export function reasonSummary(reasons: readonly string[]): string {
  const count = new Map<string, number>();
  for (const r of reasons) count.set(r, (count.get(r) ?? 0) + 1);
  return [...count.entries()].map(([k, v]) => `${k} ${v}`).join(" · ");
}

export { SPREAD_ALERT_PCT };
