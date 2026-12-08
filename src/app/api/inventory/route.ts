import { NextRequest, NextResponse } from "next/server";
import { cachedGET, NO_CACHE_HEADER } from "@/lib/api-cache";
import { kstDate } from "@/lib/date";
import { loadInventoryInputs, loadOrderLines, loadRgOptionHistory, loadSkuDaily } from "@/lib/inventory-server";
import { buildOrderCompare } from "@/lib/inventory-order-compare";
import { buildRgOptionChart } from "@/lib/coupang-rg-history";
import { loadExpiryLedger } from "@/lib/review-cs";
import { attachExpiry, buildShipoutHistory, unmatchedLedger } from "@/lib/inventory-expiry";
import { addDays, computeInventory, fillDailySeries, DEFAULT_SPEED_WINDOW, RATE_SERIES_DAYS, RATE_SERIES_LEAD, SPEED_WINDOWS, STATUS_LABEL, RG_OPTION_STATUS_LABEL } from "@/lib/inventory";

// 재고 화면(/inventory) 읽기 (2026-11-10). 계산은 src/lib/inventory.ts, 원천 읽기는 src/lib/inventory-server.ts.
//   GET /api/inventory?window=28          → 카드·표 (SKU 마다 판정)
//   GET /api/inventory?sku=…&days=90      → 상품 하나 날짜별(상세 그래프). days = 30 · 90 · 180 · all(1월 1일부터)
//     &compare=1&u=못파는양 (2026-12-03) → 같은 응답에 compare(발주 때 예상 vs 실제, src/lib/inventory-order-compare.ts)를 더한다.
//     없으면 응답·읽는 범위가 전과 같다(saip_order.py · cs_info.py 가 이 갈래를 읽음). series 는 어느 쪽이든 같은 값.
//   GET /api/inventory?rg_option=…        → 쿠팡 옵션 하나의 최근 30일 판매·재고(쿠팡 옵션별 표 상세 그래프, 2026-11-30)
// 위킵 표가 없으면(SQL 실행 전) 200 으로 { setupNeeded: true } 를 준다. 화면이 「SQL 실행 필요」를 띄운다.
// 유통기한(2026-12-02): 카드·표 응답의 행마다 expiry(src/lib/inventory-expiry.ts SkuExpiry, 원장에 없으면 null)와
//   expiry_ledger { pulled_at, rows, skipped, matched, unmatched } · expiry_error 를 붙인다. 원장은 cs_knowledge `_expiry_ledger`
//   (관리자 키로만 읽힘). 키·표가 없으면 조용히 null, 읽기 실패면 expiry_error 와 함께 이번 응답은 캐시하지 않는다.
//   「기존 재고 N개 먼저」 입고분은 이미 읽은 날짜별 위킵 출고로 선입선출 판정해 지금 출고분으로 올린다(2026-12-08, 로트마다 expiry.lots[].fifo).
//   CS 쪽이 같은 판단을 쓰려면 행의 expiry.primary(지금 출고분)·incoming(입고분)을 읽으면 된다.

const DETAIL_DAYS = ["30", "90", "180", "all"] as const;
const ALL_FROM = "2026-01-01";
/** 쿠팡 옵션 상세 그래프 기간(오늘 포함) */
const RG_CHART_DAYS = 30;

async function getImpl(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    const rgOption = sp.get("rg_option");
    if (rgOption !== null) {
      if (!/^[0-9]{1,20}$/.test(rgOption)) return NextResponse.json({ error: "rg_option 은 쿠팡 옵션 번호(숫자)입니다" }, { status: 400 });
      const to = kstDate();
      const from = addDays(to, -(RG_CHART_DAYS - 1));
      const hist = await loadRgOptionHistory(from, to);
      if (!hist) return NextResponse.json({ setupNeeded: true });
      const chart = buildRgOptionChart(hist, rgOption, from, to);
      if (!chart) return NextResponse.json({ error: "쿠팡 원천에 없는 옵션입니다" }, { status: 404 });
      return NextResponse.json(chart);
    }

    const sku = sp.get("sku");
    if (sku) {
      const daysParam = (DETAIL_DAYS as readonly string[]).includes(sp.get("days") || "") ? sp.get("days")! : "90";
      const to = kstDate(-1);
      const from = daysParam === "all" ? ALL_FROM : addDays(to, -(Number(daysParam) - 1));
      // 기간 앞 며칠을 더 읽어 첫날 재고를 전날 마감에서 잇는다
      const compare = sp.get("compare") === "1";
      // 비교는 기간 첫날 발주의 예상 하루(그 앞 180일 + 7일)까지 읽는다. series 는 전처럼 앞 7일 행으로만 잇는다(값이 바뀌지 않게)
      const lead = addDays(from, -7);
      const { mode, rows, missing } = await loadSkuDaily(sku, compare ? addDays(from, -(RATE_SERIES_DAYS + RATE_SERIES_LEAD)) : lead);
      if (missing) return NextResponse.json({ setupNeeded: true, mode });
      const series = fillDailySeries(compare ? rows.filter((r) => r.ymd >= lead) : rows, from, to);
      if (!compare) return NextResponse.json({ sku, from, to, days: daysParam, mode, series });
      const u = Number(sp.get("u"));
      const unsellable = Number.isFinite(u) && u >= 0 ? Math.floor(u) : 0;
      const orders = await loadOrderLines(sku);
      const cmp = buildOrderCompare({ rows, series, from, to, unsellable, status: orders.status, lines: orders.lines });
      return NextResponse.json({ sku, from, to, days: daysParam, mode, series, compare: cmp },
        // 발주 기록을 못 읽은 응답은 캐시에 박히지 않게
        orders.status === "error" ? { headers: { [NO_CACHE_HEADER]: "1" } } : undefined);
    }

    const w = Number(sp.get("window"));
    const window = (SPEED_WINDOWS as readonly number[]).includes(w) ? w : DEFAULT_SPEED_WINDOW;
    const [loaded, expiry] = await Promise.all([loadInventoryInputs(window), loadExpiryLedger()]);
    if (loaded.setupNeeded) {
      return NextResponse.json({ setupNeeded: true, mode: loaded.mode, missing: loaded.missing });
    }
    const result = computeInventory(loaded.input);
    const today = kstDate();
    const rows = attachExpiry(result.rows, expiry.ledger, today, buildShipoutHistory(loaded.input.daily, loaded.dailyFrom));
    const ledger = expiry.ledger;
    const expiryLedger = ledger ? {
      pulled_at: ledger.pulled_at, rows: ledger.rows, skipped: ledger.skipped,
      matched: rows.filter((r) => r.expiry !== null).length, unmatched: unmatchedLedger(result.rows, ledger),
    } : null;
    // labels: 상태값의 한글 이름. 화면 밖(PC 의 CS 추천 답 재료)에서 같은 이름표를 다시 만들지 않게 같이 보낸다(2026-11-30)
    return NextResponse.json({ ...result, rows, mode: loaded.mode, missing: loaded.missing, scale_error: loaded.scaleError, coupang_rg_error: loaded.coupangRgError, order_lines_status: loaded.orderLinesStatus, today,
      expiry_ledger: expiryLedger, expiry_error: expiry.error,
      labels: { status: STATUS_LABEL, rg_option_status: RG_OPTION_STATUS_LABEL } },
    // 원장을 못 읽은 응답은 5분 캐시에 박히지 않게(일시 오류가 유통기한 「-」로 굳지 않게)
    // 발주 기록을 못 읽은 응답도 캐시에 박히지 않게(과재고 예외가 입고 기준으로 굳지 않게)
    expiry.error || loaded.orderLinesStatus === "error" ? { headers: { [NO_CACHE_HEADER]: "1" } } : undefined);
  } catch (error) {
    console.error("inventory API error:", error);
    // 못 읽은 것을 빈 재고로 내보내지 않는다
    return NextResponse.json({ error: "재고를 불러오지 못했습니다", message: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export const GET = cachedGET(
  getImpl,
  ["raw_wekeep_snapshot", "raw_wekeep_daily", "wekeep_sku_map", "inventory_manual_stock", "inventory_orders", "inventory_notes",
    "inventory_rules", "inventory_costs", "product_sales", "product_components", "raw_coupang_rg_inventory", "coupang_rg_sku_map",
    // 유통기한 원장(cs_knowledge `_expiry_ledger`). PC 가 /api/review-cs/ingest 로 올리면 그 라우트가 이 태그를 지운다
    "cs_knowledge",
    // 사입 발주 기록(상세 그래프 발주 때 예상 vs 실제, 2026-12-03)
    "raw_saip_order_lines"],
  ["window", "sku", "days", "rg_option", "compare", "u"],
);
