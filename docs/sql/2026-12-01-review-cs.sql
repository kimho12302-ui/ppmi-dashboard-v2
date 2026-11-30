-- ============================================================
-- 2026-12-01  「리뷰/CS」 탭 표 4개 (cs_inbox · review_inbox · cs_asks · cs_knowledge)
-- ============================================================
--
--  왜: 스마트스토어·쿠팡·톡톡 문의와 리뷰를 대시보드 「입력·설정 > 리뷰/CS」 탭 한 곳에서 본다.
--    회사 PC 일꾼(볼트 settings/collectors/bin/cs_*.py, Claude 구독)이 하루 두 번 새 문의 + 추천 답, 새 리뷰 + 초안을 올리고,
--    사람은 화면에서 1~3점 리뷰를 승인하거나 문의를 「처리함」으로 넘긴다. 「바로 물어보기」 질문도 여기 대기열에 쌓인다.
--    설계 정본: 볼트 Work/PPMI/projects/CS-통합응대/대시보드-리뷰CS-설계.md
--
--  ★ 보안: 이 DB 의 익명 키는 공개 저장소에 있다. 그래서 이 표 넷은
--    (1) RLS 를 켜고 정책을 하나도 만들지 않으며 (2) anon·authenticated·public 의 권한을 모두 거둔다.
--    대시보드 서버 라우트만 관리자 키(Vercel 환경변수 SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_ 접두사 없음)로 읽고 쓴다.
--    service_role 은 RLS 를 우회한다. 이 표들에 함수(RPC)를 만들지 말 것(함수는 기본으로 public 실행 권한이 붙는다).
--  ★ 고객 개인정보: 주문번호·연락처·주소는 올리지 않는다. 가림은 PC(cs_archive.py)가 끝내서 보내고,
--    API 가 받을 때 정해진 칸만 받고 전화번호·이메일 꼴을 한 번 더 가린다(src/lib/review-cs-core.ts).
--  보관: 문의(cs_inbox) 14일·리뷰(review_inbox) 90일은 status_at 기준, 물어보기(cs_asks) 14일은 asked_at 기준. 화면 조회와 ingest 가 지난 줄을 지운다(인스턴스당 10분에 한 번).
--
--  실행: Supabase > SQL Editor 에 이 파일 전체를 붙여넣고 실행. 여러 번 실행해도 안전하다(create if not exists).
--  순서: Vercel 에 SUPABASE_SERVICE_ROLE_KEY 넣기 → 이 SQL → 배포 → 화면 「리뷰/CS」 탭이 「설정 필요」 대신 빈 목록을 보이면 정상.
--    SQL·키 전에 배포돼도 화면·API 는 죽지 않는다(GET 200 {setupNeeded:true}, POST 503).
--  쓰는 쪽: PC 일꾼 → POST /api/review-cs/ingest, GET(맡기: approved → posting)·POST /api/review-cs/work (x-ppmi-key)
--           화면 → POST /api/review-cs/action (로그인)
--  읽는 쪽: GET /api/review-cs (화면), 규칙 src/lib/review-cs-core.ts, DB 연결 src/lib/review-cs.ts
-- ============================================================

-- ── 1. 문의 (id = <channel>:<ext_id>) ──────────────────────
-- channel 예: ss_qna · ss_customer · talktalk · coupang_product · coupang_callcenter (cs_archive.py 채널 이름)
create table if not exists cs_inbox (
  id            text        primary key,
  channel       text        not null,
  ext_id        text        not null,            -- 판매처 쪽 번호(톡톡은 대화 주소)
  created_at    timestamptz,                     -- 고객이 문의한 시각(판매처 기준)
  product_name  text,
  product_no    text,
  question      text,                            -- 문의 본문(가림)
  last_message  text,                            -- 톡톡 마지막 메시지 미리보기(가림)
  recommended   text,                            -- 추천 답
  basis         text,                            -- 근거 메모(대응표·유통기한 원장 등)
  kind          text        not null default '기타'
                check (kind in ('유통기한', '배송', '교환반품', '성분급여', '기타')),
  seller_url    text        check (seller_url is null or seller_url like 'https://%'), -- 판매처 화면 주소
  status        text        not null default 'new' check (status in ('new', 'done', 'skip')),
  handled_by    text,                            -- 화면에서 「처리함」을 누른 사람
  handled_at    timestamptz,
  batch_at      timestamptz not null default now(), -- PC 가 이 줄을 올린 회차 시각(화면은 오늘·어제 회차만 보인다)
  status_at     timestamptz not null default now(), -- 상태가 바뀐 시각(보관 기한 14일 기준. 상태가 그대로인 재수집은 안 건드린다)
  updated_at    timestamptz not null default now()
);
create index if not exists cs_inbox_batch_at_idx  on cs_inbox (batch_at desc);
create index if not exists cs_inbox_status_at_idx on cs_inbox (status_at);

-- ── 2. 리뷰 (id = <channel>:<review_id>) ───────────────────
-- status: auto_ready(4·5점 자동 게시 대기) · pending(사람 확인) · approved(화면 승인, PC 가 다음 회차에 단다)
--         · posting(PC 가 맡음, GET /api/review-cs/work 가 조건부로 바꾼다) · posted · failed
--         · view_only(쿠팡, 판매자 답글 없음) · manual(화면 「건너뛰기」, 이미 답글 있음, PC already 보고)
-- 상태 전이 규칙 정본: src/lib/review-cs-core.ts 머리 주석
create table if not exists review_inbox (
  id            text        primary key,
  channel       text        not null check (channel in ('smartstore', 'cafe24', 'coupang')),
  review_id     text        not null,
  created_at    timestamptz,                     -- 리뷰 작성 시각(판매처 기준)
  product_name  text,
  rating        int         not null check (rating between 1 and 5),
  content       text,                            -- 리뷰 본문(가림)
  draft         text,                            -- PC 가 쓴 초안(4·5점은 검수받은 고정 문안 중 하나)
  final         text,                            -- 화면에서 승인한 최종 답글
  status        text        not null default 'pending'
                check (status in ('auto_ready', 'pending', 'approved', 'posting', 'posted', 'failed', 'view_only', 'manual')),
  source        text        check (source is null or source in ('auto', 'human')), -- 답글을 누가 정했나(auto = PC 4·5점 자동, human = 화면 승인)
  posted_at     timestamptz,
  posting_at    timestamptz,                     -- PC 가 맡은 시각(30분 넘으면 recheck 로만 나온다)
  approved_by   text,
  error         text,                            -- 게시 실패 사유
  status_at     timestamptz not null default now(), -- 상태가 바뀐 시각(보관 기한 90일 기준)
  updated_at    timestamptz not null default now()  -- 사람·PC 가 상태·답을 바꾼 시각(ingest 의 설명 칸 갱신은 안 건드린다)
);
create index if not exists review_inbox_status_idx     on review_inbox (status, rating);
create index if not exists review_inbox_posted_at_idx  on review_inbox (posted_at desc);
create index if not exists review_inbox_posting_at_idx on review_inbox (posting_at) where status = 'posting';
create index if not exists review_inbox_status_at_idx  on review_inbox (status_at);

-- ── 3. 바로 물어보기 대기열 ───────────────────────────────
create table if not exists cs_asks (
  id            uuid        primary key default gen_random_uuid(),
  question      text        not null check (char_length(question) between 1 and 1000),
  product_hint  text,
  asked_by      text        not null,            -- 로그인 이름(ppmi_user 쿠키)
  asked_at      timestamptz not null default now(),
  status        text        not null default 'queued' check (status in ('queued', 'answered', 'failed')),
  answer        text,                            -- PC 일꾼이 쓴 답
  error         text,                            -- 답을 못 쓴 사유(status failed)
  answered_at   timestamptz
);
create index if not exists cs_asks_asked_idx  on cs_asks (asked_by, asked_at desc);
create index if not exists cs_asks_status_idx on cs_asks (status, asked_at);

-- ── 4. 상품별 참고 (PC 가 하루 두 번 올림) ─────────────────
create table if not exists cs_knowledge (
  key           text        primary key,
  json          jsonb       not null,
  updated_at    timestamptz not null default now()
);

-- ── 5. 잠금: RLS 켜기, 정책 없음, 익명·로그인 역할 권한 회수 ──
alter table cs_inbox     enable row level security;
alter table review_inbox enable row level security;
alter table cs_asks      enable row level security;
alter table cs_knowledge enable row level security;

revoke all on table cs_inbox, review_inbox, cs_asks, cs_knowledge from anon, authenticated, public;
grant  all on table cs_inbox, review_inbox, cs_asks, cs_knowledge to service_role;

-- ── 확인: SQL Editor 는 마지막 결과만 보이므로 아래 select 셋은 하나씩 골라 따로 실행한다 ──
-- ① 넷 다 rls = true 여야 한다
select relname as table_name, relrowsecurity as rls
from pg_class
where relname in ('cs_inbox', 'review_inbox', 'cs_asks', 'cs_knowledge') and relkind = 'r'
order by relname;

-- ② 0행이어야 한다(익명·로그인 역할에 남은 권한 없음)
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_name in ('cs_inbox', 'review_inbox', 'cs_asks', 'cs_knowledge')
  and grantee in ('anon', 'authenticated', 'PUBLIC');

-- ③ 0행이어야 한다(정책 없음. 정책을 만들면 anon 이 다시 읽을 길이 생길 수 있다)
select tablename, policyname from pg_policies
where tablename in ('cs_inbox', 'review_inbox', 'cs_asks', 'cs_knowledge');
