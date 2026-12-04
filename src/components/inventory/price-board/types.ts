// 「가격」 보기 응답 모양 (GET /api/price-board). 계산은 src/lib/price-board-core.ts
import type { Board, Column } from "@/lib/price-board-core";

export interface CatalogEntry { key: string; sku_no: string; brand: string; supplier: string | null }
export type PriceBoardResponse =
  | { setupNeeded: true; why: string }
  | (Pick<Board, "groups" | "unmatched" | "out_of_scope"> & {
    setupNeeded: false;
    latest: string | null;
    /** 한국 날짜 오늘(열 읽은 날 경고 기준) */
    today: string;
    /** 제안·원가 재료 표를 못 읽었거나 비었을 때 */
    warnings: string[];
    /** 열마다 직전 날짜에 있던 상품이 최신 날짜에 안 들어온 수(옛 응답이면 없음) */
    dropped?: Record<string, { date: string; prev_date: string; missing: number }>;
    dates: Record<string, string>;
    columns: Column[];
    catalog: CatalogEntry[];
    /** 위킵 매칭 스냅샷 날짜·줄 수·자동 연결 칸 수(옛 응답이면 없음) */
    wekeep?: { snap_date: string | null; rows: number; auto: number; state?: "none" | "ok" | "stale" | "off" };
  });
export type PriceBoardReady = Exclude<PriceBoardResponse, { setupNeeded: true }>;

/** 재고 화면이 이미 가진 행에서 붙이는 값(하루 출고·남은 날) */
export interface StockInfo { per_day: number | null; runway: number | null; name: string }
