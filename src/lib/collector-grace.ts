// 수집기 심박 「실행 중단」 판정의 유예 일수 (2026-12-03 검수 H2). DB 를 모르는 순수 모듈이라 node 시험이 바로 부른다.
// 판정 본체는 src/lib/data-sources.ts classifyCollector.

/** 기본: 최근 2일 안에 실행 기록이 없으면 「실행 중단」. 매일 도는 수집기 기준이다 */
export const DEFAULT_RUN_GRACE_DAYS = 2;
/**
 * 매일 돌지 않는(아직 크론에 안 붙은) 수집기의 실행 유예 일수. 여기 있는 소스는 마지막 실행 뒤 이 일수까지 「실행 중단」으로 안 본다.
 *   saip-order-lines (2026-12-03, 볼트 saip_order.py push-orders): 처음엔 백필 한 번만 사람이 돌린다. 크론 dashboard-daily-collect 에
 *     매일 붙인 뒤에는 이 줄을 지워 기본(2일)으로 돌린다. 그래야 크론에서 빠졌을 때 이틀 만에 빨갛게 보인다(검수 H2).
 *   bl-retest-cohort, brand-repurchase-cohort (2026-12-31): 재검사 집계는 하루 사이에 거의 안 바뀌어 주 1회 보내도 된다.
 * 실패 보고(ok:false)는 유예와 상관없이 그대로 빨강이다.
 */
export const RUN_GRACE_DAYS: Readonly<Record<string, number>> = { "saip-order-lines": 8, "bl-retest-cohort": 8, "brand-repurchase-cohort": 8 };
/** 이 소스의 「최근 실행」 기준일(이 날 이후 실행이 있어야 정상) */
export function staleRunCutoffOf(source: string, today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (RUN_GRACE_DAYS[source] ?? DEFAULT_RUN_GRACE_DAYS));
  return d.toISOString().slice(0, 10);
}
