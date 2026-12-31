// 서버 전용 Supabase 관리자(service_role) 클라이언트 (2026-12-01 「리뷰/CS」 표 넷, 2026-12-03 「가격」 보기 표 셋).
//
// 왜: 대시보드의 익명 키(NEXT_PUBLIC_SUPABASE_ANON_KEY)는 공개 저장소에 있다. 고객 문의·리뷰가 들어가는
//   cs_inbox·review_inbox·cs_asks·cs_knowledge 는 RLS 를 켜고 anon·authenticated 권한을 주지 않는다
//   (docs/sql/2026-12-01-review-cs.sql). 재고 화면 「가격」 보기의 raw_listing_price·listing_map·price_change_log 도 같다
//   (docs/sql/2026-12-03-price-board.sql, src/lib/price-board.ts). 제품 정본 product_master·product_master_log 도 같다
//   (docs/sql/2026-12-04-product-master.sql, src/lib/product-master-server.ts). 시험분석·펫세이프 문의 건수 b2b_inquiry_monthly 도 같다
//   (docs/sql/2026-12-31-b2b-inquiry.sql, src/app/api/b2b/route.ts). 이 열 표는 이 클라이언트(RLS 우회)로만 읽고 쓴다.
// 그 밖의 표는 src/lib/supabase.ts 를 쓴다(2026-12-31부터 같은 서버 전용 키). 이쪽은 키가 없을 때 null 을 돌려줘 「설정 필요」로 답하는 표용이다.
// ★ 환경변수 이름에 NEXT_PUBLIC_ 을 붙이지 말 것(붙이면 브라우저 번들에 키가 들어간다).
//   'server-only' 는 이 파일이 화면 코드에 import 되면 빌드를 실패시킨다(Next 내장 별칭).
// 키가 없으면 import 할 때 죽지 않고 null 을 돌려준다. 라우트가 「설정 필요」로 답한다.
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | null = null;

export function hasServiceRoleKey(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.NEXT_PUBLIC_SUPABASE_URL);
}

/** 관리자 클라이언트. 키나 주소가 없으면 null */
export function getSupabaseAdmin(): SupabaseClient | null {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      // Next 14 의 fetch 캐시에 DB 응답이 남지 않게(고객 문의 가림본 포함)
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
    },
  });
  return cached;
}
