export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { NO_CACHE_HEADER, cachedGET } from "@/lib/api-cache";
import { isRepurchaseBrand } from "@/lib/brand-repurchase";
import { loadBrandRepurchase } from "@/lib/brand-repurchase-server";

// 사입 90일 재구매율, 아이언펫 180일 재검사율(첫 주문 월별 집계). 기간 필터를 받지 않는다(2026-12-31)
async function getImpl(req: NextRequest) {
  const brand = req.nextUrl.searchParams.get("brand");
  if (!isRepurchaseBrand(brand)) return NextResponse.json({ error: "brand 는 saip 또는 ironpet" }, { status: 400 });
  try {
    const body = await loadBrandRepurchase(brand);
    return NextResponse.json(body, body.setup ? { headers: { [NO_CACHE_HEADER]: "1" } } : undefined);
  } catch (error) {
    console.error("brand-repurchase API error:", error);
    return NextResponse.json({ error: "재구매 집계를 읽지 못했습니다" }, { status: 500 });
  }
}

export const GET = cachedGET(getImpl, ["brand_repurchase_cohort"], ["brand"]);
