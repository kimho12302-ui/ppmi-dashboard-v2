"use client";

// 「가격」 보기 칸 하나(판매처 상품 하나). 판매가 크게, 정상가·할인율·개당가·고객가 작게. 판매중지·품절은 흐리게.
// 나중에 「수정」 버튼을 붙일 자리는 칸 오른쪽 위(지금은 가격 쓰기 없음, 김호 결정 대기).
import type { Cell } from "@/lib/price-board-core";
import { PRICE_FIELD_LABEL } from "@/lib/price-board-core";
import { fmtInt, md } from "../inventory-ui";

export const FLAG_TONE = {
  high: { color: "var(--sig-warn)", surface: "var(--sig-warn-surface)", border: "var(--sig-warn-border)" },
  low: { color: "#2563eb", surface: "rgb(37 99 235 / 0.08)", border: "rgb(37 99 235 / 0.35)" },
} as const;

const won = (n: number | null | undefined) => (n === null || n === undefined ? "-" : `${fmtInt(n)}원`);

export function PriceCell({ cell, bundle }: { cell: Cell; bundle: number | null }) {
  const tone = cell.flag ? FLAG_TONE[cell.flag] : null;
  const showCustomer = cell.customer_price !== null && cell.customer_price !== cell.sale_price;
  const title = [cell.product_name, cell.option_name, cell.status ? `상태 ${cell.status}` : null, `읽은 날 ${cell.snap_date}`,
    cell.flag === "high" ? "같은 묶음 최저 개당가보다 기준 넘게 비쌈" : cell.flag === "low" ? "같은 묶음에서 개당가 최저" : null].filter(Boolean).join("\n");
  return (
    <div className={`rounded-md border px-2 py-1.5 text-left ${cell.on_sale ? "" : "opacity-50"}`} title={title}
      style={tone ? { background: tone.surface, borderColor: tone.border } : { borderColor: "var(--border)" }}>
      <div className="flex items-baseline gap-1.5">
        {cell.price_unknown
          ? <span className="text-sm font-semibold" style={{ color: "var(--sig-warn)" }} title="판매가 0원은 못 읽은 값으로 봅니다. 개당가·마진·비교에서 뺐습니다">0원(확인 필요)</span>
          : <span className="num text-sm font-semibold" style={tone ? { color: tone.color } : undefined}>{won(cell.sale_price)}</span>}
        {cell.discount_pct ? <span className="num text-[10px] text-muted-foreground">{cell.discount_pct}%</span> : null}
        {cell.url && (
          <a href={cell.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
            className="ml-auto text-[10px] text-muted-foreground underline underline-offset-2 hover:text-foreground">열기</a>
        )}
      </div>
      {cell.list_price !== null && cell.list_price > cell.sale_price && (
        <div className="num text-[10px] text-muted-foreground"><span className="line-through">{won(cell.list_price)}</span> 정상가</div>
      )}
      {bundle !== null && bundle > 1 && !cell.price_unknown && <div className="num text-[11px]">개당 {won(cell.unit_price)}</div>}
      {showCustomer && <div className="num text-[10px] text-muted-foreground" title="쿠폰까지 뺀 값(판매처가 알려 줄 때만). 개당가 비교에는 안 씀">고객가 {won(cell.customer_price)}</div>}
      <div className="flex flex-wrap gap-x-1.5 text-[10px] text-muted-foreground">
        {!cell.on_sale && <span>{cell.status || "판매 안 함"}</span>}
        {cell.item_winner === false && <span style={{ color: "var(--sig-warn)" }}>위너 아님</span>}
        {cell.auto_pricing && <span>자동가격</span>}
        {cell.stock !== null && cell.stock <= 0 && cell.on_sale && <span style={{ color: "var(--sig-danger)" }}>재고 0</span>}
        {cell.last_change && (
          <span title={`${cell.last_change.snap_date} 판매처에서 바뀜`}>
            {md(cell.last_change.snap_date)} {PRICE_FIELD_LABEL[cell.last_change.field]} {fmtInt(cell.last_change.before)}→{fmtInt(cell.last_change.after)}
          </span>
        )}
      </div>
    </div>
  );
}
