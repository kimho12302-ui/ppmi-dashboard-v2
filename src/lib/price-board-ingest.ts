// 「가격」 보기 적재 흐름 (2026-12-03). DB 는 포트(IngestPort)로 받아 시험에서 가짜 DB 를 끼운다. 실제 연결은 src/lib/price-board.ts.
//   1. 요청 안 중복 정리(뒤 줄이 이김)
//   2. (판매처, 스토어, 날짜) 묶음을 날짜순으로: 상품마다 그날 앞 최근 30일 안 마지막 값과 비교 → 바뀐 칸
//   3. 그 묶음 가격 저장 → 그 상품들의 그날 detected 이력을 지우고 이번 계산 결과로 다시 쓴다
//      (같은 날 고친 값으로 다시 보내면 옛 이력이 남지 않게, 12-03 리뷰). 다른 상품(쿠팡 판매자배송·로켓그로스처럼 따로 오는 조각)의 이력은 건드리지 않는다
// 이 파일은 상대 경로 import 만 쓴다(node 시험).
import { addDays } from "./inventory";
import {
  DIFF_LOOKBACK_DAYS, dedupeListingRows, detectedKeysFor, diffSnapshots, groupForDiff, latestPerListing,
  type ChangeRow, type ListingRow,
} from "./price-board-core";

export type PriceRow = Pick<ListingRow, "snap_date" | "channel" | "store" | "product_id" | "option_id" | "list_price" | "sale_price" | "customer_price">;

export interface IngestPort {
  /** (channel, store) 에서 since 이상 before 미만 날짜의 줄 */
  previousRows(channel: string, store: string, since: string, before: string): Promise<PriceRow[]>;
  upsertListings(rows: (ListingRow & { collected_at: string })[]): Promise<void>;
  deleteChangeKeys(keys: string[]): Promise<void>;
  upsertChanges(rows: ChangeRow[]): Promise<void>;
}

/** 어느 단계에서 실패했나(화면·로그용) */
export class IngestStepError extends Error {
  readonly step: string;
  readonly cause: unknown;
  constructor(step: string, cause: unknown) {
    super(step);
    this.step = step;
    this.cause = cause;
  }
}

export interface IngestResult { written: number; duplicates: number; changes: number; previous_dates: Record<string, string | null> }

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw new IngestStepError(name, e);
  }
}

export async function runListingIngest(port: IngestPort, rows: readonly ListingRow[], collectedAt: string): Promise<IngestResult> {
  const { rows: unique, duplicates } = dedupeListingRows(rows);
  const previous: Record<string, string | null> = {};
  let written = 0;
  let changes = 0;
  for (const g of groupForDiff(unique)) {
    const prevRows = await step("직전 값 읽기", () => port.previousRows(g.channel, g.store, addDays(g.snap_date, -DIFF_LOOKBACK_DAYS), g.snap_date));
    const last = latestPerListing(prevRows);
    previous[`${g.channel}|${g.store}|${g.snap_date}`] = last.reduce<string | null>((m, r) => (m === null || r.snap_date > m ? r.snap_date : m), null);
    const diff = diffSnapshots(last, g.rows, g.snap_date);
    await step("가격 저장", () => port.upsertListings(g.rows.map((r) => ({ ...r, collected_at: collectedAt }))));
    written += g.rows.length;
    await step("변경 이력 정리", () => port.deleteChangeKeys(detectedKeysFor(g.snap_date, g.rows)));
    if (diff.length) await step("변경 이력 저장", () => port.upsertChanges(diff));
    changes += diff.length;
  }
  return { written, duplicates, changes, previous_dates: previous };
}
