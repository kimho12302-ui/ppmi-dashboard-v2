"use client";

// 「가격」 보기 칸 하나(판매처 상품 하나). 2026-12-03 화면 리뷰 반영:
//   - 묶음 2 이상이면 개당가가 큰 숫자, 판매가는 둘째 줄. 비싼 대표 칸에는 「최저보다 +N원」
//   - 판매 안 하는 칸은 배경만 빼고 글씨는 muted(흐림 opacity 안 씀). 판매 상태는 넷으로 묶고 원문은 마우스 올림
//   - 판매처 링크는 칸 오른쪽 위 아이콘 버튼(24×24). 나중에 「수정」 버튼이 그 옆에 붙는다(가격 쓰기는 김호 결정 대기)
import type { Cell } from "@/lib/price-board-core";
import { PRICE_FIELD_LABEL } from "@/lib/price-board-core";
import { fmtInt, md } from "../inventory-ui";

/** 색은 대시보드 신호 토큰(globals.css). 최저 = 정보(파랑), 기준 이상 비쌈 = 주의 */
export const FLAG_TONE = {
  high: { color: "var(--sig-warn)", surface: "var(--sig-warn-surface)", border: "var(--sig-warn-border)" },
  low: { color: "var(--sig-info)", surface: "var(--sig-info-surface)", border: "var(--sig-info-border)" },
} as const;

/** 자동 연결 칸 툴팁: 위킵 제품 × 몇 개, 근거, 푸는 법 */
export const autoTitle = (auto: NonNullable<Cell["auto"]>) =>
  [`위킵 매칭으로 자동 연결(직접 확인 아님): ${auto.summary}`, ...auto.basis, "틀리면 그 줄 왼쪽 ▸ 를 눌러 「연결 풀기」"].join("\n");

/** 「자동」 표시. 칸·펼친 목록·모바일·범례가 같은 모양을 쓴다(색은 중립) */
export function AutoMark({ title, text = "자동" }: { title?: string; text?: string }) {
  return <span className="inline-block shrink-0 rounded border border-border px-1 text-[10px] leading-4 text-muted-foreground" title={title}>{text}</span>;
}

export const won = (n: number | null | undefined) => (n === null || n === undefined ? "-" : `${fmtInt(n)}원`);

export function LinkIcon({ url }: { url: string | null }) {
  if (!url) return <span className="inline-block h-6 w-6 shrink-0" aria-hidden />;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} aria-label="판매처 상품 페이지 열기(새 창)"
      title="판매처 상품 페이지 열기"
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2">
      <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
        <path d="M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  );
}

export function PriceCell({ cell, bundle }: { cell: Cell; bundle: number | null }) {
  const tone = cell.flag && cell.on_sale && !cell.promo ? FLAG_TONE[cell.flag] : null;
  const multi = bundle !== null && bundle > 1;
  const showCustomer = cell.customer_price !== null && cell.customer_price > 0 && cell.customer_price !== cell.sale_price;
  const title = [cell.product_name, cell.option_name, cell.status ? `판매처 상태 원문: ${cell.status}` : null, `읽은 날 ${cell.snap_date}`,
    cell.flag === "high" ? "같은 묶음 최저 판매처보다 15% 이상 비쌈" : cell.flag === "low" ? "같은 묶음에서 판매처끼리 개당가 최저" : null,
    !cell.rep && cell.on_sale ? "같은 판매처의 다른 옵션(비교에는 판매처마다 최저 하나만 씀)" : null,
    cell.auto ? autoTitle(cell.auto) : null].filter(Boolean).join("\n");
  const muted = !cell.on_sale;
  return (
    <div className={`rounded-md border px-2 py-1.5 text-left ${muted ? "text-muted-foreground" : ""}`} title={title}
      style={tone ? { background: tone.surface, borderColor: tone.border } : { borderColor: "var(--border)", background: muted ? "transparent" : undefined }}>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          {cell.price_unknown ? (
            <span className="text-sm font-semibold whitespace-nowrap" style={{ color: "var(--sig-warn)" }} title="판매가 0원은 못 읽은 값으로 봅니다. 개당가·마진·비교에서 뺐습니다">0원(확인 필요)</span>
          ) : multi ? (
            <>
              <span className="num block text-sm font-semibold whitespace-nowrap" style={tone ? { color: tone.color } : undefined}>개당 {won(cell.unit_price)}</span>
              <span className="num block text-[11px] whitespace-nowrap">판매가 {won(cell.sale_price)}{cell.discount_pct ? <span className="text-muted-foreground"> · {cell.discount_pct}%</span> : null}</span>
            </>
          ) : (
            <span className="num block text-sm font-semibold whitespace-nowrap" style={tone ? { color: tone.color } : undefined}>
              {won(cell.sale_price)}{cell.discount_pct ? <span className="ml-1 text-[10px] font-normal text-muted-foreground">{cell.discount_pct}%</span> : null}
            </span>
          )}
        </div>
        <LinkIcon url={cell.url} />
      </div>
      {cell.over_min !== null && cell.over_min > 0 && (
        <div className="num text-[11px] font-medium whitespace-nowrap" style={{ color: FLAG_TONE.high.color }}>최저보다 +{won(cell.over_min)}</div>
      )}
      {((cell.list_price !== null && cell.list_price > cell.sale_price) || cell.auto) && (
        <div className="flex items-center gap-1">
          {cell.list_price !== null && cell.list_price > cell.sale_price && (
            <span className="num text-[10px] text-muted-foreground whitespace-nowrap"><span className="line-through">{won(cell.list_price)}</span> 정상가</span>
          )}
          {cell.auto && <span className="ml-auto"><AutoMark title={autoTitle(cell.auto)} /></span>}
        </div>
      )}
      {showCustomer && <div className="num text-[10px] text-muted-foreground whitespace-nowrap" title="쿠폰까지 뺀 값(판매처가 알려 줄 때만). 개당가 비교에는 안 씀">고객가 {won(cell.customer_price)}</div>}
      <div className="flex flex-wrap gap-x-1.5 text-[10px] text-muted-foreground">
        {cell.promo && <span style={{ color: "var(--sig-warn)" }} title="이벤트·샘플 판매가로 보여 판매처 비교·마진에서 뺐습니다">이벤트·샘플가</span>}
        {!cell.promo && cell.promo_hint && <span title="이름에 맛보기·샘플·이벤트 등이 있습니다. 가격이 다른 판매처의 10% 이상이라 비교에는 넣었습니다">이벤트·샘플?</span>}
        {cell.state !== "판매 중" && <span title={cell.status ?? undefined}>{cell.state}</span>}
        {cell.on_sale && cell.item_winner === false && <span style={{ color: "var(--sig-warn)" }}>위너 아님</span>}
        {cell.auto_pricing && <span>자동가격</span>}
        {cell.last_change && (
          <span className="whitespace-nowrap" title={`${cell.last_change.snap_date} 판매처에서 바뀜`}>
            {md(cell.last_change.snap_date)} {PRICE_FIELD_LABEL[cell.last_change.field]} {fmtInt(cell.last_change.before)}→{fmtInt(cell.last_change.after)}
          </span>
        )}
      </div>
    </div>
  );
}
