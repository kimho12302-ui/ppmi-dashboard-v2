"use client";

// 「가격」 보기 좁은 화면(640px 미만): 표 대신 제품 카드 안 세로 목록(판매처 이름 + 판매가 + 개당가). 2026-12-03 화면 리뷰
// 2026-12-04 화면 리뷰: 판매처 줄을 누르면 연결 근거(자동이면 위킵 매칭, 아니면 직접 확인)와 「연결 풀기」가 펼쳐진다(마우스 올림이 없는 화면)
import { useState, type ReactNode } from "react";
import { quietHeadline, type BoardGroup, type BoardRow, type Cell, type Column } from "@/lib/price-board-core";
import { AutoMark, FLAG_TONE, LinkIcon, won } from "./price-cell";
import { CompareText } from "./price-table";
import { bundleLabel, groupSentence } from "./price-text";
import type { UnlinkTarget } from "./price-history";

interface MobileProps {
  groups: readonly BoardGroup[];
  cols: readonly Column[];
  label: (k: string) => string;
  busy?: boolean;
  onUnlink?: (t: UnlinkTarget) => void;
}

export function PriceMobile({ groups, cols, label, busy = false, onUnlink }: MobileProps) {
  return (
    <div className="border-t divide-y">
      {groups.map((g) => {
        const sentence = groupSentence(g, label);
        return (
          <div key={g.product_key} className="px-3 py-2 space-y-2">
            <div>
              <p className="font-semibold text-sm">{g.product_key}</p>
              {sentence
                ? <p className="text-xs font-medium" style={{ color: FLAG_TONE.high.color }}>{sentence}</p>
                : <p className="text-xs text-muted-foreground">{quietHeadline(g)}</p>}
            </div>
            {g.rows.map((r) => (
              <MobileRow key={r.bundle_qty ?? "set"} row={r} cells={cols.flatMap((c) => r.cells[c.key] ?? [])} label={label}
                compare={<CompareText row={r} />} busy={busy}
                onUnlink={onUnlink ? (c) => onUnlink({ cell: c, product_key: g.product_key, sku_no: g.sku_no, bundle_qty: r.bundle_qty }) : undefined} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function MobileRow({ row, cells, label, compare, busy, onUnlink }: {
  row: BoardRow; cells: readonly Cell[]; label: (k: string) => string; compare: ReactNode; busy: boolean; onUnlink?: (c: Cell) => void;
}) {
  const bundle = row.bundle_qty;
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const main = cells.filter((c) => c.rep);
  const rest = cells.filter((c) => !c.rep);
  const shown = all ? [...main, ...rest] : main.length ? main : rest.slice(0, 1);
  const hidden = cells.length - shown.length;
  const toggle = (k: string) => { setAsking(false); setOpen((v) => (v === k ? null : k)); };
  return (
    <div className="rounded-md border">
      <div className="flex items-center justify-between px-2 py-1 text-xs bg-muted/30">
        <span className="num font-medium">{bundleLabel(bundle)}</span>
        <span className="text-[11px]">{compare}</span>
      </div>
      <ul className="divide-y text-xs">
        {shown.map((c) => {
          const tone = c.flag && c.on_sale ? FLAG_TONE[c.flag] : null;
          const isOpen = open === c.listing;
          return (
            <li key={c.listing} className={c.on_sale ? "" : "text-muted-foreground"} style={tone ? { background: tone.surface } : undefined}>
              <div className="flex items-center gap-2 px-2 py-1">
                <button type="button" onClick={() => toggle(c.listing)} aria-expanded={isOpen}
                  className="min-h-7 flex min-w-0 flex-1 items-center gap-2 text-left" aria-label={`${label(c.column)} 연결 근거 ${isOpen ? "접기" : "보기"}`}>
                  <span className="w-24 shrink-0 truncate">{label(c.column)}</span>
                  {c.auto && <AutoMark />}
                  <span className="num flex-1 text-right whitespace-nowrap">
                    {c.price_unknown ? "0원(확인 필요)" : won(c.sale_price)}
                    {bundle !== null && bundle > 1 && c.unit_price !== null && <span className="block text-[10px]" style={tone ? { color: tone.color } : undefined}>개당 {won(c.unit_price)}</span>}
                  </span>
                  {c.promo && <span className="text-[10px]" style={{ color: "var(--sig-warn)" }}>이벤트·샘플가</span>}
                  {c.state !== "판매 중" && <span className="text-[10px]" title={c.status ?? undefined}>{c.state}</span>}
                </button>
                <span className="ml-1"><LinkIcon url={c.url} /></span>
              </div>
              {isOpen && (
                <div className="space-y-1 border-t bg-muted/20 px-2 py-1.5 text-[11px] text-muted-foreground">
                  <p className="text-foreground">{c.product_name}{c.option_name ? ` · ${c.option_name}` : ""}</p>
                  {c.auto ? (
                    <>
                      <p>위킵 매칭으로 자동 연결(직접 확인 아님): {c.auto.summary}</p>
                      {c.auto.basis.map((b) => <p key={b}>{b}</p>)}
                    </>
                  ) : <p>직접 확인으로 연결한 상품</p>}
                  {onUnlink && (asking ? (
                    <span className="flex items-center gap-1">
                      <span className="text-foreground">연결을 풀까요?</span>
                      <button type="button" disabled={busy} onClick={() => { setAsking(false); setOpen(null); onUnlink(c); }}
                        className="min-h-7 rounded border px-2 text-foreground hover:bg-muted disabled:opacity-50">풀기</button>
                      <button type="button" onClick={() => setAsking(false)} className="min-h-7 rounded px-2 hover:bg-muted">취소</button>
                    </span>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => setAsking(true)}
                      className="min-h-7 rounded px-0 underline underline-offset-2 hover:text-foreground disabled:opacity-50">연결 풀기</button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="min-h-7 w-full px-2 text-left text-[11px] text-muted-foreground hover:bg-muted">
          {all ? "접기 ▾" : `다른 옵션·판매 안 함 ${hidden}개 ▸`}
        </button>
      )}
    </div>
  );
}
