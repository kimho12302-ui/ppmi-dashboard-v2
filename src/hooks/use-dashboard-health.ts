"use client";

import { createSharedFetch, useSharedFetch } from "@/hooks/shared-fetch";
import type { DashboardHealth } from "@/lib/dashboard-health";

// /api/dashboard-health 를 사이드바(로고 빨간 점)와 /status 화면이 같이 쓴다.
// 화면마다 따로 부르지 않게 모듈 단위로 한 번만 받는다. 실패는 삼키지 않는다(못 읽음 ≠ 이상 없음).

// 새로 받을 때(refresh)만 서버 캐시를 건너뛴다
const store = createSharedFetch<DashboardHealth>("/api/dashboard-health", { headers: { "x-cache-bypass": "1" } });

export function useDashboardHealth() {
  return useSharedFetch(store);
}
