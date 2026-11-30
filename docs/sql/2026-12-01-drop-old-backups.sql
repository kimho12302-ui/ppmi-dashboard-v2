-- 오래된 백업 표 2개 정리 (2026-12-01, 김호 확인 뒤에만 실행. 되돌릴 수 없음)
--
-- 왜: 대시보드 코드가 읽지 않는 일회성 백업이다(2026-11-30 중복 점검, 코드 grep 0건).
--   - product_sales_bak_20261028 : 10-28 밸런스랩 공구 매출 정정 전 사본(docs/sql/2026-10-28-bl-gonggu.sql). scripts/bl-gonggu-fix-sql.mjs 는 SQL 글자로만 언급(읽지 않음).
--     ★ anon 키로 읽힌다(익명 키는 공개 저장소에 있음) → 매출 원장 사본이 밖에서 읽히는 상태
--   - keyword_performance_legacy_backup_20261113 : 11-13 키워드 옛 캠페인 행 정리 전 사본
--     (docs/sql/2026-11-13-keyword-legacy-campaign-rows.sql). anon 은 못 읽음
--
-- 0) 지금 바로 해도 되는 것(되돌릴 수 있음): 매출 사본을 익명 키로 못 읽게 막기
revoke all on product_sales_bak_20261028 from anon, authenticated;

-- 순서: 1) 아래 확인 쿼리로 행 수를 보고 2) 필요하면 CSV 로 내려받아 둔 뒤 3) drop 을 실행한다.

-- 1) 확인
select 'product_sales_bak_20261028' as t, count(*) as rows, min(date) as from_date, max(date) as to_date from product_sales_bak_20261028
union all
select 'keyword_performance_legacy_backup_20261113', count(*), min(date), max(date) from keyword_performance_legacy_backup_20261113;

-- 3) 삭제
-- drop table if exists product_sales_bak_20261028;
-- drop table if exists keyword_performance_legacy_backup_20261113;
