"use client";

// 「가격」 보기 좁은 화면(640px 미만): 표 대신 제품 카드 안 세로 목록(판매처 이름 + 판매가 + 개당가). 2026-12-03 화면 리뷰
import { useState, type ReactNode } from "react";
import { quietHeadline, type BoardGroup, type Cell, type Column } from "@/lib/price-board-core";
import { FLAG_TONE, LinkIcon, won } from "./price-cell";
import { CompareText } from "./price-table";
import { bundleLabel, groupSentence } from "./price-text";

export function PriceMobile({ groups, cols, label }: { groups: readonly BoardGroup[]; cols: readonly Column[]; label: (k: string) => string }) {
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
              <MobileRow key={r.bundle_qty ?? "set"} bundle={r.bundle_qty} cells={cols.flatMap((c) => r.cells[c.key] ?? [])} label={label}
                compare={<CompareText row={r} />} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function MobileRow({ bundle, cells, label, compare }: { bundle: number | null; cells: readonly Cell[]; label: (k: string) => string; compare: ReactNode }) {
  const [all, setAll] = useState(false);
  const main = cells.filter((c) => c.rep);
  const rest = cells.filter((c) => !c.rep);
  const shown = all ? [...main, ...rest] : main.length ? main : rest.slice(0, 1);
  const hidden = cells.length - shown.length;
  return (
    <div className="rounded-md border">
      <div className="flex items-center justify-between px-2 py-1 text-xs bg-muted/30">
        <span className="num font-medium">{bundleLabel(bundle)}</span>
        <span className="text-[11px]">{compare}</span>
      </div>
      <ul className="divide-y text-xs">
        {shown.map((c) => {
          const tone = c.flag && c.on_sale ? FLAG_TONE[c.flag] : null;
          return (
            <li key={c.listing} className={`flex items-center gap-2 px-2 py-1 ${c.on_sale ? "" : "text-muted-foreground"}`} style={tone ? { background: tone.surface } : undefined}>
              <span className="w-24 shrink-0 truncate">{label(c.column)}</span>
              <span className="num flex-1 text-right whitespace-nowrap">
                {c.price_unknown ? "0원(확인 필요)" : won(c.sale_price)}
                {bundle !== null && bundle > 1 && c.unit_price !== null && <span className="block text-[10px]" style={tone ? { color: tone.color } : undefined}>개당 {won(c.unit_price)}</span>}
              </span>
              {c.auto && <span className="text-[10px]" style={{ color: "var(--sig-info)" }} title={c.auto.basis.join("\n")}>위킵</span>}
              {c.promo && <span className="text-[10px]" style={{ color: "var(--sig-warn)" }}>이벤트·샘플가</span>}
              {c.state !== "판매 중" && <span className="text-[10px]" title={c.status ?? undefined}>{c.state}</span>}
              <LinkIcon url={c.url} />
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
