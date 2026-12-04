"use client";

// 「가격」 보기 시안 B(2026-12-04): 줄을 누르면 열리는 상세. 표 칸에는 개당가 숫자 하나만 남기고 나머지는 여기로 옮겼다.
//   판매처 줄마다: 판매처 상품 이름·옵션(무엇을 풀지 알게), 개당가·판매가·정상가·할인·최저보다·마진(수수료 전, 원가 포함)·연결 근거·
//   「판매처에서 보기」·「연결 풀기」. 같은 판매처 다른 판매 중 옵션, 판매 안 함·비교 제외(한 줄 요약 + 「N개 더 보기」), 바뀐 가격(기록 있을 때만).
//   불변식: 연결된 판매처 상품은 모두 여기서 「판매처에서 보기」와 「연결 풀기」에 닿는다.
// 12-04 리뷰: 맨 위 원가·마진 줄을 판매처 줄 안으로, 좁은 화면 연결 근거는 「자동 연결」 꼬리표 + 「근거 보기」, 주황은 개당가에만.
import { useState, type ReactNode } from "react";
import type { BoardGroup, Cell } from "@/lib/price-board-core";
import { PRICE_FIELD_LABEL } from "@/lib/price-board-core";
import { reasonSummary, type RowView } from "@/lib/price-board-view";
import { fmtInt, fmtSpeed, md } from "../inventory-ui";
import { AutoMark, FLAG_TONE, autoTitle } from "./price-cell";
import { ChangeLog, UnlinkButton, type UnlinkTarget } from "./price-history";
import { bundleLabel } from "./price-text";
import type { StockInfo } from "./types";

const n = (v: number | null | undefined) => fmtInt(v);
const days = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "-" : `${Math.round(v)}일`);
const DANGER = { color: "var(--sig-danger)" };
const MARGIN_TITLE = "판매가 − 원가 × 묶음 수. 판매처 수수료·배송비를 빼기 전 금액입니다";

/** 대표 칸이 아닌 칸이 왜 비교에서 빠졌는지 */
function excludedWhy(c: Cell, bundle: number | null): string {
  if (c.price_unknown) return "0원(확인 필요)";
  if (c.promo) return "이벤트·샘플가";
  if (bundle === null && c.on_sale && c.state === "판매 중") return "세트(개당가 비교 안 함)";
  if (c.state !== "판매 중") return c.state;
  return "판매 안 함";
}

const nameOf = (c: Cell) => `${c.product_name ?? c.product_id}${c.option_name ? ` · ${c.option_name}` : ""}`;

function Tag({ children, title }: { children: ReactNode; title?: string }) {
  return <span title={title} className="ml-1 inline-block rounded border px-1 text-[11px] font-normal leading-4 align-middle text-muted-foreground">{children}</span>;
}
function Tags({ c }: { c: Cell }) {
  return (
    <>
      {c.item_winner === true && <Tag title="쿠팡에서 이 옵션이 대표 판매자(아이템위너)로 노출됩니다">아이템위너</Tag>}
      {c.on_sale && c.item_winner === false && <Tag title="쿠팡에서 다른 판매자가 대표로 노출되고 있습니다(가격이 밀렸을 수 있음)">위너 아님</Tag>}
      {c.auto_pricing && <Tag title="쿠팡 자동가격이 켜져 있습니다">자동가격</Tag>}
      {c.promo_hint && !c.promo && <Tag title="이름에 맛보기·샘플·이벤트 등이 있습니다. 가격이 다른 판매처의 10% 이상이라 비교에는 넣었습니다">이벤트·샘플?</Tag>}
    </>
  );
}

function ViewLink({ url }: { url: string | null }) {
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
      className="min-h-7 inline-flex items-center whitespace-nowrap text-foreground underline underline-offset-2 hover:opacity-80">판매처에서 보기 ↗</a>
  );
}

/** 작은 글씨 사실들: 정상가·할인·고객가·최근 변경·읽은 날 */
function facts(c: Cell, opts: { list?: boolean } = {}): string[] {
  const out: string[] = [];
  if (opts.list && c.list_price !== null && c.list_price > c.sale_price) out.push(`정상가 ${n(c.list_price)}${c.discount_pct ? ` (${c.discount_pct}% 할인)` : ""}`);
  if (c.customer_price !== null && c.customer_price > 0 && c.customer_price !== c.sale_price) out.push(`고객가 ${n(c.customer_price)}`);
  if (c.last_change) out.push(`${md(c.last_change.snap_date)} ${PRICE_FIELD_LABEL[c.last_change.field]} ${n(c.last_change.before)}→${n(c.last_change.after)}`);
  out.push(`읽은 날 ${md(c.snap_date)}`);
  return out;
}

function Margin({ c, cost }: { c: Cell; cost: number | null }) {
  if (c.margin === null) return <span className="text-muted-foreground" title="원가가 없어 마진을 못 냅니다">-</span>;
  return (
    <span style={c.margin < 0 ? DANGER : undefined} title={`${MARGIN_TITLE}${cost !== null ? `\n원가 ${n(cost)}원` : ""}`}>
      {n(c.margin)}{c.margin_pct !== null && <span className="ml-1 text-[11px] opacity-80">{c.margin_pct}%</span>}
    </span>
  );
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

  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 px-3 py-3 text-xs" onClick={(e) => e.stopPropagation()}>
      {stock && (
        <p className="text-muted-foreground" title={`위킵: ${stock.name}`}>{bundleLabel(row.bundle_qty)} 묶음 · 하루 출고 {fmtSpeed(stock.per_day)} · 남은 날 {days(stock.runway)}</p>
      )}
      {sells.length === 0 ? null : compact ? (
        <ul className="divide-y">
          {sells.map((s) => <CompactSell key={s.cell.listing} c={s.cell} dear={s.dear} label={label(s.column)} cost={row.bundle_cost} over={sells.length >= 2 ? overText(s.cell) : null} busy={busy} onUnlink={() => unlink(s.cell)} />)}
        </ul>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="text-left font-normal py-1 pr-2">판매처 · 판매처 상품</th>
                <th scope="col" className="text-right font-normal px-2">개당가</th>
                <th scope="col" className="text-right font-normal px-2">판매가</th>
                <th scope="col" className="text-right font-normal px-2 whitespace-nowrap">정상가</th>
                <th scope="col" className="text-right font-normal px-2 whitespace-nowrap">할인</th>
                <th scope="col" className="text-right font-normal px-2 whitespace-nowrap">최저보다</th>
                <th scope="col" className="text-right font-normal px-2 whitespace-nowrap" title={MARGIN_TITLE}>마진(수수료 전)</th>
                <th scope="col" className="text-left font-normal px-2">연결 근거</th>
                <th scope="col" className="px-2"><span className="sr-only">판매처 링크·연결 풀기</span></th>
              </tr>
            </thead>
            <tbody>
              {sells.map((s) => {
                const c = s.cell;
                const small = facts(c);
                return (
                  <tr key={c.listing} className="border-b border-border/60 last:border-0 align-top">
                    <th scope="row" className="py-2 pr-2 text-left font-normal max-w-[300px]">
                      <span className="block font-semibold whitespace-nowrap">{label(s.column)}<Tags c={c} /></span>
                      <span className="block truncate text-muted-foreground" title={nameOf(c)}>{nameOf(c)}</span>
                      <span className="block text-[11px] text-muted-foreground">{small.join(" · ")}</span>
                    </th>
                    <td className="num px-2 py-2 text-right text-sm font-semibold" style={s.dear ? { color: FLAG_TONE.high.color } : undefined}>{n(c.unit_price)}</td>
                    <td className="num px-2 py-2 text-right">{n(c.sale_price)}</td>
                    <td className="num px-2 py-2 text-right text-muted-foreground">{c.list_price !== null && c.list_price > c.sale_price ? <s>{n(c.list_price)}</s> : ""}</td>
                    <td className="num px-2 py-2 text-right">{c.discount_pct ? `${c.discount_pct}%` : ""}</td>
                    <td className="num px-2 py-2 text-right">{overText(c)}</td>
                    <td className="num px-2 py-2 text-right whitespace-nowrap"><Margin c={c} cost={row.bundle_cost} /></td>
                    <td className="px-2 py-2 max-w-[320px]">
                      {c.auto ? <span title={autoTitle(c.auto)}><AutoMark /> <span className="text-muted-foreground">{c.auto.basis.join(" · ")}</span></span> : <span className="text-muted-foreground">직접 확인</span>}
                    </td>
                    <td className="px-2 py-2 text-right"><span className="flex flex-col items-end"><ViewLink url={c.url} /><UnlinkButton busy={busy} onConfirm={() => unlink(c)} /></span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {sameStore.length > 0 && (
        <div>
          <p className="mb-1 font-medium">같은 판매처 다른 판매 중 옵션 <span className="font-normal text-muted-foreground">(비교에는 판매처마다 최저 하나만 씀)</span></p>
          <ul className="space-y-1.5">{sameStore.map((c) => <OtherItem key={c.listing} c={c} label={label} bundle={row.bundle_qty} reason={null} compact={compact} busy={busy} onUnlink={() => unlink(c)} />)}</ul>
        </div>
      )}
      {excluded.length > 0 && <Excluded cells={excluded} bundle={row.bundle_qty} label={label} compact={compact} busy={busy} onUnlink={unlink} />}
      {row.changes.length > 0 && <ChangeLog row={row} label={label} />}
    </div>
  );
}

function CompactSell({ c, dear, label, cost, over, busy, onUnlink }: {
  c: Cell; dear: boolean; label: string; cost: number | null; over: string | null; busy: boolean; onUnlink: () => void;
}) {
  const [basis, setBasis] = useState(false);
  return (
    <li className="py-2 space-y-0.5">
      <p className="flex items-baseline justify-between gap-2">
        <b>{label}<Tags c={c} /></b>
        <span className="num text-sm font-semibold" style={dear ? { color: FLAG_TONE.high.color } : undefined}>{n(c.unit_price)}원</span>
      </p>
      <p className="truncate text-muted-foreground" title={nameOf(c)}>{nameOf(c)}</p>
      <p className="text-muted-foreground">
        판매가 {n(c.sale_price)}
        {c.list_price !== null && c.list_price > c.sale_price && <> · 정상가 <s>{n(c.list_price)}</s>{c.discount_pct ? ` ${c.discount_pct}%` : ""}</>}
        {over && <> · 최저보다 {over}</>}
        {c.margin !== null && <> · 마진 <Margin c={c} cost={cost} /></>}
      </p>
      <p className="text-[11px] text-muted-foreground">{facts(c).join(" · ")}</p>
      <p className="flex flex-wrap items-center gap-x-3">
        {c.auto ? (
          <>
            <AutoMark text="자동 연결" />
            <button type="button" onClick={() => setBasis((v) => !v)} aria-expanded={basis} className="min-h-7 text-muted-foreground underline underline-offset-2">근거 보기</button>
          </>
        ) : <span className="text-muted-foreground">직접 확인</span>}
        <ViewLink url={c.url} />
        <UnlinkButton busy={busy} onConfirm={onUnlink} />
      </p>
      {basis && c.auto && <p className="text-[11px] text-muted-foreground">{c.auto.summary} · {c.auto.basis.join(" · ")}</p>}
    </li>
  );
}

/** 「판매 안 함·비교 제외」: 한 줄 요약 + 「N개 더 보기」 */
function Excluded({ cells, bundle, label, compact, busy, onUnlink }: {
  cells: readonly Cell[]; bundle: number | null; label: (k: string) => string; compact: boolean; busy: boolean; onUnlink: (c: Cell) => void;
}) {
  const [open, setOpen] = useState(false);
  const reasons = cells.map((c) => excludedWhy(c, bundle));
  return (
    <div>
      <p className="flex flex-wrap items-center gap-x-2">
        <span className="font-medium">판매 안 함·비교 제외</span>
        <span className="text-muted-foreground">{reasonSummary(reasons)}</span>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="min-h-7 text-muted-foreground underline underline-offset-2 hover:text-foreground">
          {open ? "접기" : `${cells.length}개 더 보기`}
        </button>
      </p>
      {open && <ul className="mt-1 space-y-1.5">{cells.map((c, i) => <OtherItem key={c.listing} c={c} label={label} bundle={bundle} reason={reasons[i]} compact={compact} busy={busy} onUnlink={() => onUnlink(c)} />)}</ul>}
    </div>
  );
}

/** 대표 칸 아닌 판매처 상품 한 개: 1줄 이름, 2줄 판매처·가격·사유·작은 사실·링크·풀기(좁은 화면은 작은 사실을 「자세히」로 접음) */
function OtherItem({ c, label, bundle, reason, compact, busy, onUnlink }: {
  c: Cell; label: (k: string) => string; bundle: number | null; reason: string | null; compact: boolean; busy: boolean; onUnlink: () => void;
}) {
  const [more, setMore] = useState(false);
  const unit = bundle !== null && bundle > 1 && c.unit_price !== null ? ` (개당 ${n(c.unit_price)})` : "";
  const small = [...facts(c, { list: true }), c.on_sale && c.item_winner === false ? "위너 아님" : null, c.auto_pricing ? "자동가격" : null, c.promo_hint && !c.promo ? "이벤트·샘플?" : null]
    .filter((x): x is string => !!x);
  return (
    <li className="space-y-0.5">
      <p className="truncate" title={[nameOf(c), c.status ? `판매처 상태 원문: ${c.status}` : null].filter(Boolean).join("\n")}>{nameOf(c)}</p>
      <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
        <span className="whitespace-nowrap">{label(c.column)}</span>
        <span className="num whitespace-nowrap text-foreground">{c.price_unknown ? "0원" : `${n(c.sale_price)}원${unit}`}</span>
        {reason && <span className="whitespace-nowrap">{reason}</span>}
        {c.auto && <span title={autoTitle(c.auto)}><AutoMark /></span>}
        {!compact && <span className="text-[11px]">{small.join(" · ")}</span>}
        {compact && <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} className="min-h-7 underline underline-offset-2">자세히</button>}
        <ViewLink url={c.url} />
        <UnlinkButton busy={busy} onConfirm={onUnlink} />
      </p>
      {compact && more && <p className="text-[11px] text-muted-foreground">{small.join(" · ")}</p>}
    </li>
  );
}
