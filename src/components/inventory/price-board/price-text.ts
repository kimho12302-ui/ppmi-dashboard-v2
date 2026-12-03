// 「가격」 보기 결론 문장 (2026-12-03 화면 리뷰: 범위 숫자 대신 「×3 스마트스토어가 쿠팡 로켓그로스보다 개당 1,267원(27%) 비쌈」).
import type { BoardGroup, BoardRow, Column } from "@/lib/price-board-core";
import { fmtInt } from "../inventory-ui";

export const bundleLabel = (b: number | null) => (b === null ? "세트" : `×${b}`);
export const pctLabel = (n: number | null | undefined) => (n === null || n === undefined ? "-" : `${n.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`);

/** 줄 하나의 비교 결론. 비교 대상이 없으면 null */
export function rowSentence(row: BoardRow, label: (key: string) => string): string | null {
  const c = row.compare;
  if (c.status === "none") return null;
  if (c.status === "same") return `${bundleLabel(row.bundle_qty)} 판매처끼리 개당가 같음`;
  return `${bundleLabel(row.bundle_qty)} ${label(c.dear_column!)}가 ${label(c.cheap_column!)}보다 개당 ${fmtInt(c.diff_won)}원(${pctLabel(c.diff_pct)}) 비쌈`;
}

/** 제품 머리줄 결론: 경보 난 줄 중 차이 가장 큰 줄의 문장. 없으면 null(화면은 흐린 「판매처 차이 없음」) */
export function groupSentence(g: BoardGroup, label: (key: string) => string): string | null {
  if (!g.alert) return null;
  const row = g.rows.find((r) => r.bundle_qty === g.top_bundle && r.alert);
  return row ? rowSentence(row, label) : null;
}

export const rowId = (g: BoardGroup, r: BoardRow) => `${g.product_key}|${r.bundle_qty ?? "set"}`;

export const columnLabelOf = (cols: readonly Column[]) => (key: string) => cols.find((c) => c.key === key)?.label ?? key;
