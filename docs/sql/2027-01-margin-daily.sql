-- ============================================================
-- 2027-01  이익: 날짜 × 브랜드 표 (margin_daily)
-- ============================================================
--  일별 매출 보고가 쓰는 마진 계산 결과를 그대로 받아 둔다. 화면은 더하기만 한다.
--  ★ 보안: RLS 켜고 정책 없음, 익명·로그인 역할 권한 회수. 대시보드 서버만 관리자 키로 읽고 쓴다.
--  실행: 대시보드 DB 의 Supabase > SQL Editor 에 전체를 붙여넣고 실행. 여러 번 실행해도 안전하다.
--  쓰는 쪽: POST /api/raw-ingest {source:'margin-daily', rows:[…]} (x-ppmi-key). (date, brand) 로 덮어쓴다.
--  읽는 쪽: GET /api/margin?brand&from&to
--  월 확정값은 여기 넣지 않는다. 확정 항목은 pnl_ledger(month, actual), 마감 합계는 pnl_close 에 둔다. pnl_ledger 에 일별 줄은 쓰지 않는다.
--  되돌리기: drop table margin_daily;  (화면은 옛 계산을 옛 이름으로 보여 준다)
-- ============================================================
create table if not exists margin_daily (
  date          date        not null,
  brand         text        not null check (brand in ('saip', 'nutty', 'ironpet', 'balancelab')),
  revenue       bigint      not null,   -- 부가세 포함 상품 매출
  net           bigint      not null,   -- 부가세 뺀 매출(원가 모르는 매출은 뺀 값)
  -- 아래 일곱 칸: 부가세 제외, 양수. null = 다른 항목에 묶였거나 계산하지 않는 값(0 과 다름)
  cost          bigint,                 -- 원가
  fee           bigint,                 -- 판매 수수료
  benefit       bigint,                 -- 적립·쿠폰
  ship_in       bigint,                 -- 고객이 낸 배송비(더하는 값)
  ship_cost     bigint,                 -- 출고·배송비
  storage       bigint,                 -- 보관·입고비
  ads           bigint,                 -- 광고비
  profit        bigint      not null,
  uncosted_net  bigint      not null,   -- 원가를 몰라 net 에서 뺀 매출
  uncosted_ads  bigint      not null,   -- 그 상품에 나간 광고비(ads 와 profit 에 안 들어감)
  estimated     boolean     not null,   -- 추정 비율이 섞였는지
  held          boolean     not null,   -- 판매처 하나의 계산이 빠진 채 나온 날
  computed_at   timestamptz not null default now(),
  primary key (date, brand)
);

alter table margin_daily enable row level security;
revoke all on margin_daily from public, anon, authenticated;
grant select, insert, update, delete on margin_daily to service_role;

-- 확인: 0 이면 정상(첫 적재 전)
select count(*) as margin_daily_rows from margin_daily;
