"use client";

import { useFetch } from "@/hooks/use-dashboard-data";
import type { MarginResponse } from "@/lib/margin";

/** legacy = 이익 표가 아직 없어 옛 계산을 옛 이름으로 보여 줄 때 */
export interface MarginView { state: "loading" | "error" | "legacy" | "ready"; data: MarginResponse | null }

/** 이익(일별 매출 보고 마진과 같은 기준). 고른 브랜드·기간의 응답일 때만 값을 준다 */
export function useMargin(brand: string, from: string, to: string): MarginView {
  const { data, error } = useFetch<MarginResponse>(`/api/margin?${new URLSearchParams({ brand, from, to })}`);
  if (data && data.brand === brand && data.from === from && data.to === to) {
    return data.setup ? { state: "legacy", data: null } : { state: "ready", data };
  }
  return { state: error ? "error" : "loading", data: null };
}
