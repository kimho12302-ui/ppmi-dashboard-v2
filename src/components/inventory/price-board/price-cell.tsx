"use client";

// 「가격」 보기 공용 조각: 신호 색(FLAG_TONE), 「자동」 표시, 원 표기, 판매처 링크 아이콘.
// 2026-12-04 시안 B 로 칸 부품(PriceCell)은 없어지고 칸에는 개당가 하나만, 나머지는 상세(price-detail.tsx)로 옮겼다.
import type { Cell } from "@/lib/price-board-core";
import { fmtInt } from "../inventory-ui";

/** 색은 대시보드 신호 토큰(globals.css). 최저 = 정보(파랑), 기준 이상 비쌈 = 주의 */
export const FLAG_TONE = {
  high: { color: "var(--sig-warn)", surface: "var(--sig-warn-surface)", border: "var(--sig-warn-border)" },
  low: { color: "var(--sig-info)", surface: "var(--sig-info-surface)", border: "var(--sig-info-border)" },
} as const;

/** 자동 연결 칸 툴팁: 위킵 제품 × 몇 개, 근거, 푸는 법 */
export const autoTitle = (auto: NonNullable<Cell["auto"]>) =>
  [`위킵 매칭으로 자동 연결(직접 확인 아님): ${auto.summary}`, ...auto.basis, "틀리면 줄을 눌러 상세의 「연결 풀기」"].join("\n");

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
