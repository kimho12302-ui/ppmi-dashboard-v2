"use client";

// 「가격」 보기 시안 B(2026-12-04): 줄을 누르면 열리는 상세. 표 칸에는 개당가 숫자 하나만 남기고 나머지는 전부 여기로 옮겼다.
//   판매처별 개당가·판매가·정상가·할인·최저보다·마진(수수료 전)·연결 근거(「자동」)·「판매처에서 보기」·「연결 풀기」,
//   같은 판매처 다른 판매 중 옵션, 판매 안 함·비교 제외(품절·판매 중지·이벤트·샘플가·0원·세트), 바뀐 가격 이력.
//   불변식: 연결된 판매처 상품은 모두 여기서 「판매처에서 보기」와 「연결 풀기」에 닿는다.
import type { ReactNode } from "react";
import type { BoardGroup, Cell } from "@/lib/price-board-core";
import { PRICE_FIELD_LABEL } from "@/lib/price-board-core";
import type { RowView } from "@/lib/price-board-view";
import { fmtInt, fmtSpeed, md } from "../inventory-ui";
import { AutoMark, FLAG_TONE, autoTitle } from "./price-cell";
import { ChangeLog, UnlinkButton, type UnlinkTarget } from "./price-history";
import { bundleLabel, pctLabel } from "./price-text";
import type { StockInfo } from "./types";

const n = (v: number | null | undefined) => fmtInt(v);
const days = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "-" : `${Math.round(v)}일`);

/** 대표 칸이 아닌 칸이 왜 비교에서 빠졌는지 */
function excludedWhy(c: Cell, bundle: number | null): string {
  if (c.price_unknown) return "0원(확인 필요)";
  if (c.promo) return "이벤트·샘플가";
  if (bundle === null && c.on_sale && c.state === "판매 중") return "세트 판매 중(개당가 비교 안 함)";
  if (c.state !== "판매 중") return c.state;
  return "판매 안 함";
}

function Tags({ c }: { c: Cell }) {
  return (
    <>
      {c.item_winner === true && <Tag>아이템위너</Tag>}
      {c.on_sale && c.item_winner === false && <Tag warn>위너 아님</Tag>}
      {c.auto_pricing && <Tag>자동가격</Tag>}
      {c.promo_hint && !c.promo && <Tag title="이름에 맛보기·샘플·이벤트 등이 있습니다. 가격이 다른 판매처의 10% 이상이라 비교에는 넣었습니다">이벤트·샘플?</Tag>}
    </>
  );
}
function Tag({ children, warn, title }: { children: ReactNode; warn?: boolean; title?: string }) {
  return (
    <span title={title} className="ml-1 inline-block rounded border px-1 text-[10px] font-normal leading-4 align-middle"
      style={warn ? { color: FLAG_TONE.high.color, borderColor: FLAG_TONE.high.border } : { color: "var(--muted-foreground)", borderColor: "var(--border)" }}>{children}</span>
  );
}

function ViewLink({ url }: { url: string | null }) {
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
      className="min-h-7 inline-flex items-center whitespace-nowrap text-foreground underline underline-offset-2 hover:opacity-80">판매처에서 보기 ↗</a>
  );
}

function Basis({ c }: { c: Cell }) {
  if (!c.auto) return <span className="text-muted-foreground">직접 확인</span>;
  return <span title={autoTitle(c.auto)}><AutoMark /> <span className="text-muted-foreground">{c.auto.basis.join(" · ")}</span></span>;
}

function Small({ c }: { c: Cell }) {
  const parts: string[] = [];
  if (c.customer_price !== null && c.customer_price > 0 && c.customer_price !== c.sale_price) parts.push(`고객가 ${n(c.customer_price)}`);
  if (c.last_change) parts.push(`${md(c.last_change.snap_date)} ${PRICE_FIELD_LABEL[c.last_change.field]} ${n(c.last_change.before)}→${n(c.last_change.after)}`);
  return parts.length ? <span className="block text-[10px] font-normal text-muted-foreground">{parts.join(" · ")}</span> : null;
}

export function PriceDetail({ group, rv, label, stock, busy, onUnlink, compact }: {
  group: BoardGroup; rv: RowView; label: (k: string) => string; stock?: StockInfo; busy: boolean;
  onUnlink: (t: UnlinkTarget) => void; compact: boolean;
}) {
  const { row, sells, min } = rv;
  const reps = new Set(sells.map((s) => s.cell));
  const others = Object.values(row.cells).flat().filter((c) => !reps.has(c));
  const sameStore = others.filter((c) => c.on_sale && c.state === "판매 중" && !c.promo && !c.price_unknown && row.bundle_qty !== null);
  const excluded = others.filter((c) => !sameStore.includes(c));
  const unlink = (c: Cell) => onUnlink({ cell: c, product_key: group.product_key, sku_no: group.sku_no, bundle_qty: row.bundle_qty });
  const overText = (c: Cell) => (sells.length < 2 || min === null || c.unit_price === null ? "-" : c.unit_price === min ? "최저" : `+${n(c.unit_price - min)}`);
  const facts = [
    `${bundleLabel(row.bundle_qty)} 묶음`,
    row.bundle_cost !== null ? `원가 ${n(row.bundle_cost)}원` : null,
    row.margin_min !== null ? `최저 판매가 기준 마진 ${n(row.margin_min)}원(${pctLabel(row.margin_min_pct)}, 수수료 전)` : null,
    stock ? `하루 출고 ${fmtSpeed(stock.per_day)} · 남은 날 ${days(stock.runway)}` : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 px-3 py-3 text-xs" onClick={(e) => e.stopPropagation()}>
      <p className="text-muted-foreground" title={stock ? `위킵: ${stock.name}` : undefined}>{facts}</p>
      {sells.length === 0 ? null : compact ? (
        <ul className="divide-y">
          {sells.map((s) => {
            const c = s.cell;
            return (
              <li key={c.listing} className="py-2 space-y-0.5">
                <p className="flex items-baseline justify-between gap-2">
                  <b style={s.dear ? { color: FLAG_TONE.high.color } : undefined}>{label(s.column)}<Tags c={c} /></b>
                  <span className="num font-semibold" style={s.dear ? { color: FLAG_TONE.high.color } : undefined}>{n(c.unit_price)}원</span>
                </p>
                <p className="text-muted-foreground">
                  판매가 {n(c.sale_price)}
                  {c.list_price !== null && c.list_price > c.sale_price && <> · 정상가 <s>{n(c.list_price)}</s> {c.discount_pct ? `${c.discount_pct}%` : ""}</>}
                  {sells.length >= 2 && <> · 최저보다 {overText(c)}</>}
                  {c.margin !== null && <> · 마진 {n(c.margin)}{c.margin_pct !== null ? ` (${c.margin_pct}%)` : ""}</>}
                  {c.auto ? " · 자동 연결" : " · 직접 확인"}
                </p>
                {c.auto && <p className="text-[11px] text-muted-foreground">{c.auto.basis.join(" · ")}</p>}
                <Small c={c} />
                <p className="flex flex-wrap items-center gap-3"><ViewLink url={c.url} /><UnlinkButton busy={busy} onConfirm={() => unlink(c)} /></p>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="text-left font-normal py-1 pr-2">판매처</th>
                <th scope="col" className="text-right font-normal px-2">개당가</th>
                <th scope="col" className="text-right font-normal px-2">판매가</th>
                <th scope="col" className="text-right font-normal px-2">정상가</th>
                <th scope="col" className="text-right font-normal px-2">할인</th>
                <th scope="col" className="text-right font-normal px-2 whitespace-nowrap">최저보다</th>
                <th scope="col" className="text-right font-normal px-2 whitespace-nowrap">마진(수수료 전)</th>
                <th scope="col" className="text-left font-normal px-2">연결 근거</th>
                <th scope="col" className="px-2"><span className="sr-only">판매처 링크·연결 풀기</span></th>
              </tr>
            </thead>
            <tbody>
              {sells.map((s) => {
                const c = s.cell;
                const tone = s.dear ? { color: FLAG_TONE.high.color } : undefined;
                return (
                  <tr key={c.listing} className="border-b border-border/60 last:border-0 align-top">
                    <th scope="row" className="py-2 pr-2 text-left font-semibold whitespace-nowrap" style={tone}>{label(s.column)}<Tags c={c} /></th>
                    <td className="num px-2 py-2 text-right text-sm font-semibold" style={tone}>{n(c.unit_price)}</td>
                    <td className="num px-2 py-2 text-right">{n(c.sale_price)}<Small c={c} /></td>
                    <td className="num px-2 py-2 text-right text-muted-foreground">{c.list_price !== null && c.list_price > c.sale_price ? <s>{n(c.list_price)}</s> : ""}</td>
                    <td className="num px-2 py-2 text-right">{c.discount_pct ? `${c.discount_pct}%` : ""}</td>
                    <td className="num px-2 py-2 text-right" style={tone}>{overText(c)}</td>
                    <td className="num px-2 py-2 text-right whitespace-nowrap">{c.margin !== null ? <>{n(c.margin)} <span className="text-[10px] text-muted-foreground">{c.margin_pct !== null ? `${c.margin_pct}%` : ""}</span></> : <span className="text-muted-foreground" title="원가가 없어 마진을 못 냅니다">-</span>}</td>
                    <td className="px-2 py-2 max-w-[340px]"><Basis c={c} /></td>
                    <td className="px-2 py-2 text-right"><span className="flex flex-col items-end"><ViewLink url={c.url} /><UnlinkButton busy={busy} onConfirm={() => unlink(c)} /></span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {sameStore.length > 0 && (
        <OtherList title="같은 판매처 다른 판매 중 옵션(비교에는 판매처마다 최저 하나만 씀)" cells={sameStore} label={label} busy={busy} onUnlink={unlink}
          why={() => null} bundle={row.bundle_qty} />
      )}
      {excluded.length > 0 && (
        <OtherList title="판매 안 함·비교 제외" cells={excluded} label={label} busy={busy} onUnlink={unlink} why={(c) => excludedWhy(c, row.bundle_qty)} bundle={row.bundle_qty} />
      )}
      <ChangeLog row={row} label={label} />
    </div>
  );
}

function OtherList({ title, cells, label, busy, onUnlink, why, bundle }: {
  title: string; cells: readonly Cell[]; label: (k: string) => string; busy: boolean; onUnlink: (c: Cell) => void;
  why: (c: Cell) => string | null; bundle: number | null;
}) {
  return (
    <div>
      <p className="mb-1 font-medium">{title}</p>
      <ul className="space-y-1">
        {cells.map((c) => {
          const reason = why(c);
          const unit = bundle !== null && bundle > 1 && c.unit_price !== null ? ` (개당 ${n(c.unit_price)})` : "";
          return (
            <li key={c.listing} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-muted-foreground whitespace-nowrap">{label(c.column)}</span>
              <span className="min-w-0 max-w-[420px] truncate" title={[c.product_name, c.option_name, c.status ? `판매처 상태 원문: ${c.status}` : null].filter(Boolean).join("\n")}>
                {c.product_name}{c.option_name ? ` · ${c.option_name}` : ""}
              </span>
              <span className="num whitespace-nowrap">{c.price_unknown ? "0원" : `${n(c.sale_price)}원${unit}`}</span>
              {reason && <span className="whitespace-nowrap" style={c.promo || c.price_unknown ? { color: FLAG_TONE.high.color } : { color: "var(--muted-foreground)" }}>{reason}</span>}
              {c.auto && <span title={autoTitle(c.auto)}><AutoMark /></span>}
              <ViewLink url={c.url} />
              <UnlinkButton busy={busy} onConfirm={() => onUnlink(c)} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
