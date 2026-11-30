"use client";

import { Card, CardContent } from "@/components/ui/card";

export function Loading() {
  return (
    <div className="flex items-center justify-center min-h-[400px]">
      <div className="flex flex-col items-center gap-3">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-muted-foreground">데이터를 불러오는 중...</p>
      </div>
    </div>
  );
}

/**
 * KPI 카드 자리 뼈대(불러오는 중). 광고·키워드·매출·퍼널·홈 화면이 같은 마크업을 각자 갖고 있던 것을 모았다(2026-12-01).
 * gridClassName 은 Tailwind 가 읽도록 호출하는 쪽에 문자열 그대로 적는다(`lg:grid-cols-${n}` 처럼 만들면 빌드에서 빠진다).
 */
export function KpiSkeletonGrid({ count, gridClassName }: { count: number; gridClassName: string }) {
  return (
    <div className={gridClassName}>
      {Array.from({ length: count }, (_, i) => i + 1).map((i) => (
        <Card key={i} className="p-5 animate-pulse">
          <CardContent className="p-0">
            <div className="h-4 w-20 bg-muted rounded mb-2" />
            <div className="h-8 w-28 bg-muted rounded" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
