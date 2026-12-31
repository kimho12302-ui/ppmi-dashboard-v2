// 「이 속도면 월말」 예상 (Overview 한 줄과 인사이트 페이싱이 같이 쓴다). 판매가 들어온 날의 하루 평균 × 그 달 날 수.
// 「누적 + 일평균 × 잔여일」로 하면 누적에 원장 마지막 날 뒤(오늘 장중 등)가 섞일 때 그 날을 두 번 센다.

export interface ProjectionInput {
  daysInMonth: number;
  paceStatus: string;
  /** 하루 평균(원장이 들어온 날 수로 나눈 값) */
  dailyAvg: number;
}

/** 초반(판단 보류)이거나 하루 평균이 0 이하면 null. 며칠치로 월말을 말하지 않는다 */
export function projectMonthEnd({ daysInMonth, paceStatus, dailyAvg }: ProjectionInput): number | null {
  return paceStatus !== "early" && dailyAvg > 0 ? dailyAvg * daysInMonth : null;
}

export interface MonthEndPacing {
  brand: string;
  /** 판매가 이만큼 들어와야 월말을 말한다 */
  minJudgeDays: number;
  month: string;
  daysInMonth: number;
  salesDays: number;
  salesDaysRemaining: number;
  paceStatus: string;
  target: { revenue: number };
  actual: { gonggu: number };
  remaining: { dailyAvgRevenue: number };
}

/** Overview 매출 카드 아래 한 줄. 말할 것이 없으면 null (초반, 판매 없음, 그 달 판매가 다 들어옴) */
export function monthEndLine(p: MonthEndPacing, fmt: (v: number) => string): string | null {
  if (p.salesDaysRemaining <= 0) return null;
  // paceStatus 의 "early" 는 매출 목표가 있을 때만 붙는다. 목표 없는 달·브랜드도 막으려고 판매 일수를 직접 본다
  if (p.salesDays < p.minJudgeDays) return null;
  const v = projectMonthEnd({ daysInMonth: p.daysInMonth, paceStatus: p.paceStatus, dailyAvg: p.remaining.dailyAvgRevenue });
  if (v === null) return null;
  const goal = p.target.revenue > 0 ? ` (목표의 ${Math.round((v / p.target.revenue) * 100)}%)` : "";
  return `이 속도면 ${Number(p.month.slice(5))}월 말 매출 ${fmt(Math.round(v))}${goal} · 판매 ${p.salesDays}일치 하루 평균 기준${p.actual.gonggu > 0 ? ", 공구 포함" : ""}`;
}
