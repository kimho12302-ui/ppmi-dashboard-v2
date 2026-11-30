// 「리뷰/CS」 탭 DB 연결 (2026-12-01). 규칙(검사·상태 전이·보관 기한)은 src/lib/review-cs-core.ts.
// 여기는 관리자 키 클라이언트(src/lib/supabase-admin.ts)를 이어 주고, 화면·PC 일꾼이 읽는 조회를 모은다.
// 표: docs/sql/2026-12-01-review-cs.sql. ★ 이 표 넷은 익명 키(src/lib/supabase.ts)로 만지지 않는다.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ASK_TABLE, CS_TABLE, KEY_MISSING_MESSAGE, KNOWLEDGE_TABLE, REVIEW_TABLE,
  isMissingTable, kstDayStartIso, postingStaleBefore, retentionCutoffs, setupReason, shouldRunRetention, sortReviewQueue,
  type DbError, type ReviewCsDb,
} from "@/lib/review-cs-core";

export type Ready =
  | { ok: true; db: ReviewCsDb; client: SupabaseClient }
  | { ok: false; why: string };

/** 관리자 키가 있으면 DB 포트를, 없으면 「설정 필요」 사유를 */
export function reviewCsDb(): Ready {
  const client = getSupabaseAdmin();
  if (!client) return { ok: false, why: KEY_MISSING_MESSAGE };
  const db: ReviewCsDb = {
    statusesById: async (table, ids) => {
      const { data, error } = await client.from(table).select("id,status").in("id", ids);
      return { data: (data ?? null) as { id: string; status: string }[] | null, error };
    },
    insertIgnore: async (table, rows) => {
      const { error } = await client.from(table).upsert(rows, { onConflict: "id", ignoreDuplicates: true });
      return { error };
    },
    updateIf: async (table, id, patch, statusIn) => {
      let q = client.from(table).update(patch).eq("id", id);
      if (statusIn) q = q.in("status", [...statusIn]);
      const { data, error } = await q.select("id");
      return { data: (data ?? null) as { id: string }[] | null, error };
    },
    upsertKnowledge: async (rows) => {
      const { error } = await client.from(KNOWLEDGE_TABLE).upsert(rows, { onConflict: "key" });
      return { error };
    },
    countAsksSince: async (askedBy, sinceIso) => {
      const { count, error } = await client.from(ASK_TABLE).select("id", { count: "exact", head: true })
        .eq("asked_by", askedBy).gte("asked_at", sinceIso);
      return { data: count ?? 0, error };
    },
    insertAsk: async (row) => {
      const { data, error } = await client.from(ASK_TABLE).insert(row).select("id").single();
      return { data: (data ?? null) as { id: string } | null, error };
    },
  };
  return { ok: true, db, client };
}

export type Loaded<T> =
  | { kind: "setup"; why: string }
  | { kind: "error"; error: DbError }
  | { kind: "ok"; data: T };

/** 표 없음·키 잘못(anon 키를 넣음)은 「설정 필요」, 그 밖은 오류 */
const setupOr = <T>(error: DbError): Loaded<T> => {
  const why = setupReason(error);
  return why ? { kind: "setup", why } : { kind: "error", error };
};

// ── 보관 정리 (인스턴스당 10분에 한 번) ──

let lastRetentionMs: number | null = null;

/** 보관 기한 지난 줄을 지운다. 실패해도 화면 조회는 계속한다(기록만 남김) */
async function cleanupExpired(client: SupabaseClient, nowMs: number): Promise<void> {
  if (!shouldRunRetention(lastRetentionMs, nowMs)) return;
  lastRetentionMs = nowMs;
  const cut = retentionCutoffs(nowMs);
  const jobs: [string, string, string][] = [
    [CS_TABLE, "updated_at", cut[CS_TABLE]],
    [ASK_TABLE, "asked_at", cut[ASK_TABLE]],
    [REVIEW_TABLE, "updated_at", cut[REVIEW_TABLE]],
  ];
  for (const [table, col, before] of jobs) {
    const { error } = await client.from(table).delete().lt(col, before);
    if (error && !isMissingTable(error)) console.error(`[review-cs] ${table} 보관 정리 실패: ${error.code ?? ""}`);
  }
}

// ── 화면 조회 ──

const CS_COLS = "id,channel,ext_id,created_at,product_name,product_no,question,last_message,recommended,basis,kind,seller_url,status,handled_by,handled_at,batch_at";
const REVIEW_COLS = "id,channel,review_id,created_at,product_name,rating,content,draft,final,status,posted_at,approved_by,error,updated_at";
const ASK_COLS = "id,question,product_hint,asked_by,asked_at,status,answer,answered_at";

export interface ScreenData {
  now: string;
  since: string;
  cs: Record<string, unknown>[];
  reviewQueue: Record<string, unknown>[];
  autoPosted: Record<string, unknown>[];
  autoReadyCount: number;
  asks: Record<string, unknown>[];
  /** 상품 참고 목록(본문 없이 이름·올린 시각만. 본문은 고를 때 ?part=knowledge&key= 로 따로 읽는다) */
  knowledge: { key: string; updated_at: string }[];
}

/** 화면 한 번 조회: 오늘·어제 받은 문의, 승인 대기 리뷰, 최근 자동 게시, 물어보기 최근 20, 상품 참고 */
export async function loadScreen(client: SupabaseClient, nowMs: number): Promise<Loaded<ScreenData>> {
  await cleanupExpired(client, nowMs);
  const since = kstDayStartIso(nowMs, -1);
  const viewSince = new Date(nowMs - 14 * 24 * 3600 * 1000).toISOString();
  const [cs, queue, viewOnly, auto, autoReady, asks, know] = await Promise.all([
    client.from(CS_TABLE).select(CS_COLS).gte("batch_at", since).order("batch_at", { ascending: false }).limit(300),
    client.from(REVIEW_TABLE).select(REVIEW_COLS).in("status", ["pending", "failed", "approved", "posting"]).order("rating").limit(300),
    // 쿠팡(답글 불가) 낮은 별점은 보기만. 최근 14일
    client.from(REVIEW_TABLE).select(REVIEW_COLS).eq("status", "view_only").lte("rating", 3).gte("updated_at", viewSince).order("rating").limit(100),
    // posted_at 이 빈 줄(PC 가 「이미 답글 있음」으로 넣은 것)은 우리가 단 게 아니라 뺀다(빼지 않으면 내림차순에서 null 이 먼저 와 30개를 차지한다)
    client.from(REVIEW_TABLE).select(REVIEW_COLS).eq("status", "posted").gte("rating", 4).not("posted_at", "is", null)
      .order("posted_at", { ascending: false }).limit(30),
    client.from(REVIEW_TABLE).select("id", { count: "exact", head: true }).eq("status", "auto_ready"),
    client.from(ASK_TABLE).select(ASK_COLS).order("asked_at", { ascending: false }).limit(20),
    client.from(KNOWLEDGE_TABLE).select("key,updated_at").order("key").limit(500),
  ]);
  for (const r of [cs, queue, viewOnly, auto, autoReady, asks, know]) {
    if (r.error) return setupOr(r.error);
  }
  type R = { status: string; rating: number; created_at: string | null };
  const reviewQueue = sortReviewQueue([...(queue.data ?? []), ...(viewOnly.data ?? [])] as unknown as R[]) as unknown as Record<string, unknown>[];
  return {
    kind: "ok",
    data: {
      now: new Date(nowMs).toISOString(),
      since,
      cs: (cs.data ?? []) as Record<string, unknown>[],
      reviewQueue,
      autoPosted: (auto.data ?? []) as Record<string, unknown>[],
      autoReadyCount: autoReady.count ?? 0,
      asks: (asks.data ?? []) as Record<string, unknown>[],
      knowledge: (know.data ?? []) as { key: string; updated_at: string }[],
    },
  };
}

/** 물어보기 몇 개만 다시 읽기(화면 20초 조회용, 가벼운 길) */
export async function loadAsks(client: SupabaseClient): Promise<Loaded<Record<string, unknown>[]>> {
  const { data, error } = await client.from(ASK_TABLE).select(ASK_COLS).order("asked_at", { ascending: false }).limit(20);
  if (error) return setupOr(error);
  return { kind: "ok", data: (data ?? []) as Record<string, unknown>[] };
}

/** 상품 참고 한 건(화면에서 상품을 고를 때만) */
export async function loadKnowledge(client: SupabaseClient, key: string): Promise<Loaded<{ key: string; json: unknown; updated_at: string } | null>> {
  const { data, error } = await client.from(KNOWLEDGE_TABLE).select("key,json,updated_at").eq("key", key).maybeSingle();
  if (error) return setupOr(error);
  return { kind: "ok", data: (data ?? null) as { key: string; json: unknown; updated_at: string } | null };
}

// ── PC 일꾼 할 일 ──

export interface WorkData {
  reviews: Record<string, unknown>[];
  asks: Record<string, unknown>[];
}

/**
 * 승인된 리뷰(쿠팡 제외)와 대기 중인 물어보기. 오래된 것부터.
 * posting 으로 30분 넘게 머문 리뷰(PC 가 도중에 죽음)도 status 와 함께 다시 내준다. PC 는 판매처에서 답글 유무를 보고 posted·failed 로 보고한다
 */
export async function loadWork(client: SupabaseClient, nowMs: number): Promise<Loaded<WorkData>> {
  const stale = postingStaleBefore(nowMs);
  const [rv, ak] = await Promise.all([
    client.from(REVIEW_TABLE).select("id,channel,review_id,product_name,rating,final,status,approved_by,updated_at")
      .or(`status.eq.approved,and(status.eq.posting,updated_at.lt.${stale})`)
      .neq("channel", "coupang").order("updated_at").limit(100),
    client.from(ASK_TABLE).select("id,question,product_hint,asked_by,asked_at").eq("status", "queued").order("asked_at").limit(20),
  ]);
  if (rv.error) return setupOr(rv.error);
  if (ak.error) return setupOr(ak.error);
  return { kind: "ok", data: { reviews: (rv.data ?? []) as Record<string, unknown>[], asks: (ak.data ?? []) as Record<string, unknown>[] } };
}
