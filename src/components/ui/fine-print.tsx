"use client";

// 「요약 한 줄 + 자세히」 안내 (2026-12-03 김호 「이런 설명은 너무 읽기 싫은데. 대시보드 곳곳에 이런 안내가 너무 많아.
//   설명을 쉽게 하던지 안 보이게 하던지 해줘」).
//
// 규칙: 화면에 늘 보이는 안내는 한 줄(40자 안팎) 쉬운 말. 계산식·예외·근거는 「자세히」를 눌러야 보인다.
//   - 정보는 지우지 않는다. 자세히 안의 글은 예전 문단 그대로(살아 있는 숫자 포함)
//   - 펼침 상태는 안내마다(id) 브라우저에 기억한다. 저장이 막혀 있어도(사파리 사생활 보호 등) 그 자리에서는 펼쳐진다
//   - 경고(수집 멈춤·실패·판매 동기화 대기 등 지금 할 일)는 이 부품에 넣지 않는다. 숨기면 안 된다
//   - data-tour 는 늘 보이는 겉(요약 줄)에 붙는다. 투어가 접힌 속을 가리키지 않게
import { useEffect, useId, useState, type ReactNode } from "react";

const KEY = (id: string) => `fineprint:${id}`;

function readOpen(id: string): boolean {
  try { return window.localStorage.getItem(KEY(id)) === "1"; } catch { return false; }
}
function writeOpen(id: string, open: boolean): void {
  try {
    if (open) window.localStorage.setItem(KEY(id), "1");
    else window.localStorage.removeItem(KEY(id));
  } catch { /* 저장이 막혀 있어도 화면은 그대로 동작 */ }
}

export interface FinePrintProps {
  /** 펼침 기억 키(화면-자리, 예: "inventory-rule"). 화면끼리 겹치지 않게 */
  id: string;
  /** 늘 보이는 한 줄. 약 40자 안, 쉬운 말 */
  summary: ReactNode;
  /** 「자세히」를 누르면 보이는 글(예전 문단 그대로) */
  children: ReactNode;
  /** 요약 줄 끝에 늘 보이는 것(설정 링크 등). 자세히 안에 숨기면 안 되는 기능 링크용 */
  after?: ReactNode;
  /** 겉 상자 data-tour */
  tour?: string;
  className?: string;
}

export function FinePrint({ id, summary, children, after, tour, className = "" }: FinePrintProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  // 서버 그림과 첫 그림을 같게(접힘) 두고, 그린 뒤에 기억한 값을 읽는다
  useEffect(() => { if (readOpen(id)) setOpen(true); }, [id]);
  const toggle = () => { const next = !open; writeOpen(id, next); setOpen(next); };
  return (
    <div data-tour={tour} className={`text-[11px] sm:text-xs text-muted-foreground leading-relaxed ${className}`}>
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span>{summary}</span>
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={open ? bodyId : undefined}
          className="underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
          {open ? "접기" : "자세히"}
        </button>
        {after}
      </p>
      {open && <div id={bodyId} className="mt-1 space-y-1">{children}</div>}
    </div>
  );
}
