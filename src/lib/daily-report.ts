// 매일 아침 텔레그램 일일 보고의 계산과 문구 (2026-12-31, /api/cron-daily-report 에서 뗌).
// 조회·발송은 라우트가 하고 여기는 순수 함수만 둔다(시험: scripts/tests/daily-report.test.mjs).
//
// 매출은 Overview 와 같은 자체매출이다: 공구 채널을 빼고, 밸런스랩 스마트스토어 행에 섞인 형식-A 공구도 뺀다(gonggu.ts).
// 판매 원장이 그날까지 안 들어왔으면 0원이 아니라 「미집계」로 적는다. 원장 마지막 날은 화면과 같은 전사 기준(sales-through.ts)이다.
import { formAByDateChannel, isGonggu, subtractFormAGonggu, type FormASource } from "./gonggu";
import { addDays } from "./chart-math";

export interface ReportSale { date: string; brand: string; channel: string; revenue: number | string | null; orders: number | string | null }
export interface ReportAd { channel: string; brand: string; spend: number | string | null }

export interface DailyReportInput {
  /** 보고하는 날(어제) */
  date: string;
  /** 이달 1일(또는 그제 중 이른 날)부터 보고하는 날까지의 daily_sales. total·공구 채널은 조회에서 뺀다 */
  sales: readonly ReportSale[];
  /** 같은 기간 밸런스랩 product_sales */
  blProducts: readonly FormASource[];
  /** 보고하는 날의 daily_ad_spend */
  ads: readonly ReportAd[];
  /** 전사 판매 원장 마지막 날 */
  salesThrough: string | null;
  /** 브랜드별 판매 원장 마지막 날. 전사 날짜는 가장 앞선 브랜드 기준이라, 뒤처진 브랜드를 따로 적는다 */
  brandThrough?: Record<string, string | null>;
  brandLabels: Record<string, string>;
}

export interface DailyReport { text: string; revenue: number | null }

const won = (n: number) => `₩${Math.round(n).toLocaleString("ko-KR")}`;
const num = (v: number | string | null | undefined) => Number(v) || 0;
const sumBy = <T,>(rows: readonly T[], f: (r: T) => number) => rows.reduce((s, r) => s + f(r), 0);

export function buildDailyReport(input: DailyReportInput): DailyReport {
  const { date, salesThrough, brandLabels } = input;
  const own = subtractFormAGonggu(input.sales, formAByDateChannel(input.blProducts));
  const on = (d: string) => own.filter((r) => r.date === d);
  const settled = !!salesThrough && salesThrough >= date;

  const day = on(date);
  const revenue = sumBy(day, (r) => num(r.revenue));
  const orders = sumBy(day, (r) => num(r.orders));
  const prevRevenue = sumBy(on(addDays(date, -1)), (r) => num(r.revenue));
  const adSpend = sumBy(input.ads.filter((r) => !r.channel.startsWith("ga4_")), (r) => num(r.spend));
  const gonggu = sumBy(input.blProducts.filter((r) => String(r.date).slice(0, 10) === date && isGonggu(r)), (r) => num(r.revenue));

  // 형식-A 공구는 매출에서만 뺄 수 있고 주문수는 나눌 수 없다. 섞인 날은 그렇다고 적는다
  const rawRevenue = sumBy(input.sales.filter((r) => r.date === date), (r) => num(r.revenue));
  const ordersNote = rawRevenue > revenue ? " (공구 주문 포함)" : "";
  // 두 주 넘게 기록이 없는 브랜드는 동기화 지연이 아니라 판매가 없는 것으로 보고 적지 않는다
  const lagging = Object.entries(input.brandThrough ?? {})
    .filter(([, d]) => d !== null && d < date && d >= addDays(date, -14))
    .map(([b, d]) => `${brandLabels[b] || b} ${(d as string).slice(5)}`);

  const monthStart = `${date.slice(0, 7)}-01`;
  const monthEnd = settled ? date : salesThrough;
  const hasMonth = !!monthEnd && monthEnd >= monthStart;
  const month = hasMonth ? sumBy(own.filter((r) => r.date >= monthStart && r.date <= (monthEnd as string)), (r) => num(r.revenue)) : 0;

  const change = prevRevenue > 0 ? (revenue / prevRevenue - 1) * 100 : null;
  const changeText = change === null ? "전일 대비 -" : `전일 대비 ${change >= 0 ? "+" : ""}${change.toFixed(1)}%`;

  const byBrand = new Map<string, { revenue: number; orders: number }>();
  for (const r of day) {
    const e = byBrand.get(r.brand) || { revenue: 0, orders: 0 };
    byBrand.set(r.brand, { revenue: e.revenue + num(r.revenue), orders: e.orders + num(r.orders) });
  }
  const brandLines = Array.from(byBrand)
    .filter(([, d]) => d.revenue > 0)
    .sort(([, a], [, b]) => b.revenue - a.revenue)
    .map(([b, d]) => `  ${brandLabels[b] || b}: ${won(d.revenue)} (${d.orders}건)`);

  const lines = [
    `📊 <b>PPMI 일별 리포트 ${date}</b>`,
    "",
    settled
      ? `💰 <b>자체매출</b>: ${won(revenue)} (${changeText})`
      : `💰 <b>자체매출</b>: 미집계 (판매 원장 ${salesThrough ? `${salesThrough.slice(5)}까지` : "없음"})`,
    `📦 주문수: ${settled ? `${orders}건${ordersNote}` : "미집계"}`,
    `📣 광고비: ${won(adSpend)}`,
    `📈 ROAS(자체매출 ÷ 광고비): ${settled && adSpend > 0 ? `${(revenue / adSpend).toFixed(2)}x` : "-"}`,
    ...(settled && gonggu > 0 ? [`🤝 공구(밸런스랩): ${won(gonggu)}, 위 매출에 넣지 않음`] : []),
    ...(settled && brandLines.length ? ["", "<b>브랜드별</b>", ...brandLines] : []),
    ...(settled && lagging.length ? ["", `⏳ 판매 기록이 더 앞에서 끝난 브랜드: ${lagging.join(", ")} (안 팔렸거나 아직 안 들어옴)`] : []),
    "",
    hasMonth ? `📅 이달 누계(${(monthEnd as string).slice(5)}까지): ${won(month)}` : "📅 이달 누계: 미집계",
  ];
  return { text: lines.join("\n"), revenue: settled ? revenue : null };
}
