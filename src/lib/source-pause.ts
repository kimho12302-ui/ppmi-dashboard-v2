// 일부러 멈춘 소스 판정 (2026-12-31). DB 를 모르는 순수 모듈이라 node 시험이 바로 부른다.
// 멈춘 소스 목록은 src/lib/data-sources.ts INACTIVE_SOURCES.

export interface PausedSource {
  /** 이 날부터 멈춤. 마지막 집행일이 아니라 그 다음 날 */
  since: string;
  note: string;
  /**
   * true 면 since 이후 데이터가 들어오는 순간 저절로 「미운영」에서 빠진다.
   * 재개했는데 목록을 안 고치면 진짜 고장까지 「미운영」으로 가려지기 때문이다.
   * GFA 처럼 0원 행을 손으로 넣을 수 있는 소스에는 쓰지 않는다(0원 행이 재개로 읽힌다).
   */
  resumeOnData?: boolean;
}

/** 지금도 멈춰 있는가 */
export function isPaused(p: PausedSource | undefined, latestDate: string | null): boolean {
  if (!p) return false;
  return !(p.resumeOnData && latestDate !== null && latestDate >= p.since);
}

/** 멈춘 소스의 수집기는 새 데이터가 없는 게 당연하다. 「데이터 정지」만 정상으로 돌리고 실패·실행 중단은 그대로 둔다 */
export function healthWhilePaused<H extends string>(health: H, paused: boolean): H | "running" {
  return paused && health === "frozen" ? "running" : health;
}
