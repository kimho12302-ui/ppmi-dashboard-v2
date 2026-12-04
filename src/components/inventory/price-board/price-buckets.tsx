"use client";

// 「가격」 보기 시안 B 아래 접힌 한 줄 세 개(2026-12-04): 한 곳에서만 파는 제품 · 지금 파는 판매처가 없는 제품 · 연결 안 된 판매중 상품.
// 앞 두 묶음도 줄을 누르면 같은 상세(price-detail.tsx)가 열린다(잘못된 자동 연결을 여기서도 풀 수 있게).
import { useState, type ReactNode } from "react";
import { idleReason, shortLabel, type ProductView } from "@/lib/price-board-view";
import { fmtInt } from "../inventory-ui";
import { PriceDetail } from "./price-detail";
import { BrandTag } from "./price-grid";
import type { UnlinkTarget } from "./price-history";
import { bundleLabel, rowId } from "./price-text";
import type { StockInfo } from "./types";

export function Bucket({ title, sub, open, onToggle, tour, children }: {
  title: ReactNode; sub: ReactNode; open: boolean; onToggle: () => void; tour?: string; children: ReactNode;
}) {
  return (
    <section data-tour={tour} className="rounded-xl border bg-card overflow-hidden">
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="min-h-11 w-full flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-3 text-left hover:bg-muted/40 focus-visible:outline focus-visible:outline-2">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs text-muted-foreground">{sub}</span>
        <span aria-hidden className="ml-auto text-muted-foreground">{open ? "⌄" : "›"}</span>
      </button>
      {open && <div className="border-t">{children}</div>}
    </section>
  );
}

export function ProductList({ products, mode, label, stock, busy, onUnlink }: {
  products: readonly ProductView[]; mode: "single" | "none"; label: (k: string) => string; stock: Map<string, StockInfo>;
  busy: boolean; onUnlink: (t: UnlinkTarget) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (!products.length) return <p className="px-4 py-3 text-xs text-muted-foreground">없음</p>;
  return (
    <ul className="divide-y">
      {products.map((p) => {
        const key = p.group.product_key;
        const isOpen = open === key;
        const rv = p.base;
        const s = rv.sells[0];
        return (
          <li key={key} data-price-row={rowId(p.group, rv.row)}>
            <button type="button" onClick={() => setOpen(isOpen ? null : key)} aria-expanded={isOpen}
              className="min-h-10 w-full grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_16px] items-center gap-x-3 px-4 py-2 text-left text-sm hover:bg-muted/40 focus-visible:outline focus-visible:outline-2">
              <span className="min-w-0"><span className="font-medium">{key}</span><BrandTag p={p} /></span>
              {mode === "single" && s ? (
                <>
                  <span className="hidden sm:block text-xs text-muted-foreground truncate">{label(s.column)} {bundleLabel(rv.row.bundle_qty)}</span>
                  <span className="num text-right font-semibold">
                    <span className="sm:hidden mr-1 text-xs font-normal text-muted-foreground">{shortLabel(s.column, label(s.column))} {bundleLabel(rv.row.bundle_qty)}</span>
                    {fmtInt(s.cell.unit_price)}
                  </span>
                </>
              ) : (
                <>
                  <span className="hidden sm:block text-xs text-muted-foreground truncate">{idleReason(p)}</span>
                  <span className="sm:hidden text-right text-xs text-muted-foreground">{idleReason(p)}</span>
                  <span className="hidden sm:block" />
                </>
              )}
              <span aria-hidden className="hidden sm:block text-muted-foreground">{isOpen ? "⌄" : "›"}</span>
            </button>
            {isOpen && (
              <div className="space-y-2 px-4 pb-3">
                {p.rows.map((r) => (
                  <div key={rowId(p.group, r.row)}>
                    <div className="hidden sm:block">
                      <PriceDetail group={p.group} rv={r} label={label} stock={p.group.sku_no ? stock.get(p.group.sku_no) : undefined} busy={busy} onUnlink={onUnlink} compact={false} />
                    </div>
                    <div className="sm:hidden">
                      <PriceDetail group={p.group} rv={r} label={label} stock={p.group.sku_no ? stock.get(p.group.sku_no) : undefined} busy={busy} onUnlink={onUnlink} compact />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
