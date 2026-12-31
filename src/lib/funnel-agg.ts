// 퍼널 화면의 판매처 나누기 (2026-12-31). 원천별 단계표·관리도(/api/funnel-control)와 같이 daily_sales.channel 이
// 정확히 그 판매처인 주문만 그 판매처 구매로 센다. 예전엔 공구와 기타 판매처 주문이 전부 스마트스토어로 들어가
// 스마트스토어 유입으로 나눈 전환율이 부풀었다.
export type FunnelStore = "smartstore" | "cafe24" | "coupang";
const STORES: readonly string[] = ["smartstore", "cafe24", "coupang"];

/** 퍼널 판매처. 공구·기타 판매처는 null(유입을 재지 않아 전환율에 넣지 않는다) */
export function funnelStoreOf(channel: string | null | undefined): FunnelStore | null {
  return channel && STORES.includes(channel) ? (channel as FunnelStore) : null;
}
