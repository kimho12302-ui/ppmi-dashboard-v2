// 「가격」 보기 결론 문장 (2026-12-03 화면 리뷰: 범위 숫자 대신 「×3 스마트스토어가 쿠팡 로켓그로스보다 개당 1,267원(27%) 비쌈」).
// 문장 규칙(받침에 맞춘 이/가 포함)은 시험하려고 src/lib/price-board-core.ts rowSentence 에 둔다.
import { bundleLabel, pctLabel, rowSentence, type BoardGroup, type BoardRow, type Column } from "@/lib/price-board-core";

export { bundleLabel, pctLabel, rowSentence };

/** 제품 머리줄 결론: 경보 난 줄 중 차이 가장 큰 줄의 문장. 없으면 null(화면은 흐린 「판매처 차이 없음」) */
export function groupSentence(g: BoardGroup, label: (key: string) => string): string | null {
  if (!g.alert) return null;
  const row = g.rows.find((r) => r.bundle_qty === g.top_bundle && r.alert);
  return row ? rowSentence(row, label) : null;
}

export const rowId = (g: BoardGroup, r: BoardRow) => `${g.product_key}|${r.bundle_qty ?? "set"}`;

export const columnLabelOf = (cols: readonly Column[]) => (key: string) => cols.find((c) => c.key === key)?.label ?? key;
