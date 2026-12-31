-- ============================================================
-- 2026-12-31  시험분석 · 펫세이프 인증 월별 문의 건수 표
-- ============================================================
--
--  왜: 와이에스환경의 시험분석과 펫세이프 인증은 목표가 「B2B 문의 하루 1건」인데 아직 자동으로 세는 경로가 없다.
--    2026년 월별 건수부터 /b2b 화면에서 손으로 넣는다. 자동 수집이 생기면 source = 'auto' 줄로 넣는다(표를 바꾸지 않아도 된다).
--    같은 달에 둘 다 있으면 화면은 손 입력을 쓴다. 광고비는 이미 있는 naver_campaign_daily 를 읽는다.
--
--  실행: Supabase > SQL Editor 에 이 파일 전체를 붙여넣고 실행. 여러 번 실행해도 안전하다.
--    새 표 하나만 만든다. 기존 표·데이터는 바꾸지 않는다.
--  순서: 이 SQL → 대시보드 배포. 먼저 배포돼도 화면은 죽지 않고 문의 칸에 「설정 필요」가 뜬다(광고비는 보인다).
--
--  쓰는 쪽·읽는 쪽: /api/b2b (서버 관리자 키 SUPABASE_SERVICE_ROLE_KEY 로만)
--  ★ 건수만 넣는다. note 는 무엇을 셌는지(예: 게시판만)만 적는다. 문의한 회사 이름·연락처는 넣지 않는다.
-- ============================================================

create table if not exists b2b_inquiry_monthly (
  month       text        not null check (month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),  -- YYYY-MM
  service     text        not null check (service in ('testing', 'petsafe')),       -- testing 시험분석, petsafe 펫세이프 인증
  source      text        not null default 'manual' check (source in ('manual', 'auto')),
  count       int         not null check (count between 0 and 999),                 -- 0 = 문의가 없었음을 확인한 달. 행이 없으면 입력 안 함
  note        text        check (char_length(note) <= 40),                          -- 센 범위
  updated_at  timestamptz not null default now(),
  primary key (month, service, source)
);

-- 잠금: RLS 켜기, 정책 없음, 익명·로그인 역할 권한 회수
alter table b2b_inquiry_monthly enable row level security;
revoke all on table b2b_inquiry_monthly from anon, authenticated, public;
grant  all on table b2b_inquiry_monthly to service_role;

-- 새 표를 API 가 바로 보게
notify pgrst, 'reload schema';

-- ── 확인: rls = true, open_grants = 0 이면 정상 ──
select c.relname as table_name, c.relrowsecurity as rls,
  (select count(*) from information_schema.role_table_grants g
    where g.table_name = 'b2b_inquiry_monthly' and g.grantee in ('anon', 'authenticated', 'PUBLIC')) as open_grants
from pg_class c
where c.relname = 'b2b_inquiry_monthly' and c.relkind = 'r';
