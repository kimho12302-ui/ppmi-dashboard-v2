// KST(UTC+9) 날짜 헬퍼.
//
// ★ 이 파일은 다른 모듈을 import 하지 않는다. scripts/lib/ig-shared.mjs(작업 스케줄러 공구 수집기·DM 워커)·integrity-test·
//   verify-summary-rpc 가 plain node 로 직접 읽는다(2026-12-01). 지키는 시험: scripts/tests/date.test.mjs 맨 아래.
//
// 배경(2026-08 리뷰): `Date.now() + 32400000` 매직넘버가 16곳에 흩어져 있었고,
// 일부(monthly-summary)는 아예 빠져 있어 Vercel(UTC) 런타임에서 KST 00:00~09:00 사이에
// "오늘"이 전날로 계산됐다. 같은 시간대에 pacing 은 오늘을 포함해, 두 화면의
// 이번 달 매출이 아침마다 하루치씩 어긋났다. → 여기 한 곳에서만 계산한다.

export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 86400000;

/** KST 기준 현재 시각(Date 객체). 필드(getFullYear 등)는 UTC 접근자로 읽을 것. */
export function kstNow(): Date {
  return new Date(Date.now() + KST_OFFSET_MS);
}

/** KST 기준 YYYY-MM-DD. offsetDays 로 상대일(어제=-1) 지정. */
export function kstDate(offsetDays = 0): string {
  return new Date(Date.now() + KST_OFFSET_MS + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** KST 기준 YYYY-MM (이번 달). */
export function kstMonth(): string {
  return kstDate().slice(0, 7);
}

/**
 * 시각(ISO 문자열·밀리초·Date)을 KST 벽시계로 옮긴 ISO 문자열. 날짜는 .slice(0, 10), 시:분은 .slice(11, 16).
 * 끝의 Z 는 「UTC」가 아니라 옮긴 결과라는 뜻으로 무시한다. 잘못된 시각이면 RangeError(예전 직접 계산과 같다).
 * (2026-12-01 중복 정리: `new Date(t + 9 * 3600 * 1000).toISOString()` 사본 20여 곳을 이것으로)
 */
export function kstIso(at: string | number | Date): string {
  const ms = typeof at === "string" ? new Date(at).getTime() : typeof at === "number" ? at : at.getTime();
  return new Date(ms + KST_OFFSET_MS).toISOString();
}

/** ISO 시각을 한국 날짜(YYYY-MM-DD)로. */
export function kstDayOf(iso: string): string {
  return kstIso(iso).slice(0, 10);
}

/** KST 기준 offsetDays 날의 0시를 UTC ISO 로. offsetDays=-1 이면 어제 0시(KST) */
export function kstDayStartIso(nowMs: number, offsetDays = 0): string {
  const kstMidnight = Math.floor((nowMs + KST_OFFSET_MS) / DAY_MS) * DAY_MS;
  return new Date(kstMidnight - KST_OFFSET_MS + offsetDays * DAY_MS).toISOString();
}

/**
 * 시각(DB timestamptz 문자열 등) → KST 「MM-DD HH:MM」(예: "12-01 09:15"). 못 읽는 값(null·빈 문자열·깨진 문자열)은 invalid.
 * DB 는 UTC(+00:00)로 돌려주므로 문자열을 자르지 않고 시각으로 읽어 9시간 더한다.
 * (2026-12-01 중복 정리: review-cs-ask kstShort·sales-entry-card sentAt·sales-match-editor stamp 세 벌을 이것으로.
 *  sales-entry-core kstStamp 는 「YYYY-MM-DD HH:MM:SS」에 못 읽으면 원문을 돌려주는 다른 형식이라 따로 둔다)
 */
export function kstMonthDayTime(iso: string | null | undefined, invalid = "-"): string {
  const t = Date.parse(iso ?? "");
  if (Number.isNaN(t)) return invalid;
  return kstIso(t).slice(5, 16).replace("T", " ");
}

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 실제로 있는 날짜(YYYY-MM-DD)인지. 2026-02-31 은 거절. 연·월·일을 Date.UTC 로 만들어 그대로 돌아오는지 본다.
 * (2026-12-01 중복 정리: sales-entry-core·sales-entry-file-core 의 같은 사본 두 벌을 이것으로.
 *  inventory.ts·wekeep-ingest-core.ts 의 isRealDate 는 ISO 왕복식이라 0000~0099 년에서 답이 달라 따로 둔다)
 */
export function isRealDate(s: unknown): s is string {
  if (typeof s !== "string" || !YMD_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/**
 * 직전 같은 길이 기간. from~to 가 n 일이면 그 바로 앞 n 일(prevTo = from 하루 전). 날짜는 UTC 자정으로 읽는다.
 * 잘못된 날짜면 RangeError(예전 직접 계산과 같다. 호출하는 쪽이 먼저 검사하거나 try 로 받는다).
 * (2026-12-01 중복 정리: /api/ads·dashboard·insights·channel-groups 네 곳의 같은 계산을 이것으로)
 */
export function prevPeriod(from: string, to: string): { prevFrom: string; prevTo: string } {
  const fromMs = new Date(from).getTime();
  const diff = new Date(to).getTime() - fromMs;
  return {
    prevFrom: new Date(fromMs - diff - DAY_MS).toISOString().slice(0, 10),
    prevTo: new Date(fromMs - DAY_MS).toISOString().slice(0, 10),
  };
}
