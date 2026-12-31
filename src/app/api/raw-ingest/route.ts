import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { revalidateAfter } from "@/lib/api-cache";
import { ingestWekeep, isCollectorSource, COLLECTOR_SOURCES } from "@/lib/wekeep-ingest";
import { kstDate } from "@/lib/date";
import { refreshDateBatches } from "@/lib/coupang-keyword-range";
import { collectorKeyDenied, readJsonBody } from "@/lib/api-body";
import { validateListingRows } from "@/lib/price-board-core";
import { ingestListingPrice, ingestWekeepMapping } from "@/lib/price-board";
import { RETEST_SOURCE, validateRetestRows } from "@/lib/bl-retest";
import { ingestRetest } from "@/lib/bl-retest-server";
import { REPURCHASE_SOURCE, validateRepurchaseRows } from "@/lib/brand-repurchase";
import { ingestRepurchase } from "@/lib/brand-repurchase-server";
import { MARGIN_SOURCE, validateMarginRows } from "@/lib/margin";
import { ingestMargin } from "@/lib/margin-server";
import { MARGIN_CLOSE_SOURCE, validateCloseRows } from "@/lib/margin-close";
import { ingestMarginClose } from "@/lib/margin-close-server";
import { validateWekeepMapRows } from "@/lib/price-board-wekeep";

// 원천(raw) 수집 값을 받는 자리. 2026-09-17 신설.
//
// 쓰는 쪽은 로컬 크론 dashboard-daily-collect 다. aside 로 화면을 읽어 볼트에 쌓고
// 같은 값을 여기로 보낸다. 보는 쪽은 /raw 페이지(테이블 직접 조회)다.
//
// 기존 집계 테이블(daily_funnel·daily_ad_spend)은 건드리지 않는다. 화면 숫자가 바뀌면 안 된다.
// 이 라우트는 raw_* 테이블만 쓴다.
//
// 인증(2026-11-09 대시보드 잠금 이후): 미들웨어(src/middleware.ts)가 팀 로그인 쿠키 또는 x-ppmi-key 를 요구한다.
//   볼트 수집기는 lib/push.mjs → lib/dashboard-key.mjs 로 x-ppmi-key 를 붙여 보낸다.
//   위킵 재고(wekeep-*, 2026-11-10)·쿠팡 로켓그로스 재고(coupang-rg-inventory · coupang-rg-sku-map, 2026-11-10)는
//   이 라우트에서 한 번 더 x-ppmi-key 를 본다(사람 쿠키로는 못 씀, /api/wekeep-ingest 와 같음).
//   사입 발주 기록(saip-order-lines → raw_saip_order_lines, 2026-12-03, 볼트 saip_order.py push-orders)도 같은 길이다.
//   판매처 가격 스냅샷(listing-price → raw_listing_price, 2026-12-03, 재고 화면 「가격」 보기)도 x-ppmi-key 만 받는다.
//   이 표는 RLS 로 잠겨 있어 관리자 키(SUPABASE_SERVICE_ROLE_KEY)로 쓴다. 검사·중복 정리·바뀐 가격 이력은 src/lib/price-board*.ts.
//   위킵 매칭관리 스냅샷(wekeep-sku-mapping → raw_wekeep_sku_mapping, 2026-12-04, 볼트 bin/wekeep-sku-mapping.mjs)도 같은 길·같은 잠금이다.

type Source =
  | "cafe24-cart"
  | "smartstore-inflow"
  | "smartstore-customers"
  | "gfa-campaign"
  | "coupang-keyword";

// 소스 → 테이블과 충돌 키. 키가 자연키라 같은 날을 여러 번 보내도 덧쌓이지 않는다.
const TARGET: Record<Source, { table: string; onConflict: string }> = {
  "cafe24-cart": {
    table: "raw_cafe24_cart",
    onConflict: "ins_at,product,opt,qty,member,dup_no",
  },
  "smartstore-inflow": {
    table: "raw_smartstore_inflow",
    onConflict: "store,date,channel",
  },
  "smartstore-customers": {
    table: "raw_smartstore_customers",
    onConflict: "store,date",
  },
  "gfa-campaign": {
    table: "raw_gfa_campaign",
    onConflict: "account,date,campaign",
  },
  // 2026-09-18. 쿠팡 예약 일간 보고서의 키워드 행. row_key 는 수집기가 차원을 이어 붙여 만든다.
  "coupang-keyword": {
    table: "raw_coupang_keyword",
    onConflict: "row_key",
  },
};

// 한 번에 너무 많이 받으면 요청이 죽는다. 나눠 넣는다.
const CHUNK = 500;

/**
 * 쿠팡 키워드 원본 적재 뒤 그 날짜들의 일별 묶음(coupang_keyword_daily)을 다시 만든다. 2026-11-13(QA M-1).
 * ★ 수집은 이 단계 때문에 실패하지 않는다. 함수가 없거나(SQL 실행 전) 시간 제한에 걸려도 결과만 적고 넘어간다.
 *   묶음이 늦어도 요약 함수(coupang_keyword_summary)가 그날을 원본에서 합치므로 화면 숫자는 맞다(느릴 뿐).
 *   원본 표에 트리거를 걸지 않은 이유: 트리거가 실패하면 upsert 자체가 「저장 실패」가 된다.
 */
async function refreshCoupangDaily(rows: unknown[]): Promise<{ ok: boolean; dates: number; error?: string }> {
  const batches = refreshDateBatches(rows);
  let dates = 0;
  for (const p_dates of batches) {
    try {
      const { error } = await supabase.rpc("coupang_keyword_daily_refresh", { p_dates });
      if (error) return { ok: false, dates, error: `${error.code || ""} ${error.message}`.trim() };
      dates += p_dates.length;
    } catch (e) {
      return { ok: false, dates, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { ok: true, dates };
}

async function postImpl(req: NextRequest) {
  const parsed = await readJsonBody<{ source?: string; rows?: unknown[] }>(req, false);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  // 2026-11-10 위킵 재고(wekeep-snapshot · wekeep-daily)는 검증·심박이 따로 있어 전용 함수로 넘긴다(/api/wekeep-ingest 와 같음)
  // 쿠팡 RG 재고(coupang-rg-inventory · coupang-rg-sku-map, 같은 날 추가)도 같은 규칙·심박(coupang-rg-inventory)으로 받는다
  if (isCollectorSource(body.source)) {
    const denied = collectorKeyDenied(req, false);
    if (denied) return denied;
    const res = await ingestWekeep(body.source, body.rows, kstDate());
    return NextResponse.json(res.body, { status: res.status });
  }

  // 2026-12-03 판매처 가격(재고 화면 「가격」 보기). 사람 쿠키로는 못 쓴다. 한 줄이라도 틀리면 400 과 사유(앞 20개)
  if (body.source === "listing-price") {
    const denied = collectorKeyDenied(req, false);
    if (denied) return denied;
    // 판매가 없는 줄(못 읽음)은 그 줄만 건너뛰고 응답 skipped 에 센다. 한국 날짜 오늘보다 뒤 snap_date 는 400
    const v = validateListingRows(body.rows, kstDate());
    if (!v.ok) return NextResponse.json({ error: v.error, details: v.details }, { status: 400 });
    const res = await ingestListingPrice(v.value, v.skipped);
    return NextResponse.json(res.body, { status: res.status });
  }

  // 2026-12-04 위킵 매칭관리 스냅샷(가격판 자동 연결). x-ppmi-key 만. 한 요청 = 한 날짜 전체(그 날짜를 지우고 새로 넣음)
  if (body.source === "wekeep-sku-mapping") {
    const denied = collectorKeyDenied(req, false);
    if (denied) return denied;
    const v = validateWekeepMapRows(body.rows, kstDate());
    if (!v.ok) return NextResponse.json({ error: v.error, details: v.details }, { status: 400 });
    const res = await ingestWekeepMapping(v.value);
    return NextResponse.json(res.body, { status: res.status });
  }

  // 2026-12-31 밸런스랩 재검사 집계(첫 주문 월 × 판매처 묶음 사람 수). x-ppmi-key 만. 한 요청 = 표 전체. 모르는 칸이 있으면 400
  if (body.source === RETEST_SOURCE) {
    const denied = collectorKeyDenied(req, false);
    if (denied) return denied;
    const v = validateRetestRows(body.rows, kstDate());
    if (!v.ok) return NextResponse.json({ error: v.error, details: v.details }, { status: 400 });
    const res = await ingestRetest(v.rows);
    return NextResponse.json(res.body, { status: res.status });
  }

  // 2026-12-31 사입 재구매·아이언펫 재검사 집계(브랜드 × 첫 주문 월 × 판매처 사람 수). 규칙은 위와 같다
  if (body.source === REPURCHASE_SOURCE) {
    const denied = collectorKeyDenied(req, false);
    if (denied) return denied;
    const v = validateRepurchaseRows(body.rows, kstDate());
    if (!v.ok) return NextResponse.json({ error: v.error, details: v.details }, { status: 400 });
    const res = await ingestRepurchase(v.rows);
    return NextResponse.json(res.body, { status: res.status });
  }

  // 2026-12-31 날짜 × 브랜드 이익(일별 매출 보고 마진과 같은 계산). x-ppmi-key 만. (date, brand) 로 덮어쓰고 안 온 줄은 그대로 둔다
  if (body.source === MARGIN_SOURCE) {
    const denied = collectorKeyDenied(req, false);
    if (denied) return denied;
    const v = validateMarginRows(body.rows, kstDate());
    if (!v.ok) return NextResponse.json({ error: v.error, details: v.details }, { status: 400 });
    const res = await ingestMargin(v.rows);
    return NextResponse.json(res.body, { status: res.status });
  }

  // 월 확정 마진(브랜드 × 달). 같은 달을 다시 보내면 새 값으로 바꾼다
  if (body.source === MARGIN_CLOSE_SOURCE) {
    const denied = collectorKeyDenied(req, false);
    if (denied) return denied;
    const v = validateCloseRows(body.rows, kstDate());
    if (!v.ok) return NextResponse.json({ error: v.error, details: v.details }, { status: 400 });
    const res = await ingestMarginClose(v.rows);
    return NextResponse.json(res.body, { status: res.status });
  }

  const source = body.source as Source | undefined;
  if (!source || !(source in TARGET)) {
    return NextResponse.json(
      { error: `모르는 source: ${String(body.source)}`, allowed: [...Object.keys(TARGET), ...COLLECTOR_SOURCES, "listing-price", "wekeep-sku-mapping", RETEST_SOURCE, REPURCHASE_SOURCE, MARGIN_SOURCE, MARGIN_CLOSE_SOURCE] },
      { status: 400 }
    );
  }

  const rows = Array.isArray(body.rows) ? body.rows : null;
  if (!rows) {
    return NextResponse.json({ error: "rows 가 배열이 아닙니다" }, { status: 400 });
  }
  // 0건은 성공이 아니라 실패로 본다. 못 읽은 것과 없는 것을 여기서 구분할 수 없다.
  // 수집기가 0건이면 애초에 보내지 않는다(그쪽에서 이미 실패로 끝낸다).
  if (rows.length === 0) {
    return NextResponse.json({ error: "rows 가 비었습니다" }, { status: 400 });
  }

  const { table, onConflict } = TARGET[source];

  try {
    let written = 0;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      const { error } = await supabase.from(table).upsert(slice, { onConflict });
      if (error) throw error;
      written += slice.length;
    }
    if (source === "coupang-keyword") {
      const daily_refresh = await refreshCoupangDaily(rows);
      if (!daily_refresh.ok) console.warn("[raw-ingest] 쿠팡 일별 묶음 갱신 실패(수집은 성공):", daily_refresh.error);
      return NextResponse.json({ ok: true, table, written, daily_refresh });
    }
    return NextResponse.json({ ok: true, table, written });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: "저장 실패", message: msg, table }, { status: 500 });
  }
}

// 5분 캐시·쓰기 후 무효화 (src/lib/api-cache.ts)
export const POST = revalidateAfter(postImpl, ["raw_coupang_keyword", "raw_gfa_campaign", "raw_wekeep_snapshot", "raw_wekeep_daily",
  "raw_coupang_rg_inventory", "coupang_rg_sku_map", "raw_saip_order_lines", "bl_retest_cohort", "brand_repurchase_cohort", "margin_daily", "pnl_close", "sync_heartbeat"]);
