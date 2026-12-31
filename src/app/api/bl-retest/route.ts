export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { NO_CACHE_HEADER, cachedGET } from "@/lib/api-cache";
import { loadBlRetest } from "@/lib/bl-retest-server";

// 밸런스랩 재검사율(첫 주문 월별 집계)과 영양제 판매 수. 기간 필터를 받지 않는다(2026-12-31)
async function getImpl() {
  try {
    const body = await loadBlRetest();
    return NextResponse.json(body, body.setup || body.failed.cohorts || body.failed.supplement ? { headers: { [NO_CACHE_HEADER]: "1" } } : undefined);
  } catch (error) {
    console.error("bl-retest API error:", error);
    return NextResponse.json({ error: "재검사 집계를 읽지 못했습니다" }, { status: 500 });
  }
}

export const GET = cachedGET(getImpl, ["bl_retest_cohort", "product_sales", "daily_sales", "product_components"], []);
