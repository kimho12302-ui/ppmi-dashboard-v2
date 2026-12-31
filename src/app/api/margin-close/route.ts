export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { NO_CACHE_HEADER, cachedGET } from "@/lib/api-cache";
import { loadMarginClose } from "@/lib/margin-close-server";

// 월 확정 마진(3PL 청구·정산으로 마감한 브랜드 × 달). 추정은 /api/margin 이 준다 (2026-12-31)
async function getImpl(req: NextRequest) {
  const year = req.nextUrl.searchParams.get("year") ?? "";
  if (!/^\d{4}$/.test(year)) return NextResponse.json({ error: "year 는 YYYY" }, { status: 400 });
  try {
    const body = await loadMarginClose(req.nextUrl.searchParams.get("brand") || "all", year);
    return NextResponse.json(body, body.setup ? { headers: { [NO_CACHE_HEADER]: "1" } } : undefined);
  } catch (error) {
    console.error("margin-close API error:", error);
    return NextResponse.json({ error: "확정 마진을 읽지 못했습니다" }, { status: 500 });
  }
}

export const GET = cachedGET(getImpl, ["pnl_close"], ["brand", "year"]);
