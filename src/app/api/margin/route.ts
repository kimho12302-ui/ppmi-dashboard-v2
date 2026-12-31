export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { NO_CACHE_HEADER, cachedGET } from "@/lib/api-cache";
import { isYmd } from "@/lib/bl-retest";
import { loadMargin } from "@/lib/margin-server";

// 이익(일별 매출 보고 마진과 같은 기준). 고른 기간의 전체·브랜드별·달별 합과 빠진 날 (2026-12-31)
async function getImpl(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const from = sp.get("from"), to = sp.get("to");
  if (!isYmd(from) || !isYmd(to) || from > to) return NextResponse.json({ error: "유효한 from/to 날짜가 필요합니다 (YYYY-MM-DD)" }, { status: 400 });
  try {
    const body = await loadMargin(sp.get("brand") || "all", from, to);
    return NextResponse.json(body, body.setup ? { headers: { [NO_CACHE_HEADER]: "1" } } : undefined);
  } catch (error) {
    console.error("margin API error:", error);
    return NextResponse.json({ error: "이익 자료를 읽지 못했습니다" }, { status: 500 });
  }
}

export const GET = cachedGET(getImpl, ["margin_daily", "daily_sales", "daily_ad_spend"], ["brand", "from", "to"]);
