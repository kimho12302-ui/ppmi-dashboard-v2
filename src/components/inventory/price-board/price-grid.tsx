"use client";

// 「가격」 보기 시안 B(2026-12-04 김호 선택 「깔끔한 표형」) 넓은 화면(1024px 이상) 표.
//   제품 × 판매처 열(지금 표에 보이는 판매처만). 기본은 ×1 묶음 한 줄(없으면 대표 칸 있는 가장 작은 묶음), 칸에는 개당가 숫자 하나.
//   비싼 칸(최저보다 기준% 이상)만 주황 배경 + 「+%」, 최저 칸은 색 없음. 맨 오른쪽 「차이」.
//   대표 칸이 없는 칸은 흐린 한 단어(품절·판매 중지·세트), 0원은 주황 「0원?」, 연결된 상품이 없으면 빈칸.
//   나머지 묶음은 「묶음 N개 더」로 접고, 숨은 묶음에 경보가 있으면 접힌 줄에 표시. 줄을 누르면 상세(price-detail.tsx).
//   제품 열은 왼쪽 고정, 머리 행은 표 안에서 위 고정(표 높이 75vh 안에서 스크롤).
import { Fragment } from "react";
import { SPREAD_ALERT_PCT, type Column } from "@/lib/price-board-core";
import { BRAND_LABEL } from "@/lib/inventory";
import { cellStatus, type ProductView, type RowView } from "@/lib/price-board-view";
import { fmtInt } from "../inventory-ui";
import { Chevron, FLAG_TONE } from "./price-cell";
import { PriceDetail } from "./price-detail";
import type { UnlinkTarget } from "./price-history";
import { bundleLabel, pctLabel, rowId } from "./price-text";
import type { StockInfo } from "./types";

export interface GridProps {
  products: readonly ProductView[];
  cols: readonly Column[];
  label: (k: string) => string;
  stock: Map<string, StockInfo>;
  open: string | null;
  setOpen: (id: string | null) => void;
  folds: ReadonlySet<string>;
  toggleFold: (productKey: string) => void;
  busy: boolean;
  onUnlink: (t: UnlinkTarget) => void;
}

/** 「차이」 칸 글: 판매처 2곳 이상이면 %, 한 곳이면 「한 곳」, 대표 칸이 없으면 이유 */
export function diffText(rv: RowView): { text: string; alert: boolean; quiet: boolean } {
  if (rv.sells.length >= 2) return { text: pctLabel(rv.row.compare.diff_pct ?? 0), alert: rv.row.alert, quiet: false };
  if (rv.sells.length === 1) return { text: "한 곳", alert: false, quiet: true };
  return { text: rv.row.bundle_qty === null ? "세트" : "판매 안 함", alert: false, quiet: true };
}

export function BrandTag({ p }: { p: ProductView }) {
  return <span className="ml-1.5 inline-block rounded border px-1 text-[11px] font-normal leading-4 text-muted-foreground align-middle">{BRAND_LABEL[p.group.brand]}</span>;
}

/** 바뀐 가격 기록이 있는 묶음 표시 */
export function ChangeMark({ rv }: { rv: RowView }) {
  if (!rv.row.changes.length) return null;
  return <span className="ml-1 inline-block rounded border px-1 text-[11px] font-normal leading-4 text-muted-foreground align-middle" title={`판매처에서 바뀐 가격 ${rv.row.changes.length}건(최근 180일). 줄을 누르면 이력`}>변경</span>;
}

export function HiddenNote({ p }: { p: ProductView }) {
  return p.hidden_alert.length
    ? <span className="font-medium" style={{ color: FLAG_TONE.high.color }}>{p.hidden_alert.map((r) => bundleLabel(r.row.bundle_qty)).join(" ")}에 {SPREAD_ALERT_PCT}% 이상 차이</span>
    : <span className="text-muted-foreground">숨은 묶음 차이 없음</span>;
}

const STICKY = "sticky left-0 z-10 bg-card";
/** 고정 칸 배경: 펼친 줄(bg-muted/40)과 같은 색을 불투명하게(가로로 밀린 칸이 비치지 않게) */
const OPEN_BG = "[background:color-mix(in_oklab,var(--muted)_40%,var(--card))]";

export function PriceGrid({ products, cols, label, stock, open, setOpen, folds, toggleFold, busy, onUnlink }: GridProps) {
  const span = cols.length + 4;
  return (
    <div className="relative max-h-[75vh] overflow-auto">
      <table className="w-full min-w-[860px] table-fixed text-sm">
        <colgroup>
          <col className="w-[26%]" />
          <col className="w-16" />
          {cols.map((c) => <col key={c.key} />)}
          <col className="w-24" />
          <col className="w-9" />
        </colgroup>
        <thead className="sticky top-0 z-20 bg-card text-xs text-muted-foreground shadow-[0_1px_0_var(--border)]">
          <tr>
            <th scope="col" className={`${STICKY} z-30 px-4 py-2.5 text-left font-normal`}>제품</th>
            <th scope="col" className="px-1 py-2.5 text-left font-normal">묶음</th>
            {cols.map((c) => <th key={c.key} scope="col" className="px-2 py-2.5 text-right font-normal whitespace-nowrap">{c.label}</th>)}
            <th scope="col" className="px-2 py-2.5 text-right font-normal">차이</th>
            <th scope="col"><span className="sr-only">펼치기</span></th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => {
            const folded = !folds.has(p.group.product_key);
            return (
              <Fragment key={p.group.product_key}>
                <Line p={p} rv={p.base} first cols={cols} label={label} stock={stock} open={open} setOpen={setOpen} busy={busy} onUnlink={onUnlink} span={span} />
                {p.rest.length > 0 && (
                  <tr className={folded ? "border-b" : ""}>
                    <td colSpan={span} className="px-4 pb-2 pt-0">
                      <button type="button" onClick={() => toggleFold(p.group.product_key)} aria-expanded={!folded}
                        className="sticky left-4 min-h-7 inline-flex flex-wrap items-center gap-x-3 rounded px-1 text-xs hover:bg-muted focus-visible:outline focus-visible:outline-2">
                        <span aria-hidden className="text-muted-foreground">{folded ? "+" : "−"}</span>
                        <span>묶음 {p.rest.length}개 더 ({p.rest.map((r) => bundleLabel(r.row.bundle_qty)).join(" ")})</span>
                        <HiddenNote p={p} />
                      </button>
                    </td>
                  </tr>
                )}
                {!folded && p.rest.map((rv, i) => (
                  <Line key={rowId(p.group, rv.row)} p={p} rv={rv} first={false} last={i === p.rest.length - 1} cols={cols} label={label} stock={stock}
                    open={open} setOpen={setOpen} busy={busy} onUnlink={onUnlink} span={span} />
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Line({ p, rv, first, last = false, cols, label, stock, open, setOpen, busy, onUnlink, span }: {
  p: ProductView; rv: RowView; first: boolean; last?: boolean; cols: readonly Column[]; label: (k: string) => string; stock: Map<string, StockInfo>;
  open: string | null; setOpen: (id: string | null) => void; busy: boolean; onUnlink: (t: UnlinkTarget) => void; span: number;
}) {
  const id = rowId(p.group, rv.row);
  const isOpen = open === id;
  const toggle = () => setOpen(isOpen ? null : id);
  const d = diffText(rv);
  // 제품 첫 줄 아래 접힌 줄이 없고 마지막 묶음 줄이면 제품 경계선
  const border = (first && p.rest.length === 0) || last ? "border-b" : "";
  return (
    <>
      <tr data-price-row={id} onClick={toggle}
        className={`group cursor-pointer align-middle hover:bg-muted/40 ${isOpen ? "bg-muted/40" : ""} ${isOpen ? "" : border}`}>
        <td className={`${STICKY} px-4 py-2.5 ${isOpen ? OPEN_BG : ""} group-hover:[background:color-mix(in_oklab,var(--muted)_40%,var(--card))]`}>
          <button type="button" onClick={(e) => { e.stopPropagation(); toggle(); }} aria-expanded={isOpen}
            className="min-h-7 w-full text-left leading-snug rounded focus-visible:outline focus-visible:outline-2">
            {first ? <span className="font-semibold">{p.group.product_key}<BrandTag p={p} /></span> : <span className="sr-only">{p.group.product_key}</span>}
            <span className="sr-only"> {bundleLabel(rv.row.bundle_qty)} 상세</span>
          </button>
        </td>
        <td className="num px-1 py-2.5 text-xs whitespace-nowrap">{bundleLabel(rv.row.bundle_qty)}<ChangeMark rv={rv} /></td>
        {cols.map((c) => {
          const s = rv.sells.find((x) => x.column === c.key);
          if (!s) {
            const st = cellStatus(rv.row, c.key);
            return (
              <td key={c.key} className="px-2 py-2.5 text-right text-xs" title={st?.title}>
                {st && <span style={st.warn ? { color: FLAG_TONE.high.color, fontWeight: 600 } : undefined} className={st.warn ? "" : "text-muted-foreground"}>{st.text}</span>}
              </td>
            );
          }
          return (
            <td key={c.key} className="px-1.5 py-1.5 text-right">
              {s.dear ? (
                <span className="block rounded-md border px-2 py-1" style={{ background: FLAG_TONE.high.surface, borderColor: FLAG_TONE.high.border, color: FLAG_TONE.high.color }}
                  title={`${c.label} 개당 ${fmtInt(s.cell.unit_price)}원, 최저보다 ${pctLabel(s.over_pct)} 비쌈`}>
                  <span className="num block text-[17px] font-semibold leading-tight">{fmtInt(s.cell.unit_price)}</span>
                  <span className="num block text-xs font-medium">+{pctLabel(s.over_pct)}</span>
                </span>
              ) : (
                <span className="num block px-2 text-base font-semibold" title={`${c.label} 개당 ${fmtInt(s.cell.unit_price)}원`}>{fmtInt(s.cell.unit_price)}</span>
              )}
            </td>
          );
        })}
        <td className="num px-2 py-2.5 text-right" style={d.alert ? { color: FLAG_TONE.high.color, fontWeight: 600 } : undefined}>
          <span className={d.quiet ? "text-xs text-muted-foreground" : ""}>{d.text}</span>
        </td>
        <td className="pr-3 text-right" aria-hidden><Chevron open={isOpen} /></td>
      </tr>
      {isOpen && (
        <tr className={border}>
          <td colSpan={span} className="px-4 pb-3">
            <PriceDetail group={p.group} rv={rv} label={label} stock={p.group.sku_no ? stock.get(p.group.sku_no) : undefined} busy={busy} onUnlink={onUnlink} compact={false} />
          </td>
        </tr>
      )}
    </>
  );
}
