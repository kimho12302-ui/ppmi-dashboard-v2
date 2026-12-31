// 와이에스환경 B2B 두 사업(시험분석 · 펫세이프 인증)의 문의와 광고비 (2026-12-31 김호 「문의와 광고비부터」).
//
// 문의 건수는 달 단위다(김호 「26년 월별 문의건수로 시작」). 사람이 /b2b 화면에서 넣는다
//   (표 b2b_inquiry_monthly, docs/sql/2026-12-31-b2b-inquiry.sql). 자동 수집이 생기면 같은 표에 source='auto' 로 넣으면 된다.
//   한 달에 손 입력과 자동 값이 둘 다 있으면 손 입력을 쓴다. 손 입력을 지우면 자동 값이 보인다.
// 광고비는 밸런스랩 네이버 검색광고 계정에 얹힌 캠페인을 이름으로 가른다(표 naver_campaign_daily).
// 이 캠페인들은 다른 화면에서는 계속 빠진다(naver-campaigns route, bl-pnl NOT_BALANCELAB). 여기서만 읽는다.
//
// ★ 「입력 없음」(null)과 「0건」을 가른다. 넣지 않은 달을 0 으로 보이면 문의가 없던 것으로 읽힌다.
// ★ 문의당 광고비는 만들지 않는다. 문의에는 광고를 거치지 않은 것도 있어 분자와 분모의 범위가 다르다.

export type B2bService = "testing" | "petsafe";

export const B2B_SERVICES: { key: B2bService; label: string; campaignLabel: string; campaign: RegExp }[] = [
  { key: "testing", label: "시험분석", campaignLabel: "와이에스환경기술연구소", campaign: /와이에스\s*환경/ },
  { key: "petsafe", label: "펫세이프 인증", campaignLabel: "한국반려동물안전인증센터", campaign: /반려동물\s*안전\s*인증\s*센터|펫\s*세이프/ },
];

/** 표가 시작하는 달. 2026년 1월부터 이번 달까지 보여 준다 */
export const B2B_START = "2026-01";
export const B2B_MAX_COUNT = 999;
export const B2B_MAX_NOTE = 40;

export function classifyB2bCampaign(name: string | null | undefined): B2bService | null {
  const n = String(name || "");
  return B2B_SERVICES.find((s) => s.campaign.test(n))?.key ?? null;
}

export const isB2bService = (v: unknown): v is B2bService => B2B_SERVICES.some((s) => s.key === v);

export type InquirySource = "manual" | "auto";
export interface InquiryRow { month: string; service: B2bService; source: InquirySource; count: number; note: string | null }
export interface B2bAdRow { date: string; campaign: string | null; cost: number | string | null; clicks: number | string | null }

/** 첫 달부터 끝 달(YYYY-MM)까지, 최근이 앞 */
export function monthsThrough(endMonth: string, start = B2B_START): string[] {
  const out: string[] = [];
  let [y, m] = start.split("-").map(Number);
  for (let k = start; k <= endMonth; k = `${y}-${String(m).padStart(2, "0")}`) {
    out.unshift(k);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

export interface InquiryEntry { month: string; count: number | null; note: string | null }

/** 입력 검사. count null 은 「입력 없음」으로 되돌리기다. 빈 글자나 빠진 칸은 0 도 null 도 아니라 오류로 막는다. */
export function parseInquiries(body: unknown, thisMonth: string): { ok: true; service: B2bService; entries: InquiryEntry[] } | { ok: false; error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (!isB2bService(b.service)) return { ok: false, error: "사업을 고르세요(시험분석 또는 펫세이프 인증)" };
  const allowed = new Set(monthsThrough(thisMonth));
  if (!Array.isArray(b.entries) || b.entries.length === 0) return { ok: false, error: "바꿀 달이 없습니다" };
  const entries: InquiryEntry[] = [];
  const seen = new Set<string>();
  for (const raw of b.entries) {
    const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    if (typeof e.month !== "string" || !allowed.has(e.month)) return { ok: false, error: `${B2B_START}부터 ${thisMonth} 사이 달만 넣을 수 있습니다` };
    if (seen.has(e.month)) return { ok: false, error: `${e.month} 이 두 번 들어 있습니다` };
    seen.add(e.month);
    if (e.count !== null && (typeof e.count !== "number" || !Number.isInteger(e.count) || e.count < 0 || e.count > B2B_MAX_COUNT)) {
      return { ok: false, error: `${e.month}: 문의 건수는 0~${B2B_MAX_COUNT} 사이 정수로 넣으세요` };
    }
    const note = typeof e.note === "string" ? e.note.trim() : "";
    if (note.length > B2B_MAX_NOTE) return { ok: false, error: `${e.month}: 센 범위는 ${B2B_MAX_NOTE}자까지 적을 수 있습니다` };
    entries.push({ month: e.month, count: e.count as number | null, note: note || null });
  }
  return { ok: true, service: b.service, entries };
}

export interface B2bCell {
  /** null = 그 달에 넣은 값이 없다 */
  inquiries: number | null;
  source: InquirySource | null;
  /** 무엇을 센 값인지(예: 게시판만) */
  note: string | null;
  /** null = 그 달에 수집된 캠페인 행이 없다 */
  cost: number | null;
  clicks: number | null;
}
export interface B2bMonth { month: string; cells: Record<B2bService, B2bCell> }

export function summarizeB2b(months: string[], inquiries: InquiryRow[], ads: B2bAdRow[]): B2bMonth[] {
  const empty = (): B2bCell => ({ inquiries: null, source: null, note: null, cost: null, clicks: null });
  const out = months.map((month) => ({ month, cells: { testing: empty(), petsafe: empty() } }));
  const byMonth = new Map(out.map((r) => [r.month, r.cells]));
  for (const r of inquiries) {
    const c = byMonth.get(r.month)?.[r.service];
    if (!c || c.source === "manual") continue; // 손 입력이 자동 값보다 먼저다
    Object.assign(c, { inquiries: r.count, source: r.source, note: r.note });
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
