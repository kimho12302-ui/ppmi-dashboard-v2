// 광고 전환 측정이 성립하지 않는 곳 (2026-11-03 한곳으로 모음).
//
// 화면마다 따로 적어 두면 한쪽만 고쳐지고 다른 쪽이 "전환 0 = 성과 0" 으로 남는다.
// 서버(라우트)와 화면(클라이언트) 양쪽에서 이 파일만 가져다 쓴다.

/**
 * 메타 픽셀에서 구매(Purchase) 이벤트가 막힌 브랜드.
 * 밸런스랩 픽셀은 건강 분류로 구매·리드가 막혀 있고 상세조회(ViewContent)만 살아 있다.
 * 이 브랜드의 메타 전환 0 은 "성과 0" 이 아니라 "측정 불가(미배선)" 다.
 */
export const META_PURCHASE_UNTRACKED_BRANDS: ReadonlySet<string> = new Set(["balancelab"]);

/**
 * 네이버 검색광고 계정 중 전환매출을 믿을 수 없는 계정.
 * 밸런스랩 계정은 장바구니 전환(add_to_cart)에 상품가가 붙어 전환·전환매출이 부풀려진다(2026-11-02 원인 확정).
 * 이 계정 캠페인은 ROAS·전환수로 판단하지 않는다.
 */
export const NAVER_ROAS_UNTRUSTED_ACCOUNTS: ReadonlySet<string> = new Set(["balancelab"]);

/** 측정 불가 표기 문구. 화면마다 다르게 쓰지 않는다. */
export const UNMEASURED_LABEL = "측정 불가(미배선)";

/**
 * 광고 원장(daily_ad_spend) 한 행의 전환이 "구매 전환"으로 측정되는지.
 *  - GA4 행: 구글 광고비 중복이라 애초에 집계 대상이 아니다.
 *  - 메타 × 구매 막힌 브랜드: 미배선.
 *  - 네이버 검색·쇼핑 × 밸런스랩: 장바구니 전환이 섞여 구매 전환으로 볼 수 없다.
 *    (daily_ad_spend 에는 계정 칸이 없어 브랜드로 가른다. 밸런스랩 브랜드 행 = 밸런스랩 계정)
 */
export function isPurchaseConversionMeasured(channel: string, brand: string): boolean {
  if (channel.startsWith("ga4_")) return false;
  if (channel === "meta" && META_PURCHASE_UNTRACKED_BRANDS.has(brand)) return false;
  if (channel.startsWith("naver_") && NAVER_ROAS_UNTRUSTED_ACCOUNTS.has(brand)) return false;
  return true;
}

// ── 매체 신고 ROAS (2026-12-31) ─────────────────────────────────────────
// 신고 ROAS = 구매 전환이 측정되는 행의 전환매출 ÷ 같은 행의 광고비. 한 매체에 측정되는 브랜드와 안 되는 브랜드가
// 섞이면(전체 보기) 안 되는 쪽은 분자·분모 모두에서 뺀다. 측정되는 광고비가 하나도 없으면 숫자가 아니라 null 이다.

/** 신고 ROAS 를 낼 수 없을 때 숫자 자리에 쓰는 문구 */
export const ROAS_UNJUDGEABLE_LABEL = "판단 불가";

/** 매체 신고와 실제 판매를 견줄 때 통째로 빼는 브랜드(신고값의 일부라도 믿을 수 없는 브랜드) */
export function isReportedRevenueUntrustedBrand(brand: string): boolean {
  return META_PURCHASE_UNTRACKED_BRANDS.has(brand) || NAVER_ROAS_UNTRUSTED_ACCOUNTS.has(brand);
}

/** 왜 못 재는지. 측정되는 행이면 null */
export function unmeasuredReason(channel: string, brand: string): string | null {
  if (channel.startsWith("ga4_") || isPurchaseConversionMeasured(channel, brand)) return null;
  if (channel === "meta") return "메타 픽셀의 구매 전환이 막혀 있어 성과 0이 아니라 측정 불가입니다";
  return "장바구니 전환이 매출로 잡혀 전환매출이 부풀려집니다";
}

export interface AdConversionRow {
  channel: string;
  brand: string;
  spend?: number | string | null;
  conversions?: number | string | null;
  conversion_value?: number | string | null;
}

export interface ReportedAds {
  /** 전체 광고비(측정 안 되는 행 포함). 실제로 쓴 돈이라 빼지 않는다 */
  spend: number;
  /** 아래 셋은 구매 전환이 측정되는 행만 */
  measuredSpend: number;
  measuredConversions: number;
  measuredValue: number;
  /** measuredValue ÷ measuredSpend. 측정되는 광고비가 없는데 돈은 썼으면 null(판단 불가) */
  roas: number | null;
  /** 광고비는 있는데 전환을 못 재 뺀 브랜드 */
  excludedBrands: string[];
  /** 뺀 이유(중복 없이) */
  reasons: string[];
}

/** 행들을 하나로 합친 신고 성과. GA4 행은 세지 않는다. */
export function sumReportedAds(rows: readonly AdConversionRow[]): ReportedAds {
  const out = { spend: 0, measuredSpend: 0, measuredConversions: 0, measuredValue: 0 };
  const excluded = new Set<string>();
  const reasons = new Set<string>();
  for (const r of rows) {
    if (r.channel.startsWith("ga4_")) continue;
    const spend = Number(r.spend) || 0;
    out.spend += spend;
    if (isPurchaseConversionMeasured(r.channel, r.brand)) {
      out.measuredSpend += spend;
      out.measuredConversions += Number(r.conversions) || 0;
      out.measuredValue += Number(r.conversion_value) || 0;
    } else if (spend > 0) {
      excluded.add(r.brand);
      const why = unmeasuredReason(r.channel, r.brand);
      if (why) reasons.add(why);
    }
  }
  const roas = out.measuredSpend > 0 ? out.measuredValue / out.measuredSpend : excluded.size > 0 ? null : 0;
  return { ...out, roas, excludedBrands: Array.from(excluded).sort(), reasons: Array.from(reasons) };
}

/** 매체별 신고 성과. 처음 나온 순서대로. */
export function reportedAdsByChannel(rows: readonly AdConversionRow[]): (ReportedAds & { channel: string })[] {
  const byChannel = new Map<string, AdConversionRow[]>();
  for (const r of rows) {
    if (r.channel.startsWith("ga4_")) continue;
    const list = byChannel.get(r.channel);
    if (list) list.push(r);
    else byChannel.set(r.channel, [r]);
  }
  return Array.from(byChannel, ([channel, list]) => ({ channel, ...sumReportedAds(list) }));
}
