// 「가격」 보기 글자 조각: 묶음 표기(×2·세트), % 표기, 줄 id, 판매처 열 이름.
import { bundleLabel, pctLabel, type BoardGroup, type BoardRow, type Column } from "@/lib/price-board-core";

export { bundleLabel, pctLabel };

export const rowId = (g: Pick<BoardGroup, "product_key">, r: Pick<BoardRow, "bundle_qty">) => `${g.product_key}|${r.bundle_qty ?? "set"}`;

export const columnLabelOf = (cols: readonly Column[]) => (key: string) => cols.find((c) => c.key === key)?.label ?? key;
