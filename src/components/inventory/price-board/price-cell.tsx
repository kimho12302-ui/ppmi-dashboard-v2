"use client";

// 「가격」 보기 공용 조각: 문제 칸 색(FLAG_TONE.high), 「자동」 표시, 펼침 화살표, 넓은 화면 여부.
// 2026-12-04 시안 B 로 칸 부품(PriceCell)은 없어지고 칸에는 개당가 하나만, 나머지는 상세(price-detail.tsx)로 옮겼다.
import { useEffect, useState } from "react";
import type { Cell } from "@/lib/price-board-core";

/** 색은 대시보드 신호 토큰(globals.css). 주황은 문제 칸(최저보다 기준% 이상 비쌈)에만 쓴다 */
export const FLAG_TONE = {
  high: { color: "var(--sig-warn)", surface: "var(--sig-warn-surface)", border: "var(--sig-warn-border)" },
} as const;

/** 자동 연결 칸 툴팁: 위킵 제품 × 몇 개, 근거, 푸는 법 */
export const autoTitle = (auto: NonNullable<Cell["auto"]>) =>
  [`위킵 매칭으로 자동 연결(직접 확인 아님): ${auto.summary}`, ...auto.basis, "틀리면 줄을 눌러 상세의 「연결 풀기」"].join("\n");

/** 「자동」 표시(색은 중립) */
export function AutoMark({ title, text = "자동" }: { title?: string; text?: string }) {
  return <span className="inline-block shrink-0 rounded border border-border px-1 text-[11px] leading-4 text-muted-foreground" title={title}>{text}</span>;
}

/** 펼침 화살표 16px(닫힘 › / 열림 ⌄) */
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden className={`inline-block shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}>
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 1024px 이상인가(표 / 카드 갈림). 처음 그릴 때는 false(카드) */
export function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return wide;
}
