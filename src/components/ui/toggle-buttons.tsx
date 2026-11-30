"use client";

import { cn } from "@/lib/utils";

/**
 * 회색 바탕 안의 작은 단추 묶음(고른 것만 카드색). 브랜드 상세의 「쌓는 기준」·「일/주/월」, 판매처 상세 그래프의 「일/주/월」이
 * 같은 마크업을 각자 갖고 있던 것을 모았다(2026-12-01 중복 정리). 여백·글씨 크기가 다른 묶음(키워드 필터·월간·사진 찾기)은 그대로 둔다.
 */
export function ToggleButtons<K extends string>({ options, value, onChange }: {
  options: readonly { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg bg-muted p-1">
      {options.map((o) => (
        <button key={o.key} onClick={() => onChange(o.key)}
          className={cn("px-2.5 py-1 text-xs font-medium rounded-md transition-colors",
            value === o.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
