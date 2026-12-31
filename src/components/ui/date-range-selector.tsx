"use client";

import { useState } from "react";
import type { DatePreset } from "@/lib/utils";

interface DateRangeSelectorProps {
  preset: DatePreset;
  onChange: (preset: DatePreset) => void;
  onCustomRange?: (from: string, to: string) => void;
  from?: string;
  to?: string;
  isCustom?: boolean;
}

// 「14일」 버튼은 거의 안 써서 뺐다(2026-12-31). 예전에 저장한 주소의 ?preset=14d 는 그대로 열린다.
const PRESETS: { label: string; value: DatePreset }[] = [
  { label: "어제", value: "yesterday" },
  { label: "7일", value: "7d" },
  { label: "30일", value: "30d" },
  { label: "이번 달", value: "this_month" },
  { label: "지난 달", value: "last_month" },
  { label: "올해", value: "this_year" },
  { label: "전체", value: "all" },
];

export function DateRangeSelector({ preset, onChange, onCustomRange, from, to, isCustom }: DateRangeSelectorProps) {
  const [showCustom, setShowCustom] = useState(false);
  const [customFrom, setCustomFrom] = useState(from || "");
  const [customTo, setCustomTo] = useState(to || "");

  const handleCustomApply = () => {
    if (customFrom && customTo && onCustomRange) {
      onCustomRange(customFrom, customTo);
      setShowCustom(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
      <div data-tour="shell-period-filter" className="flex items-center gap-0.5 rounded-lg bg-muted p-1 w-full overflow-x-auto sm:w-auto sm:flex-wrap">
        {PRESETS.map((p) => (
          <button
            key={p.value}
            onClick={() => { onChange(p.value); setShowCustom(false); }}
            className={`flex-auto sm:flex-none px-0.5 sm:px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              !isCustom && preset === p.value
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {p.label}
          </button>
        ))}
        <button
          data-tour="shell-custom-range"
          onClick={() => setShowCustom(v => !v)}
          className={`flex-auto sm:flex-none px-0.5 sm:px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
            isCustom || showCustom
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          직접 입력
        </button>
      </div>

      {(showCustom || isCustom) && (
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            value={customFrom || from || ""}
            onChange={e => setCustomFrom(e.target.value)}
            className="text-xs px-2 py-1.5 rounded-md border bg-card text-foreground"
          />
          <span className="text-xs text-muted-foreground">~</span>
          <input
            type="date"
            value={customTo || to || ""}
            onChange={e => setCustomTo(e.target.value)}
            className="text-xs px-2 py-1.5 rounded-md border bg-card text-foreground"
          />
          <button
            onClick={handleCustomApply}
            className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-primary text-primary-foreground"
          >
            적용
          </button>
        </div>
      )}
    </div>
  );
}
