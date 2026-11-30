"use client";

import { createSharedFetch, useSharedFetch } from "@/hooks/shared-fetch";
import type { CollectorHealth } from "@/lib/data-sources";

/**
 * /api/data-status 를 화면 여러 곳이 함께 쓴다(상단 레일 + KPI 신뢰도 배지 + 설정 패널).
 * 컴포넌트마다 fetch 하면 한 페이지에서 3~4번 같은 쿼리가 나가므로 모듈 단위로 캐시한다.
 * 실패는 삼키지 않는다. 상태를 못 읽는 것과 '이상 없음'은 다르다.
 */

export interface StatusSource {
  id: string;
  label: string;
  mode: "auto" | "manual" | "inactive";
  type: "auto" | "manual";
  latestDate: string | null;
  ok: boolean;
  status: "ok" | "broken" | "input_needed" | "inactive";
  reason: string | null;
  action: string | null;
  lastSync: string | null;
  lastRun: string | null;
  heartbeatDataDate: string | null;
  staleDays: number | null;
  measurable: boolean;
  inactiveNote: string | null;
  metrics: string[];
  entry: string | null;
}

// 수집기 건강 타입은 서버 계산(data-sources.ts)과 같은 것을 쓴다(2026-12-01 중복 정리). type 만 가져와 화면 번들에 서버 코드가 들어오지 않는다.
export type { CollectorHealth };

export interface DataStatus {
  sources: StatusSource[];
  collectors: CollectorHealth[];
  referenceDate: string;
  impactedMetrics: Record<string, { label: string; latestDate: string | null; reason: string | null }[]>;
  summary: {
    total: number; ok: number; broken: number; inputNeeded: number; inactive: number;
    unhealthyCollectors: number; stale: number;
  };
}

const store = createSharedFetch<DataStatus>("/api/data-status");

export function useDataStatus() {
  const { data, failed, refresh } = useSharedFetch(store);
  return { data, failed, refresh };
}
