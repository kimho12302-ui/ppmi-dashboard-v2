import { expandBrands, BL_TEST_LINES, classifyBlProduct, saipBrandKey } from "@/lib/brand-groups";
import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { fetchAll } from "@/lib/db";
import { isGonggu, isGongguAggregate, gongguSeller } from "@/lib/gonggu";
import { loadMasterLookups } from "@/lib/product-master-server";
import { masterByProductIn, type MasterLookups } from "@/lib/product-master-core";
import { cachedGET } from "@/lib/api-cache";
import { loadComponentIndex } from "@/lib/product-components-server";
import { expandSales } from "@/lib/product-components";

async function getImpl(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const brand = sp.get("brand") || "all";
  const from = sp.get("from") || "";
  const to = sp.get("to") || "";

  if (brand === "all") {
    return NextResponse.json({ error: "brand parameter required" }, { status: 400 });
  }

  // 사입은 유통 브랜드를 제품 찾기 표로 가른다. 못 읽으면 빈 표로 계산하지 않고 알린다(2026-12-04, 200 이 아니라 캐시 안 됨)
  let lookups: MasterLookups | null = null;
  if (brand === "saip") {
    const master = await loadMasterLookups();
    if (!master.ok) return NextResponse.json({ error: master.error, productMasterError: true }, { status: 503 });
    lookups = master.lookups;
  }

  try {
    // Product sales for this brand
    const [products, components] = await Promise.all([
      fetchAll(
        supabase.from("product_sales").select("date,brand,product,channel,lineup,category,revenue,quantity,buyers")
          .in("brand", expandBrands(brand)).gte("date", from).lte("date", to)
      ),
      loadComponentIndex(),
    ]);

    // "공구 합계" 집계 행 제외
    const allRows = products.filter(r => !isGongguAggregate(r));

    // ★ 스코프 정합(2026-08 리뷰): KPI(매출/주문/객단가)는 자체매출 기준인데
    //   라인업·제품·채널 카드만 공구를 포함해, 같은 페이지에서 밸런스랩 매출이 5.3배 어긋났다
    //   (KPI 267만 vs 라인업 1,411만). → 분해 카드도 자체매출 기준으로 통일하고,
    //   공구는 아래 gongguSales 섹션에서만 별도로 보여준다.
    //
    //   ⚠ 공구 제외는 **밸런스랩에만** 적용한다. `isGonggu` 는 `lineup` 유무로 판정하는데
    //   lineup 은 모든 브랜드의 정규 라인업 컬럼이기도 하다(너티 "하루루틴" 등).
    //   전 브랜드에 걸면 너티 168행이 전부 탈락해 제품 매출이 0이 된다(실측 12,029,450 → 0).
    const selfRows = brand === "balancelab" ? allRows.filter(r => !isGonggu(r)) : allRows;

    // ★ 제품 단위 칸은 판매 상품을 구성표로 기본 품목까지 푼 행으로 센다(2026-11-09, src/lib/product-components.ts).
    //   「냠 단호박」「냠 단호박_낱개」「사운드시리즈 냠+바삭」의 냠 몫이 한 줄로 모이고,
    //   「큐모발검사 뉴트리션 + 종이결과지」는 뉴트리션 1 + 종이결과지 1 로 나뉜다. 매출은 정가 비율로 나눠
    //   합은 그대로라 판매처·일별 합계는 안 바뀐다. 구매자 수는 대표 품목에만 남아 주문 합도 그대로다.
    //   원래 판매 상품명은 sale_product 에 남는다(사입 유통 브랜드·너티 라인업은 그 이름과 원장 lineup 으로 정한다).
    const filteredProducts = expandSales(selfRows, components);

    // ── Lineup/SubBrand breakdown ──
    // 라인업 키 결정은 시계열(누적 막대)에서도 같은 기준을 써야 하므로 함수로 뺀다.
    const lineupKey = (r: { product: string; sale_product?: string; lineup: string | null }): string => {
      if (brand === "nutty") return r.lineup || "기타";
      // 사입 판정은 오버뷰 카드와 공용 함수를 쓴다 (brand-groups.saipBrandKey). 판매 원장 이름으로 정본을 찾는다.
      if (brand === "saip") return saipBrandKey({ product: r.sale_product ?? r.product, lineup: r.lineup }, p => (lookups ? masterByProductIn(lookups, p)?.brand_ko : null) || null);
      if (brand === "balancelab") {
        // 검사 라인은 brand-groups 의 단일 분류기를 쓴다.
        // 이전에는 `includes("검사") → 큐모발검사` 하드코딩이라, 런칭 예정인
        // 타액검사·음식물과민증검사 매출이 전부 모발검사로 합산될 상태였다(2026-08 수정).
        const lineDef = BL_TEST_LINES.find(l => l.key === classifyBlProduct(r.product));
        return lineDef ? lineDef.label : (r.product.includes("영양제") ? "맞춤 영양제" : "기타");
      }
      if (brand === "ironpet") return r.product.includes("키트") || r.product.includes("검사") ? "검사 키트" : "기타";
      return r.lineup || "기타";
    };

    const lineupMap = new Map<string, { revenue: number; quantity: number; orders: number }>();
    for (const r of filteredProducts) {
      const key = lineupKey(r);
      const e = lineupMap.get(key) || { revenue: 0, quantity: 0, orders: 0 };
      e.revenue += Number(r.revenue || 0);
      e.quantity += Number(r.quantity || 0);
      e.orders += Number(r.buyers || 0);
      lineupMap.set(key, e);
    }
    const lineupBreakdown = Array.from(lineupMap.entries())
      .map(([lineup, d]) => ({ lineup, ...d }))
      .sort((a, b) => b.revenue - a.revenue);

    // ── Top products ──
    const productMap = new Map<string, { revenue: number; quantity: number }>();
    for (const r of filteredProducts) {
      const e = productMap.get(r.product) || { revenue: 0, quantity: 0 };
      e.revenue += Number(r.revenue || 0);
      e.quantity += Number(r.quantity || 0);
      productMap.set(r.product, e);
    }
    const topProducts = Array.from(productMap.entries())
      .map(([product, d]) => ({ product, ...d }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 20);

    // ── Channel breakdown ──
    const channelMap = new Map<string, { revenue: number; orders: number }>();
    for (const r of filteredProducts) {
      const e = channelMap.get(r.channel) || { revenue: 0, orders: 0 };
      e.revenue += Number(r.revenue || 0);
      e.orders += Number(r.buyers || 0);
      channelMap.set(r.channel, e);
    }
    const channelBreakdown = Array.from(channelMap.entries())
      .map(([channel, d]) => ({ channel, ...d }))
      .sort((a, b) => b.revenue - a.revenue);

    // ── Daily trend ──
    const trendMap = new Map<string, number>();
    for (const r of filteredProducts) {
      trendMap.set(r.date, (trendMap.get(r.date) || 0) + Number(r.revenue || 0));
    }
    const dailyTrend = Array.from(trendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, revenue]) => ({ date, revenue }));

    // ── 누적 막대용 시계열: 날짜 × (판매처 / 제품 / 라인업) ──
    // 화면에서 일/주/월로 접을 수 있게 날짜 단위로 내려준다.
    // 제품은 종류가 많아 상위 6개만 계열로 두고 나머지는 "기타"로 접는다(범례 폭발 방지).
    const TOP_N = 6;
    const topProductKeys = topProducts.slice(0, TOP_N).map(p => p.product);
    const topLineupKeys = lineupBreakdown.slice(0, TOP_N).map(l => l.lineup);

    const stackMap = new Map<string, { byChannel: Record<string, number>; byProduct: Record<string, number>; byLineup: Record<string, number> }>();
    for (const r of filteredProducts) {
      const e = stackMap.get(r.date) || { byChannel: {}, byProduct: {}, byLineup: {} };
      const rev = Number(r.revenue || 0);
      const ch = r.channel || "기타";
      e.byChannel[ch] = (e.byChannel[ch] || 0) + rev;
      const pk = topProductKeys.includes(r.product) ? r.product : "기타";
      e.byProduct[pk] = (e.byProduct[pk] || 0) + rev;
      const lk0 = lineupKey(r);
      const lk = topLineupKeys.includes(lk0) ? lk0 : "기타";
      e.byLineup[lk] = (e.byLineup[lk] || 0) + rev;
      stackMap.set(r.date, e);
    }
    const stackSeries = Array.from(stackMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({ date, ...d }));

    // ★ 넘침 묶음 이름이 "기타"인데, lineupKey()/제품명 자체가 "기타"일 수 있다.
    //   사입 라인업은 "기타"가 6,271,020원으로 1위라 상위 6개에 이미 들어가는데
    //   7종이라 넘침 "기타"가 또 붙어 키가 중복됐다. 같은 dataKey 로 막대가 두 번
    //   그려져 툴팁에 "기타 832,300원"이 두 줄로 떴다(2026-09-18 김호 발견).
    //   값 자체는 stackSeries 에서 이미 한 번만 합산되므로 금액은 맞았고, 키만 중복이었다.
    const withOverflow = (keys: string[], hasMore: boolean) =>
      Array.from(new Set(hasMore ? [...keys, "기타"] : keys));

    const stackKeys = {
      channels: Array.from(new Set(channelBreakdown.map(c => c.channel))),
      products: withOverflow(topProductKeys, topProducts.length > TOP_N),
      lineups: withOverflow(topLineupKeys, lineupBreakdown.length > TOP_N),
    };

    // ── Gonggu analysis (balancelab only) — product_sales 단일 소스 ──
    let gongguSales: { seller: string; revenue: number; orders: number }[] = [];
    let selfSalesTotal = 0;
    let gongguSalesTotal = 0;

    if (brand === "balancelab") {
      // 공구/자체판매 구분 ("공구 합계" 행은 이미 allRows에서 제외됨)
      const sellerMap = new Map<string, { revenue: number; orders: number }>();
      for (const r of allRows) {
        if (isGonggu(r)) {
          const seller = gongguSeller(r) || "기타";
          const e = sellerMap.get(seller) || { revenue: 0, orders: 0 };
          e.revenue += Number(r.revenue);
          e.orders += Number(r.buyers || 0);
          sellerMap.set(seller, e);
          gongguSalesTotal += Number(r.revenue);
        } else {
          selfSalesTotal += Number(r.revenue);
        }
      }
      gongguSales = Array.from(sellerMap.entries())
        .map(([seller, d]) => ({ seller, ...d }))
        .sort((a, b) => b.revenue - a.revenue);

      // Self vs gonggu daily trend
      const selfGongguMap = new Map<string, { self: number; gonggu: number }>();
      for (const r of allRows) {
        const e = selfGongguMap.get(r.date) || { self: 0, gonggu: 0 };
        if (isGonggu(r)) {
          e.gonggu += Number(r.revenue);
        } else {
          e.self += Number(r.revenue);
        }
        selfGongguMap.set(r.date, e);
      }
      const selfGongguTrend = Array.from(selfGongguMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, d]) => ({ date, ...d }));

      return NextResponse.json({
        lineupBreakdown, topProducts, channelBreakdown, dailyTrend, stackSeries, stackKeys,
        gongguSales, gongguSalesTotal, selfSalesTotal, selfGongguTrend,
      });
    }

    return NextResponse.json({
      lineupBreakdown, topProducts, channelBreakdown, dailyTrend, stackSeries, stackKeys,
    });
  } catch (error) {
    console.error("Brand detail API error:", error);
    return NextResponse.json({ error: "Failed to fetch" }, { status: 500 });
  }
}

// 5분 캐시·쓰기 후 무효화 (src/lib/api-cache.ts)
export const GET = cachedGET(getImpl, ["product_sales", "product_components", "product_master"], ["brand", "from", "to"]);
