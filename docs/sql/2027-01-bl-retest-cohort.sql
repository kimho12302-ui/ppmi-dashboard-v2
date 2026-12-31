-- ============================================================
-- 2027-01  밸런스랩 재검사율: 첫 주문 월별 집계 표 (bl_retest_cohort)
-- ============================================================
--  왜: 재구매율 = 첫 검사 주문 뒤 180일 안에 다시 검사를 주문한 고객 비율(김호 2026-12-31).
--  ★ 개인정보: 고객 단위 행·휴대폰 번호·해시는 올리지 않는다. 월 × 판매처 묶음(둘)의 사람 수만 둔다.
--     셀러별로 나누지 않는다(분모가 작아 개인이 드러날 수 있음).
--  ★ 보안: RLS 켜고 정책 없음, 익명·로그인 역할 권한 회수. 대시보드 서버만 관리자 키로 읽고 쓴다.
--  실행: 대시보드 DB 의 Supabase > SQL Editor 에 전체를 붙여넣고 실행. 여러 번 실행해도 안전하다.
--  쓰는 쪽: POST /api/raw-ingest {source:'bl-retest-cohort', rows:[…]} (x-ppmi-key). 한 요청 = 표 전체. 매일 또는 매주 보낸다(8일 넘게 안 오면 상태 화면이 수집 중단으로 띄운다).
--  읽는 쪽: GET /api/bl-retest (src/lib/bl-retest-server.ts). 가장 늦은 computed_at 줄만 읽는다.
-- ============================================================
create table if not exists bl_retest_cohort (
  cohort_month    date        not null check (extract(day from cohort_month) = 1),  -- 첫 주문 월의 1일(한국 시간)
  seller_group    text        not null check (seller_group in ('smartstore', 'gonggu')),
  customers       int         not null check (customers >= 0),   -- 그 달에 처음 주문한 고객 수
  retest_30       int         not null check (retest_30 >= 0),   -- 첫 주문 뒤 30·90·180일 안에 다시 주문한 고객 수
  retest_90       int         not null,
  retest_180      int         not null,
  retest_30_ex14  int         not null check (retest_30_ex14 >= 0),  -- 14일 안 재주문만 있는 고객을 뺀 값
  retest_90_ex14  int         not null,
  retest_180_ex14 int         not null,
  as_of           date        not null,                          -- 검사 주문 DB 의 마지막 주문일(집계 기준일)
  computed_at     timestamptz not null default now(),            -- 받는 쪽이 한 요청의 모든 줄에 같은 값을 단다
  primary key (cohort_month, seller_group),
  check (retest_30 <= retest_90 and retest_90 <= retest_180 and retest_180 <= customers),
  check (retest_30_ex14 <= retest_90_ex14 and retest_90_ex14 <= retest_180_ex14),
  check (retest_30_ex14 <= retest_30 and retest_90_ex14 <= retest_90 and retest_180_ex14 <= retest_180)
);

alter table bl_retest_cohort enable row level security;
revoke all on bl_retest_cohort from anon, authenticated;

-- 확인: 0 이면 정상(첫 적재 전)
select count(*) as bl_retest_cohort_rows from bl_retest_cohort;
