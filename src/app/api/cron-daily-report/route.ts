import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { kstDate } from "@/lib/date";
import { fetchAll } from "@/lib/db";
import { fetchSalesThrough } from "@/lib/sales-through";
import { buildDailyReport, type ReportAd, type ReportSale } from "@/lib/daily-report";
import type { FormASource } from "@/lib/gonggu";
import { BRAND_NAMES } from "@/lib/types";
import { PET_BRANDS } from "@/lib/brand-groups";

const REPORT_BRANDS = [...PET_BRANDS, "balancelab"];
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || "";
// 발송 흔적용 의사 소스명. 관제판(L4.6 보고)이 이 행을 읽어 "보고가 실제로 나갔나"를 판정한다.
// sync_heartbeat 를 상태 저장소로 재사용하는 방식은 watchdog 라우트의 watchdog_manual_alert 와 같다.
const REPORT_SOURCE = "daily_report";

// 성공 여부를 돌려준다. 예전에는 던지지도 돌려주지도 않아서 발송 실패가 조용히 묻혔다.
async function sendTelegram(text: string): Promise<{ ok: boolean; why: string }> {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.warn("Telegram env not set");
    return { ok: false, why: "env_missing" };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text, parse_mode: "HTML" }),
    });
    return res.ok ? { ok: true, why: "" } : { ok: false, why: `http_${res.status}` };
  } catch {
    return { ok: false, why: "fetch_failed" };
  }
}

// 발송 흔적 남기기. 심박 기록이 실패해도 보고 자체를 되돌리지 않는다.
// supabase-js 는 DB 오류를 던지지 않고 error 로 돌려주므로 try/catch 만으로는 못 잡는다.
async function writeReportHeartbeat(dateStr: string, ok: boolean, note: string) {
  const now = new Date().toISOString();
  try {
    const { error } = await supabase.from("sync_heartbeat").upsert(
      {
        source: REPORT_SOURCE,
        last_run: now,
        ...(ok ? { last_success: now } : {}),
        ok,
        rows_written: ok ? 1 : 0,
        latest_data_date: dateStr,
        note,
      },
      { onConflict: "source" }
    );
    if (error) console.warn("daily_report heartbeat failed:", error.message);
  } catch (e) {
    console.warn("daily_report heartbeat threw:", e);
  }
}

export async function GET(req: NextRequest) {
  // Vercel cron 시크릿 검증
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const yesterday = kstDate(-1);
  try {
    const dayBefore = kstDate(-2);
    const monthStart = `${yesterday.slice(0, 7)}-01`;
    const salesFrom = dayBefore < monthStart ? dayBefore : monthStart;

    // fetchAll·fetchSalesThrough 는 조회가 실패하면 던진다. 오류를 0원 보고로 내보내지 않는다.
    // 매출 범위는 Overview(/api/dashboard)와 같다: 전사 합계 행·total·공구 채널 제외, 형식-A 공구는 daily-report.ts 가 뺀다.
    const [sales, blProducts, ads, salesThrough, brandDates] = await Promise.all([
      fetchAll<ReportSale>(supabase.from("daily_sales").select("date,brand,channel,revenue,orders")
        .gte("date", salesFrom).lte("date", yesterday).neq("brand", "all").neq("channel", "total").not("channel", "like", "공구%")),
      fetchAll<FormASource>(supabase.from("product_sales").select("date,channel,lineup,product,revenue")
        .gte("date", salesFrom).lte("date", yesterday).eq("brand", "balancelab")),
      fetchAll<ReportAd>(supabase.from("daily_ad_spend").select("brand,channel,spend").eq("date", yesterday).neq("brand", "all")),
      fetchSalesThrough("all"),
      Promise.all(REPORT_BRANDS.map(async (b) => [b, await fetchSalesThrough(b)] as const)),
    ]);

    const report = buildDailyReport({ date: yesterday, sales, blProducts, ads, salesThrough, brandThrough: Object.fromEntries(brandDates), brandLabels: BRAND_NAMES });
    const sent = await sendTelegram(report.text);
    await writeReportHeartbeat(yesterday, sent.ok, sent.ok ? (report.revenue === null ? "revenue=pending" : `revenue=${Math.round(report.revenue)}`) : `telegram_${sent.why}`);
    return NextResponse.json({ ok: true, date: yesterday, revenue: report.revenue, telegram: sent.ok });
  } catch (error) {
    console.error("Cron error:", error);
    // 원문 오류는 서버 로그에만 남기고, 보고 방에는 실패했다는 사실만 알린다
    await sendTelegram(`⚠️ PPMI 일별 리포트 ${yesterday} 실패: 데이터를 읽지 못했습니다. 대시보드에서 확인해 주세요.`);
    await writeReportHeartbeat(yesterday, false, "query_failed");
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
