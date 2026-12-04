"use client";

// 「가격」 보기 상세 안: 묶음 줄의 바뀐 가격 이력(ChangeLog)과 「연결 풀기」 단추(한 번 더 묻는다).
// 2026-12-04 시안 B: 연결된 상품 목록은 상세 표(price-detail.tsx)로 옮기고 이 파일은 이력·풀기 단추만 둔다.
import { useState } from "react";
import type { BoardRow, Cell } from "@/lib/price-board-core";
import { PRICE_FIELD_LABEL, columnKey } from "@/lib/price-board-core";
import { fmtInt } from "../inventory-ui";

export interface UnlinkTarget { cell: Cell; product_key: string; sku_no: string | null; bundle_qty: number | null }

/** 판매처에서 바뀐 가격(최근 180일) */
export function ChangeLog({ row, label }: { row: BoardRow; label: (key: string) => string }) {
  const cells = Object.values(row.cells).flat();
  const nameOf = (c: { channel: string; store: string; product_id: string; option_id: string }) =>
    cells.find((x) => x.channel === c.channel && x.store === c.store && x.product_id === c.product_id && x.option_id === c.option_id);
  return (
    <div className="text-xs">
      <p className="mb-1 font-medium">바뀐 가격 <span className="font-normal text-muted-foreground">(최근 180일, 판매처에서 바뀐 것)</span></p>
      {row.changes.length === 0 ? <p className="text-muted-foreground">기록 없음. 아침 수집이 전날과 다른 값을 읽으면 여기 쌓입니다.</p> : (
        <div className="relative overflow-x-auto">
          <table className="w-full">
            <thead className="text-muted-foreground"><tr><th className="text-left font-normal py-0.5">날짜</th><th className="text-left font-normal">판매처</th><th className="text-left font-normal">상품</th><th className="text-left font-normal">칸</th><th className="text-right font-normal">전 → 후</th></tr></thead>
            <tbody>
              {row.changes.map((c, i) => {
                const cell = nameOf(c);
                return (
                  <tr key={`${c.id ?? i}`} className="border-t border-border/60">
                    <td className="num py-0.5 pr-2 whitespace-nowrap">{c.snap_date}</td>
                    <td className="pr-2 whitespace-nowrap">{label(columnKey({ channel: c.channel, store: c.store, sales_type: cell?.sales_type ?? null }))}</td>
                    <td className="max-w-[260px] truncate pr-2" title={[cell?.product_name, cell?.option_name].filter(Boolean).join(" · ")}>{cell?.product_name ?? c.product_id}</td>
                    <td className="pr-2">{PRICE_FIELD_LABEL[c.field]}</td>
                    <td className="num text-right whitespace-nowrap">{fmtInt(c.before)} → {fmtInt(c.after)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** 「연결 풀기」: 누르면 「연결을 풀까요? 풀기 · 취소」 */
export function UnlinkButton({ busy, onConfirm }: { busy: boolean; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <span className="text-foreground">연결을 풀까요?</span>
        <button type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); setAsking(false); onConfirm(); }}
          className="min-h-7 rounded border px-2 text-foreground hover:bg-muted disabled:opacity-50">풀기</button>
        <button type="button" onClick={(e) => { e.stopPropagation(); setAsking(false); }}
          className="min-h-7 rounded px-2 text-muted-foreground hover:bg-muted">취소</button>
      </span>
    );
  }
  return (
    <button type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); setAsking(true); }}
      className="min-h-7 rounded text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground disabled:opacity-50">연결 풀기</button>
  );
}
