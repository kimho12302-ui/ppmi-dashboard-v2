// 리뷰/CS 이력 시트 주소. 화면·가이드(브라우저)가 부르는 작은 파일이다.
// review-cs-core.ts(서버 규칙, 뒤보기 정규식 포함)를 브라우저 번들에 끌어들이지 않으려고 따로 둔다(2026-12-01 검수).
export const HISTORY_SHEET_URL = "https://docs.google.com/spreadsheets/d/1HwmC2nBBgeCVgelOnKLC39743Y5y805wzyzkRa22spA";
export const HISTORY_SHEET_NAME = "CS 문의·리뷰 이력";

/**
 * cs_knowledge 안 내부용 줄인가(밑줄로 시작하는 key, 예: 재고 화면용 유통기한 원장 `_expiry_ledger`, 2026-12-02).
 * 「바로 물어보기」 상품 고르기 목록과 상품 한 건 조회에서 뺀다. 상품 카드 key 는 「[스마트스토어] …」 꼴이라 밑줄로 시작하지 않는다
 */
export const isInternalKnowledgeKey = (key: string): boolean => key.startsWith("_");
