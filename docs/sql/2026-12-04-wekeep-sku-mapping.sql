-- ============================================================
-- 2026-12-04  재고 화면 「가격」 보기: 위킵 매칭관리 자동 연결 표 2개 (raw_wekeep_sku_mapping · listing_unlink)
-- ============================================================
--
--  왜: 김호 12-04 「위킵하고 스마트스토어하고 같은 관리코드인데 직접 확인할 필요가 있는지」.
--    위킵 매칭관리(판매처 상품 → 위킵 SKU × 수량)는 위킵·우리가 출고용으로 이미 확정한 연결이다.
--    가격 줄이 최신 위킵 매칭 스냅샷과 번호 또는 상품명·옵션명이 정확히 같으면 사람 확인 없이 연결로 친다.
--    규칙: src/lib/price-board-wekeep.ts. 자동 연결은 listing_map 에 쓰지 않고 화면을 읽을 때 계산한다(정본 = 이 스냅샷).
--
--  ★ 보안: 12-03 가격판 표(2026-12-03-price-board.sql)와 같은 잠금. RLS 켜고 정책 없음, 익명·로그인 역할 권한 회수.
--    대시보드 서버 라우트만 관리자 키(SUPABASE_SERVICE_ROLE_KEY)로 읽고 쓴다. 이 표들에 함수(RPC)를 만들지 말 것.
--    위킵 계정 번호(clientNo)는 수집기가 아예 보내지 않는다.
--
--  실행: Supabase > SQL Editor 에 이 파일 전체를 붙여넣고 실행. 여러 번 실행해도 안전하다(if not exists).
--    ★ 순서: 이 SQL → 대시보드 배포 → 볼트 수집기 첫 push. 배포 전이나 SQL 전이어도 가격판은 그대로 열리고
--      경고 한 줄(「위킵 자동 연결 꺼짐: 표 없음」)만 뜬다.
--  쓰는 쪽: 볼트 settings/collectors/bin/wekeep-sku-mapping.mjs → POST /api/raw-ingest {source:'wekeep-sku-mapping', rows:[…]} (x-ppmi-key)
--           한 요청 = 한 날짜 전체. 받는 쪽이 한 번의 upsert 로 넣고 모든 줄에 같은 ingested_at 을 단다.
--           화면은 최신 날짜의 가장 늦은 ingested_at 줄만 읽는다(같은 날 다시 보내도 반쪽·옛 줄이 안 섞임). 함수(RPC) 없이 한 문장으로 끝낸다
--           화면 「연결 풀기」 → POST /api/price-board/map (listing_unlink 에 기록, 다시 「확인」하면 지움)
--  읽는 쪽: GET /api/price-board (src/lib/price-board.ts readWekeep)
-- ============================================================

-- ── 1. 위킵 매칭관리 하루 스냅샷 ─────────────────────────────
-- 한 줄 = 위킵 매칭 하나. SKU 와 수량은 skus 배열 [{sku_no, qty}] (섞음 세트는 여럿, qty null = 수량 조회 실패)
create table if not exists raw_wekeep_sku_mapping (
  snap_date             date        not null,
  mapping_no            text        not null,                -- 위킵 매칭 번호(SKUM…)
  sale_channel_no       text,                                -- 위킵 판매처 번호
  sale_channel_name     text        not null,                -- 피피엠아이(스토어팜)·(쿠팡)·(카페24_매일배송)·(사입형B2C)·(B2C)
  channel_product_no    text,                                -- 스마트스토어 채널상품번호·NS ID / 쿠팡 sellerProductId / 카페24 P00000xx (없을 수 있음)
  channel_product_name  text        not null default '',     -- 주문에 찍힌 판매처 상품명(받은 그대로, 앞뒤 공백 포함)
  channel_option_name   text        not null default '',
  legacy_option_no      text,
  wekeep_product_name   text,                                -- 위킵 SKU 이름(첫 SKU)
  nsid_yn               boolean,
  wekeep_updated        text,                                -- 위킵 수정 시각 원문(YYYYMMDDhhmmssSSS)
  skus                  jsonb       not null,
  qty_ok                boolean     not null,                -- 수량 조회가 목록 SKU 와 맞고 전부 양수일 때만 true
  read_at               timestamptz,
  ingested_at           timestamptz not null default now(),  -- 받는 쪽이 한 요청의 모든 줄에 같은 값을 단다(읽기 묶음 기준)
  collected_at          timestamptz not null default now(),
  primary key (snap_date, mapping_no)
);
alter table raw_wekeep_sku_mapping add column if not exists ingested_at timestamptz not null default now();
create index if not exists raw_wekeep_sku_mapping_date_idx on raw_wekeep_sku_mapping (snap_date desc, ingested_at desc);

-- ── 2. 「연결 풀기」 기록 ─────────────────────────────────────
-- 위킵 자동 연결은 읽을 때 계산하므로, 사람이 푼 줄을 여기 남겨 다음 읽기에서 되살리지 않는다.
-- 화면에서 그 줄을 다시 「확인」하면 지운다(사람이 확인한 listing_map 이 언제나 이긴다).
create table if not exists listing_unlink (
  channel      text        not null check (channel in ('smartstore', 'coupang', 'cafe24')),
  store        text        not null,
  product_id   text        not null,
  option_id    text        not null default '',
  unlinked_at  timestamptz not null default now(),
  unlinked_by  text,
  note         text,
  primary key (channel, store, product_id, option_id)
);

-- ── 3. 잠금: RLS 켜기, 정책 없음, 익명·로그인 역할 권한 회수 ──
alter table raw_wekeep_sku_mapping enable row level security;
alter table listing_unlink         enable row level security;

revoke all on table raw_wekeep_sku_mapping, listing_unlink from anon, authenticated, public;
grant  all on table raw_wekeep_sku_mapping, listing_unlink to service_role;

-- ── 확인: SQL Editor 는 마지막 결과만 보이므로 아래 select 셋은 하나씩 골라 따로 실행한다 ──
-- ① 둘 다 rls = true 여야 한다
select relname as table_name, relrowsecurity as rls
from pg_class
where relname in ('raw_wekeep_sku_mapping', 'listing_unlink') and relkind = 'r'
order by relname;

-- ② 0행이어야 한다(익명·로그인 역할에 남은 권한 없음)
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_name in ('raw_wekeep_sku_mapping', 'listing_unlink')
  and grantee in ('anon', 'authenticated', 'PUBLIC');

-- ③ 0행이어야 한다(정책 없음)
select tablename, policyname from pg_policies
where tablename in ('raw_wekeep_sku_mapping', 'listing_unlink');

-- ④ 첫 push 뒤: 날짜별 줄 수와 수량 성공 수(12-04 실측 692줄, 수량 691)
-- select snap_date, count(*) as rows, count(*) filter (where qty_ok) as qty_ok from raw_wekeep_sku_mapping group by snap_date order by snap_date desc limit 5;
