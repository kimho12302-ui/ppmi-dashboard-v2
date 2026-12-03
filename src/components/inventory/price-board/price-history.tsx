"use client";

// 「가격」 보기: 묶음 행을 누르면 그 행의 변경 이력과 연결된 판매처 상품 목록(연결 풀기).
import type { BoardRow, Cell, Column } from "@/lib/price-board-core";
import { PRICE_FIELD_LABEL, columnKey } from "@/lib/price-board-core";
import { fmtInt } from "../inventory-ui";

export function PriceHistory({ row, columns, onUnlink, busy }: {
  row: BoardRow; columns: readonly Column[]; busy: boolean;
  onUnlink: (cell: Cell) => void;
}) {
  const label = (key: string) => columns.find((c) => c.key === key)?.label ?? key;
  const cells = Object.values(row.cells).flat();
  const nameOf = (c: { channel: string; store: string; product_id: string; option_id: string }) =>
    cells.find((x) => x.channel === c.channel && x.store === c.store && x.product_id === c.product_id && x.option_id === c.option_id);
  return (
    <div className="space-y-3 bg-muted/20 px-3 py-3 text-xs">
      <div>
        <p className="mb-1 font-medium">바뀐 가격 (최근 180일, 판매처에서 바뀐 것)</p>
        {row.changes.length === 0 ? <p className="text-muted-foreground">기록 없음. 아침 수집이 전날과 다른 값을 읽으면 여기 쌓입니다.</p> : (
          <table className="w-full">
            <thead className="text-muted-foreground"><tr><th className="text-left font-normal py-0.5">날짜</th><th className="text-left font-normal">판매처</th><th className="text-left font-normal">상품</th><th className="text-left font-normal">칸</th><th className="text-right font-normal">전 → 후</th></tr></thead>
            <tbody>
              {row.changes.map((c, i) => {
                const cell = nameOf(c);
                return (
                  <tr key={`${c.id ?? i}`} className="border-t border-border/60">
                    <td className="num py-0.5">{c.snap_date}</td>
                    <td>{label(columnKey({ channel: c.channel, store: c.store, sales_type: cell?.sales_type ?? null }))}</td>
                    <td className="max-w-[260px] truncate" title={[cell?.product_name, cell?.option_name].filter(Boolean).join(" · ")}>{cell?.product_name ?? c.product_id}</td>
                    <td>{PRICE_FIELD_LABEL[c.field]}</td>
                    <td className="num text-right">{fmtInt(c.before)} → {fmtInt(c.after)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <div>
        <p className="mb-1 font-medium">이 줄에 연결된 판매처 상품</p>
        <ul className="space-y-0.5">
          {cells.map((c) => (
            <li key={c.listing} className="flex items-center gap-2">
              <span className="text-muted-foreground w-28 shrink-0">{label(c.column)}</span>
              <span className="truncate">{c.product_name}{c.option_name ? ` · ${c.option_name}` : ""}</span>
              <button type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); onUnlink(c); }}
                className="ml-auto shrink-0 underline underline-offset-2 text-muted-foreground hover:text-foreground disabled:opacity-50">연결 풀기</button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
