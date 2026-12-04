"use client";

// 「가격」 보기 시안 B 좁은 화면(1024px 미만, 2026-12-04): 표 대신 제품 카드. 카드 안은 「판매처: 개당가」 목록,
// 비싼 곳(최저보다 15% 이상)만 주황 상자 + 「+%」. 카드 머리를 누르면 상세(price-detail.tsx compact), 나머지 묶음은 「묶음 N개 더」로 접는다.
import type { ReactNode } from "react";
import type { Column } from "@/lib/price-board-core";
import { cellStatus, shortLabel, type ProductView, type RowView } from "@/lib/price-board-view";
import { fmtInt } from "../inventory-ui";
import { Chevron, FLAG_TONE } from "./price-cell";
import { PriceDetail } from "./price-detail";
import { BrandTag, ChangeMark, HiddenNote, diffText, type GridProps } from "./price-grid";
import { bundleLabel, pctLabel, rowId } from "./price-text";

export function PriceMobile({ products, cols, label, stock, open, setOpen, folds, toggleFold, busy, onUnlink }: GridProps) {
  return (
    <div className="divide-y">
      {products.map((p) => {
        const folded = !folds.has(p.group.product_key);
        return (
          <div key={p.group.product_key} className="py-1">
            <Block p={p} rv={p.base} first cols={cols} label={label} open={open} setOpen={setOpen}
              detail={(rv) => <PriceDetail group={p.group} rv={rv} label={label} stock={p.group.sku_no ? stock.get(p.group.sku_no) : undefined} busy={busy} onUnlink={onUnlink} compact />} />
            {p.rest.length > 0 && (
              <button type="button" onClick={() => toggleFold(p.group.product_key)} aria-expanded={!folded}
                className="min-h-9 mx-3 flex flex-wrap items-center gap-x-3 text-left text-xs">
                <span aria-hidden className="text-muted-foreground">{folded ? "+" : "−"}</span>
                <span>묶음 {p.rest.length}개 더 ({p.rest.map((r) => bundleLabel(r.row.bundle_qty)).join(" ")})</span>
                <HiddenNote p={p} />
              </button>
            )}
            {!folded && p.rest.map((rv) => (
              <Block key={rowId(p.group, rv.row)} p={p} rv={rv} first={false} cols={cols} label={label} open={open} setOpen={setOpen}
                detail={(r) => <PriceDetail group={p.group} rv={r} label={label} stock={p.group.sku_no ? stock.get(p.group.sku_no) : undefined} busy={busy} onUnlink={onUnlink} compact />} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Block({ p, rv, first, cols, label, open, setOpen, detail }: {
  p: ProductView; rv: RowView; first: boolean; cols: readonly Column[]; label: (k: string) => string;
  open: string | null; setOpen: (id: string | null) => void; detail: (rv: RowView) => ReactNode;
}) {
  const id = rowId(p.group, rv.row);
  const isOpen = open === id;
  const d = diffText(rv);
  const order = cols.map((c) => c.key);
  const sells = [...rv.sells].sort((a, b) => order.indexOf(a.column) - order.indexOf(b.column));
  return (
    <div data-price-row={id} className={isOpen ? "bg-muted/30" : ""}>
      <button type="button" onClick={() => setOpen(isOpen ? null : id)} aria-expanded={isOpen}
        className="w-full px-3 py-2 text-left focus-visible:outline focus-visible:outline-2">
        <span className="flex items-center gap-2">
          <span className={`min-w-0 flex-1 ${first ? "font-semibold" : "num text-sm font-medium"}`}>
            {first ? <>{p.group.product_key}<BrandTag p={p} /></> : <><span className="sr-only">{p.group.product_key} </span>{bundleLabel(rv.row.bundle_qty)}</>}
            <ChangeMark rv={rv} />
          </span>
          {first && <span className="num text-xs text-muted-foreground">{bundleLabel(rv.row.bundle_qty)}</span>}
          <Chevron open={isOpen} />
        </span>
        <span className="mt-1.5 block space-y-1">
          {sells.map((s) => (
            <span key={s.column} className="flex items-baseline justify-between gap-2 rounded-md border px-2 py-1"
              style={s.dear ? { background: FLAG_TONE.high.surface, borderColor: FLAG_TONE.high.border, color: FLAG_TONE.high.color } : { borderColor: "transparent" }}>
              <span className="text-xs">{shortLabel(s.column, label(s.column))}</span>
              <span className="num text-base font-semibold">{fmtInt(s.cell.unit_price)}{s.dear && <span className="ml-1 text-xs font-medium">+{pctLabel(s.over_pct)}</span>}</span>
            </span>
          ))}
          {cols.filter((c) => !rv.sells.some((s) => s.column === c.key)).map((c) => {
            const st = cellStatus(rv.row, c.key);
            return st && (
              <span key={c.key} className="flex items-baseline justify-between gap-2 px-2 text-xs" title={st.title}>
                <span className="text-muted-foreground">{shortLabel(c.key, label(c.key))}</span>
                <span style={st.warn ? { color: FLAG_TONE.high.color, fontWeight: 600 } : undefined} className={st.warn ? "" : "text-muted-foreground"}>{st.text}</span>
              </span>
            );
          })}
          <span className="block text-right text-xs text-muted-foreground">
            {d.quiet ? (d.text === "한 곳" ? "한 곳에서만 판매" : d.text) : <>판매처 차이 <b className="num" style={d.alert ? { color: FLAG_TONE.high.color } : { color: "var(--foreground)" }}>{d.text}</b></>}
          </span>
        </span>
      </button>
      {isOpen && <div className="px-3 pb-3">{detail(rv)}</div>}
    </div>
  );
}
