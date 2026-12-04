"use client";

// 「가격」 보기 시안 B 좁은 화면(640px 미만, 2026-12-04): 표 대신 제품 카드. 카드 안은 「판매처: 개당가」 목록,
// 비싼 곳(최저보다 15% 이상)만 주황 상자 + 「+%」. 카드 머리를 누르면 상세(price-detail.tsx compact), 나머지 묶음은 「묶음 N개 더」로 접는다.
import type { ReactNode } from "react";
import type { Column } from "@/lib/price-board-core";
import { shortLabel, type ProductView, type RowView } from "@/lib/price-board-view";
import { fmtInt } from "../inventory-ui";
import { FLAG_TONE } from "./price-cell";
import { PriceDetail } from "./price-detail";
import { BrandTag, HiddenNote, diffText, type GridProps } from "./price-grid";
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
        aria-label={`${p.group.product_key} ${bundleLabel(rv.row.bundle_qty)} 상세 ${isOpen ? "닫기" : "열기"}`}
        className="w-full px-3 py-2 text-left focus-visible:outline focus-visible:outline-2">
        <span className="flex items-center gap-2">
          <span className={`min-w-0 flex-1 ${first ? "font-semibold" : "num text-sm font-medium"}`}>
            {first ? <>{p.group.product_key}<BrandTag p={p} /></> : bundleLabel(rv.row.bundle_qty)}
          </span>
          {first && <span className="num text-xs text-muted-foreground">{bundleLabel(rv.row.bundle_qty)}</span>}
          <span aria-hidden className="text-muted-foreground">{isOpen ? "⌄" : "›"}</span>
        </span>
        <span className="mt-1.5 block space-y-1">
          {sells.map((s) => (
            <span key={s.column} className="flex items-baseline justify-between gap-2 rounded-md border px-2 py-1"
              style={s.dear ? { background: FLAG_TONE.high.surface, borderColor: FLAG_TONE.high.border, color: FLAG_TONE.high.color } : { borderColor: "transparent" }}>
              <span className="text-xs">{shortLabel(s.column, label(s.column))}</span>
              <span className="num font-semibold">{fmtInt(s.cell.unit_price)}{s.dear && <span className="ml-1 text-[11px] font-normal">+{pctLabel(s.over_pct)}</span>}</span>
            </span>
          ))}
          <span className="block text-right text-xs text-muted-foreground">
            {d.quiet ? (d.text === "한 곳" ? "한 곳에서만 판매" : d.text) : <>판매처 차이 <b className="num" style={d.alert ? { color: FLAG_TONE.high.color } : { color: "var(--foreground)" }}>{d.text}</b></>}
          </span>
        </span>
      </button>
      {isOpen && <div className="px-3 pb-3">{detail(rv)}</div>}
    </div>
  );
}
