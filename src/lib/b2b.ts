// 와이에스환경 B2B 두 사업(시험분석 · 펫세이프 인증)의 문의와 광고비 (2026-12-31 김호 「문의와 광고비부터」).
//
// 문의 건수는 사람이 /b2b 화면에서 넣는다(표 b2b_inquiry, docs/sql/2026-12-31-b2b-inquiry.sql).
// 광고비는 밸런스랩 네이버 검색광고 계정에 얹힌 캠페인을 이름으로 가른다(표 naver_campaign_daily).
// 이 캠페인들은 다른 화면에서는 계속 빠진다(naver-campaigns route, bl-pnl NOT_BALANCELAB). 여기서만 읽는다.
//
// ★ 「입력 없음」(null)과 「0건」을 가른다. 넣지 않은 달을 0 으로 보이면 문의가 없던 것으로 읽힌다.
// ★ 문의당 광고비는 만들지 않는다. 문의에는 광고를 거치지 않은 것도 있어 분자와 분모의 범위가 다르다.
import { isRealDate } from "./date";

export type B2bService = "testing" | "petsafe";

export const B2B_SERVICES: { key: B2bService; label: string; campaignLabel: string; campaign: RegExp }[] = [
  { key: "testing", label: "시험분석", campaignLabel: "와이에스환경기술연구소", campaign: /와이에스\s*환경/ },
  { key: "petsafe", label: "펫세이프 인증", campaignLabel: "한국반려동물안전인증센터", campaign: /반려동물\s*안전\s*인증\s*센터|펫\s*세이프/ },
];

/** 표에 보이는 달 수(이번 달 포함) */
export const B2B_MONTHS = 6;
export const B2B_MAX_COUNT = 999;

export function classifyB2bCampaign(name: string | null | undefined): B2bService | null {
  const n = String(name || "");
  return B2B_SERVICES.find((s) => s.campaign.test(n))?.key ?? null;
}

export const isB2bService = (v: unknown): v is B2bService => B2B_SERVICES.some((s) => s.key === v);

export interface InquiryRow { date: string; service: B2bService; count: number }
export interface B2bAdRow { date: string; campaign: string | null; cost: number | string | null; clicks: number | string | null }

/** 입력 검사. 앞날과 없는 날짜, 소수, 음수, 빈칸을 막는다(빈칸이 0건으로 저장되지 않게). */
export function parseInquiry(body: unknown, today: string): { ok: true; row: InquiryRow } | { ok: false; error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (!isB2bService(b.service)) return { ok: false, error: "사업을 고르세요(시험분석 또는 펫세이프 인증)" };
  if (!isRealDate(b.date)) return { ok: false, error: "날짜는 YYYY-MM-DD 로 넣으세요" };
  if (b.date > today) return { ok: false, error: "오늘보다 뒤 날짜는 넣을 수 없습니다" };
  if (typeof b.count !== "number" || !Number.isInteger(b.count) || b.count < 0 || b.count > B2B_MAX_COUNT) {
    return { ok: false, error: `문의 건수는 0~${B2B_MAX_COUNT} 사이 정수로 넣으세요` };
  }
  return { ok: true, row: { date: b.date, service: b.service, count: b.count } };
}

/** 끝 달(YYYY-MM)까지 n 개 달, 최근이 앞 */
export function recentMonths(endMonth: string, n = B2B_MONTHS): string[] {
  const [y, m] = endMonth.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
}

export interface B2bCell {
  /** null = 그 달에 넣은 값이 없다 */
  inquiries: number | null;
  /** 문의 값을 넣은 날 수 */
  daysEntered: number;
  /** null = 그 달에 수집된 캠페인 행이 없다 */
  cost: number | null;
  clicks: number | null;
}
export interface B2bMonth { month: string; cells: Record<B2bService, B2bCell> }

export function summarizeB2b(months: string[], inquiries: InquiryRow[], ads: B2bAdRow[]): B2bMonth[] {
  const empty = (): B2bCell => ({ inquiries: null, daysEntered: 0, cost: null, clicks: null });
  const out = months.map((month) => ({ month, cells: { testing: empty(), petsafe: empty() } }));
  const byMonth = new Map(out.map((r) => [r.month, r.cells]));
  for (const r of inquiries) {
    const c = byMonth.get(r.date.slice(0, 7))?.[r.service];
    if (!c) continue;
    c.inquiries = (c.inquiries ?? 0) + r.count;
    c.daysEntered += 1;
  }
  for (const r of ads) {
    const service = classifyB2bCampaign(r.campaign);
    const c = service && byMonth.get(r.date.slice(0, 7))?.[service];
    if (!c) continue;
    c.cost = (c.cost ?? 0) + Number(r.cost || 0);
    c.clicks = (c.clicks ?? 0) + Number(r.clicks || 0);
  }
  return out;
}
