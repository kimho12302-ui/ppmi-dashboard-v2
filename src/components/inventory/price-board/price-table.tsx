"use client";

// 「가격」 보기 표(640px 이상). 2026-12-03 화면 리뷰 반영:
//   - 열 순서: 묶음(왼쪽 고정) · 개당가 차이 · 판매처들 · 원가·마진(원가가 하나라도 있을 때만)
//   - 제품 머리줄은 왼쪽 고정, 머리 행(thead)은 표 안에서 위 고정
//   - 판매처 칸은 대표값(판매 중 최저, 쿠팡 로켓그로스는 위너 우선)만 펼쳐 보이고 같은 판매처 다른 옵션·판매 안 함은 접는다
//   - 묶음 행 펼침은 첫 칸 버튼(키보드 가능). 펼치면 그 줄의 바뀐 가격 이력·연결 풀기
import { Fragment, useState } from "react";
import { quietHeadline, type BoardGroup, type BoardRow, type Cell, type Column } from "@/lib/price-board-core";
import { fmtSpeed } from "../inventory-ui";
import { PriceCell, FLAG_TONE, won } from "./price-cell";
import { PriceHistory, type UnlinkTarget } from "./price-history";
import { bundleLabel, groupSentence, pctLabel, rowId } from "./price-text";
import type { StockInfo } from "./types";

const days = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "-" : `${Math.round(n)}일`);

export function PriceTable({ groups, cols, label, stock, open, setOpen, busy, onUnlink, showCost }: {
  groups: readonly BoardGroup[]; cols: readonly Column[]; label: (k: string) => string; stock: Map<string, StockInfo>;
  open: string | null; setOpen: (id: string | null) => void; busy: boolean; onUnlink: (t: UnlinkTarget) => void; showCost: boolean;
}) {
  const span = cols.length + 2 + (showCost ? 1 : 0);
  return (
    <div className="border-t overflow-auto max-h-[75vh]">
      <table className="w-full text-xs">
        <thead className="sticky top-0 z-20 bg-card shadow-[0_1px_0_var(--border)]">
          <tr className="text-muted-foreground">
            <th scope="col" className="sticky left-0 z-30 bg-card text-left font-normal px-3 py-1.5 min-w-[96px]">묶음</th>
            <th scope="col" className="text-right font-normal px-2 py-1.5 whitespace-nowrap min-w-[92px]">개당가 차이</th>
            {cols.map((c) => (
              <th key={c.key} scope="col" className="text-left font-normal px-1.5 py-1.5 min-w-[150px] text-foreground whitespace-nowrap">{c.label}</th>
            ))}
            {showCost && <th scope="col" className="text-right font-normal px-3 whitespace-nowrap">원가 · 마진</th>}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const s = g.sku_no ? stock.get(g.sku_no) : undefined;
            const sentence = groupSentence(g, label);
            return (
              <Fragment key={g.product_key}>
                <tr className="border-b bg-muted/30">
                  <td colSpan={span} className="p-0">
                    <div className="sticky left-0 inline-flex max-w-[100vw] flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-1.5">
                      {/* 이름은 연결 이름(깨끗한 제품 이름). 위킵 이름은 마우스 올림 */}
                      <span className="font-semibold text-sm" title={s ? `위킵: ${s.name}` : undefined}>{g.product_key}</span>
                      {sentence
                        ? <span className="font-medium" style={{ color: FLAG_TONE.high.color }}>{sentence}</span>
                        : <span className="text-muted-foreground">{quietHeadline(g)}</span>}
                      {g.unit_cost !== null && <span className="num text-muted-foreground whitespace-nowrap">원가 {won(g.unit_cost)}</span>}
                      {s && <span className="num text-muted-foreground whitespace-nowrap">하루 출고 {fmtSpeed(s.per_day)} · 남은 날 {days(s.runway)}</span>}
                    </div>
                  </td>
                </tr>
                {g.rows.map((r) => {
                  const id = rowId(g, r);
                  return (
                    <Fragment key={id}>
                      <BundleRow id={id} row={r} cols={cols} active={open === id} showCost={showCost}
                        onToggle={() => setOpen(open === id ? null : id)} />
                      {open === id && (
                        <tr className="border-b"><td colSpan={span} className="p-0">
                          <PriceHistory row={r} columns={cols} busy={busy} label={label}
                            onUnlink={(c: Cell) => onUnlink({ cell: c, product_key: g.product_key, sku_no: g.sku_no, bundle_qty: r.bundle_qty })} />
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 판매처 열 하나: 대표 칸 + 접힌 「같은 판매처 옵션 N개」·「판매 안 함 N개」 */
export function ColumnCells({ cells, bundle, expanded, onExpand }: { cells: readonly Cell[]; bundle: number | null; expanded: boolean; onExpand: () => void }) {
  if (!cells.length) return <span className="text-muted-foreground">-</span>;
  const rep = cells.find((c) => c.rep) ?? null;
  const others = cells.filter((c) => c !== rep && c.on_sale);
  const off = cells.filter((c) => c !== rep && !c.on_sale);
  const head = rep ?? others[0] ?? null;
  const restOthers = others.filter((c) => c !== head);
  const hidden = restOthers.length + off.length;
  return (
    <div className="space-y-1">
      {head && <PriceCell cell={head} bundle={bundle} />}
      {expanded && [...restOthers, ...off].map((c) => <PriceCell key={c.listing} cell={c} bundle={bundle} />)}
      {hidden > 0 && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onExpand(); }} aria-expanded={expanded}
          className="min-h-7 rounded px-1.5 text-[11px] text-muted-foreground underline-offset-2 hover:bg-muted hover:text-foreground">
          {expanded ? "접기 ▾" : [restOthers.length ? `같은 판매처 옵션 ${restOthers.length}개` : null, off.length ? `판매 안 함 ${off.length}개` : null].filter(Boolean).join(" · ") + " ▸"}
        </button>
      )}
    </div>
  );
}

/** 비교 결과 칸: 판매처 2곳 미만이면 「비교 대상 없음」, 같으면 0%, 경보면 주의색 */
export function CompareText({ row }: { row: BoardRow }) {
  if (row.bundle_qty === null) return <span className="text-muted-foreground" title="섞음 세트는 개당가를 내지 않습니다">-</span>;
  if (row.compare.status === "none") return <span className="text-muted-foreground" title="판매 중인 판매처가 2곳 미만">비교 대상 없음</span>;
  return (
    <span className="num whitespace-nowrap" style={row.alert ? { color: FLAG_TONE.high.color, fontWeight: 600 } : undefined}
      title={`판매처 대표 개당가 ${won(row.compare.cheap_unit)} ~ ${won(row.compare.dear_unit)}`}>
      {row.compare.status === "same" ? "0%" : pctLabel(row.compare.diff_pct)}
    </span>
  );
}

function BundleRow({ id, row, cols, active, showCost, onToggle }: { id: string; row: BoardRow; cols: readonly Column[]; active: boolean; showCost: boolean; onToggle: () => void }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <tr className={`border-b align-top ${active ? "bg-muted/40" : ""}`} data-price-row={id}>
      <td className="sticky left-0 z-10 bg-card px-2 py-1.5 min-w-[96px]">
        <button type="button" onClick={onToggle} aria-expanded={active} aria-label={`${bundleLabel(row.bundle_qty)} 줄 바뀐 가격 이력 ${active ? "닫기" : "열기"}`}
          className="min-h-7 inline-flex items-center gap-1 rounded px-1.5 hover:bg-muted focus-visible:outline focus-visible:outline-2">
          <span aria-hidden className="text-muted-foreground">{active ? "▾" : "▸"}</span>
          <span className="num text-sm whitespace-nowrap">{bundleLabel(row.bundle_qty)}</span>
          {row.changes.length > 0 && <span className="text-[10px] text-muted-foreground whitespace-nowrap">변경 {row.changes.length}</span>}
        </button>
      </td>
      <td className="px-2 py-1.5 text-right"><CompareText row={row} /></td>
      {cols.map((c) => (
        <td key={c.key} className="px-1.5 py-1.5">
          <ColumnCells cells={row.cells[c.key] ?? []} bundle={row.bundle_qty} expanded={expanded} onExpand={() => setExpanded((v) => !v)} />
        </td>
      ))}
      {showCost && (
        <td className="num px-3 py-1.5 text-right whitespace-nowrap">
          {row.bundle_cost === null ? <span className="text-muted-foreground">-</span> : (
            <>
              <span className="block text-muted-foreground">원가 {won(row.bundle_cost)}</span>
              <span className="block" style={row.margin_min !== null && row.margin_min < 0 ? { color: "var(--sig-danger)" } : undefined}
                title="판매 중 최저 판매가 − 원가 × 묶음 수. 판매처 수수료·배송비 빼기 전">
                {won(row.margin_min)} ({pctLabel(row.margin_min_pct)})
              </span>
            </>
          )}
        </td>
      )}
    </tr>
  );
}
