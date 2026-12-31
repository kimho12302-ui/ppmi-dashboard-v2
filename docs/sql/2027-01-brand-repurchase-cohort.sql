-- ============================================================
-- 2027-01  사입 90일 재구매율 · 아이언펫 180일 재검사율: 첫 주문 월별 집계 표 (brand_repurchase_cohort)
-- ============================================================
--  ★ 개인정보: 고객 단위 행·이름·번호·해시는 올리지 않는다. 브랜드 × 첫 주문 월 × 판매처의 사람 수만 둔다.
--  ★ 보안: RLS 켜고 정책 없음, 익명·로그인 역할 권한 회수. 대시보드 서버만 관리자 키로 읽고 쓴다.
--  실행: 대시보드 DB 의 Supabase > SQL Editor 에 전체를 붙여넣고 실행. 여러 번 실행해도 안전하다.
--  쓰는 쪽: POST /api/raw-ingest {source:'brand-repurchase-cohort', rows:[…]} (x-ppmi-key). 한 요청 = 표 전체.
--  읽는 쪽: GET /api/brand-repurchase?brand=saip|ironpet. 가장 늦은 computed_at 줄만 읽는다.
-- ============================================================
create table if not exists brand_repurchase_cohort (
  brand         text        not null check (brand in ('saip', 'ironpet')),
  cohort_month  date        not null check (extract(day from cohort_month) = 1),  -- 첫 주문 월의 1일(한국 시간)
  channel       text        not null check (channel in ('smartstore', 'cafe24', 'all')),
  customers     int         not null,                          -- 그 달에 처음 주문한 고객 수
  -- eligible_N: 첫 주문일부터 N일째까지 판매 기록이 이어진 고객 수(분모). repeat_N: 그중 N일 안에 다시 산 고객 수
  eligible_30   int         not null,
  repeat_30     int         not null check (repeat_30 between 0 and eligible_30),
  eligible_60   int         not null,
  repeat_60     int         not null check (repeat_60 between 0 and eligible_60),
  eligible_90   int         not null,
  repeat_90     int         not null check (repeat_90 between 0 and eligible_90),
  eligible_180  int         not null,
  repeat_180    int         not null check (repeat_180 between 0 and eligible_180),
  as_of         date        not null,                          -- 판매 기록의 마지막 주문일(집계 기준일)
  computed_at   timestamptz not null default now(),            -- 받는 쪽이 한 요청의 모든 줄에 같은 값을 단다
  primary key (brand, cohort_month, channel),
  check (eligible_180 <= eligible_90 and eligible_90 <= eligible_60 and eligible_60 <= eligible_30 and eligible_30 <= customers)
);

alter table brand_repurchase_cohort enable row level security;
revoke all on brand_repurchase_cohort from anon, authenticated;

-- 확인: 0 이면 정상(첫 적재 전)
select count(*) as brand_repurchase_cohort_rows from brand_repurchase_cohort;
