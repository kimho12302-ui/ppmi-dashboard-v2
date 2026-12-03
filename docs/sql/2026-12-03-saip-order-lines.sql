-- ============================================================
-- 2026-12-03  사입 발주 기록 원천 표 (raw_saip_order_lines)
-- ============================================================
--
--  왜: 재고 상세 그래프에 「발주 때 예상한 소진 vs 실제 소진」을 그린다(김호 2026-12-03 「재고 발주 시에 예상 소진량과
--    실 소진량을 비교해서 볼 수 있으면 좋겠음. 그래프에서」). 발주 기록은 지금 김호 PC 의 발주서 폴더에만 있다
--    (Downloads/[사입] 파미나 발주서 · [사입] 고네이티브 발주서). 원천 정본은 DB raw_* 에 둔다(창구 하나에 수집 하나).
--
--  실행: Supabase > SQL Editor 에 붙여넣고 실행. 여러 번 실행해도 안전하다(create if not exists).
--  순서: 이 SQL → 대시보드 배포 → 볼트에서 한 번 올리기(백필 = 폴더 전체):
--          python -E "H:/내 드라이브/obsidian/Obsidian/settings/collectors/bin/saip_order.py" push-orders
--        → 크론 dashboard-daily-collect 에 같은 명령을 붙이면 매일 다시 보낸다(제안만, 크론은 아직 안 고침).
--    SQL 전에 배포돼도 화면은 안 깨진다: 표가 없으면 파미나·벳라이프·고네이티브 상품은 「발주 기록 표 없음」 회색 한 줄,
--    그 밖의 상품(너티·닥터레이 등)은 원래부터 입고일 기준으로 그린다.
--
--  쓰는 쪽: 볼트 settings/collectors/bin/saip_order.py push-orders
--           → POST /api/raw-ingest (source saip-order-lines, x-ppmi-key 필수, 검증 src/lib/wekeep-ingest-core.ts)
--           받으면 sync_heartbeat 에 saip-order-lines 를 남긴다(「대시보드 상태」 화면 「사입 발주 기록 (재고 그래프)」)
--  읽는 쪽: GET /api/inventory?sku=…&compare=1 (재고 상세 그래프), 계산 src/lib/inventory-order-compare.ts
--
--  묶음 규칙: 볼트는 매번 폴더 전체를 같은 read_at 으로 보낸다. 읽는 쪽은 공급사마다 가장 최근 read_at 의 줄만 쓴다.
--    회신 판에서 빠진 줄이나 3일 안 판 병합으로 발주일이 바뀐 옛 줄은 표에 남아도(지우지 않음) 그렇게 걸러진다.
--  개인정보 없음: 상품 코드 · 바코드 · 제품명 · 수량 · 발주서 파일 이름뿐.
-- ============================================================

create table if not exists raw_saip_order_lines (
  supplier     text        not null,              -- 「파미나」(이네이쳐: N&D · VETLIFE · Dental Treat 탭) · 「고네이티브」
  order_date   date        not null,              -- 발주서 파일 이름의 날짜(같은 발주의 여러 판은 하나: 회신 > 최종 > 조정요청 > 수정 > 처음)
  line_key     text        not null,              -- 파미나 = 아이템코드(PND0700027 등), 고네이티브 = 「치킨 4kg」 같은 상품 키
  sku_no       text,                              -- 위킵 SKU(raw_wekeep_snapshot.sku_no). 못 이은 줄은 비움(코드·바코드·이름은 그대로)
  barcode      text,
  item_code    text,
  item_name    text,
  qty          int         not null check (qty > 0),
  source_file  text        not null,              -- 고른 판의 파일 이름
  version      text,                              -- 회신 · 최종 · 조정요청 · 수정 · 예정 · 처음
  read_at      timestamptz not null,              -- 보낸 묶음 시각(같은 요청의 모든 줄이 같은 값)
  primary key (supplier, order_date, line_key)
);

create index if not exists raw_saip_order_lines_sku on raw_saip_order_lines (sku_no, order_date);
create index if not exists raw_saip_order_lines_batch on raw_saip_order_lines (supplier, read_at desc);

-- 대시보드는 anon 키로 읽고 쓴다(위킵·쿠팡 RG 원천 표와 같은 조건). 원천은 지우지 않는다(upsert 만): delete 권한을 주지 않는다.
grant select, insert, update on raw_saip_order_lines to anon, authenticated;
