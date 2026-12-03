// 「가격」 보기 응답 모양 (GET /api/price-board). 계산은 src/lib/price-board-core.ts
import type { Board, Column } from "@/lib/price-board-core";

export interface CatalogEntry { key: string; sku_no: string; brand: string; supplier: string | null }
export type PriceBoardResponse =
  | { setupNeeded: true; why: string }
  | (Pick<Board, "groups" | "unmatched" | "out_of_scope"> & {
    setupNeeded: false;
    latest: string | null;
    dates: Record<string, string>;
    columns: Column[];
    catalog: CatalogEntry[];
  });
export type PriceBoardReady = Exclude<PriceBoardResponse, { setupNeeded: true }>;

/** 재고 화면이 이미 가진 행에서 붙이는 값(하루 출고·남은 날) */
export interface StockInfo { per_day: number | null; runway: number | null; name: string }
