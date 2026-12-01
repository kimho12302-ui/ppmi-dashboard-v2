"use client";

import { WAREHOUSE_CHANGE_HINT } from "@/lib/sales-match-core";

// 판매입력 매칭표 화면 조각(2026-12-01 sales-match-editor.tsx 에서 뺌). 「코드 넣기」와 「새 품목 등록」이 같이 쓴다.

export const WARN = { background: "var(--sig-warn-surface)", color: "var(--sig-warn)" };
export const DANGER = { background: "var(--sig-danger-surface)", color: "var(--sig-danger)" };
export const OK = { background: "var(--sig-ok-surface)", color: "var(--sig-ok)" };

/**
 * 고른 코드의 출하창고. 이미 있으면 보기만(바꾸기는 「매칭표 보기」에서, 실수 방지),
 * 없으면 고르기(출하창고 표에 실제로 쓰인 값만, 많이 쓰인 순. 직접 입력 없음).
 */
export function WarehouseField({ code, current, options, value, onChange }: {
  code: string;
  current: string | null;
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  if (current) {
    return (
      <p className="text-[11px] text-muted-foreground">
        출하창고 <span className="font-medium text-foreground">{current}</span> · {WAREHOUSE_CHANGE_HINT}
      </p>
    );
  }
  return (
    <div className="rounded px-2 py-1.5 space-y-1" style={value ? OK : WARN}>
      <label className="flex items-center gap-2 flex-wrap text-[11px] font-medium">
        <span>{code} 출하창고</span>
        <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${code} 출하창고`}
          className="text-xs px-1.5 py-0.5 rounded border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40">
          <option value="">고르기</option>
          {options.map((w) => <option key={w} value={w}>{w}</option>)}
        </select>
      </label>
      {!value && (
        <p className="text-[11px]">
          이 코드는 출하창고가 없습니다. 고르면 저장 때 같이 넣고 고친 줄에도 씁니다. 안 고르면 고친 줄의 출하창고가 비어 이카운트 올리기 전에 손봐야 합니다.
        </p>
      )}
    </div>
  );
}

