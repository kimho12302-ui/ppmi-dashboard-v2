// 재고 화면 「가격」 보기 DB 연결 (2026-12-03). 규칙은 src/lib/price-board-core.ts · price-board-match.ts.
// 표: docs/sql/2026-12-03-price-board.sql. ★ 이 표 셋(raw_listing_price · listing_map · price_change_log)은 관리자 키로만 만진다.
//   위킵 매칭표·원가·판매 구성표·쿠팡 RG 매칭표는 기존 화면처럼 익명 키(src/lib/supabase.ts)로 읽는다.
// 판매처(쿠팡·스마트스토어·카페24)는 여기서 부르지 않는다. 가격은 볼트 수집기가 PC 에서 읽어 /api/raw-ingest 로 보낸다
//   (쿠팡 공식 API 는 허용 IP 가 PC 라 Vercel 서버에서는 403).
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { supabase } from "@/lib/supabase";
import { fetchAll } from "@/lib/db";
import { isMissingTable } from "@/lib/bl-pnl";
import { addDays } from "@/lib/inventory";
import { kstDate } from "@/lib/date";
import { loadComponentRows } from "@/lib/product-components-server";
import { KEY_MISSING_MESSAGE, WRONG_KEY_MESSAGE, isPermissionDenied } from "@/lib/review-cs-core";
import {
  CHANGE_LOOKBACK_DAYS, CHANGE_TABLE, LISTING_TABLE, MAP_CHECK_DAYS, MAP_TABLE, PRICE_SETUP_MESSAGE, SNAPSHOT_LOOKBACK_DAYS,
  buildBoard, droppedSincePrevious, inScopeRows, latestPerColumn, listingKey,
  type Board, type ChangeRow, type ListingRow, type MapItem, type MapRow, type ProductInfo, type Skipped,
} from "@/lib/price-board-core";
import { buildCatalog, productTab, suggestListing, tabFromText, type CatalogItem, type CatalogSourceRow, type RgMapLike } from "@/lib/price-board-match";
import { IngestStepError, runListingIngest, type IngestPort } from "@/lib/price-board-ingest";
import {
  UNLINK_TABLE, WEKEEP_MAP_TABLE, buildWekeepIndex, matchWekeep, productOptionCounts, wekeepFreshness,
  type WekeepFreshState, type WekeepIngestRow, type WekeepMapRow,
} from "@/lib/price-board-wekeep";

type DbError = { code?: string; message?: string } | null | undefined;
export type Outcome = { status: number; body: Record<string, unknown> };

const CHUNK = 500;
const LISTING_COLUMNS = "snap_date,channel,store,sales_type,product_id,option_id,product_name,option_name,list_price,sale_price,customer_price,discount_note,status,on_sale,bundle_qty,stock,item_winner,auto_pricing,seller_code,barcode,url,brand";

/** 표 없음·키 잘못이면 「설정 필요」 사유 */
function setupWhy(error: DbError): string | null {
  if (isMissingTable(error as { code?: string })) return PRICE_SETUP_MESSAGE;
  if (isPermissionDenied(error as { code?: string })) return WRONG_KEY_MESSAGE;
  return null;
}
const failOutcome = (step: string, error: DbError): Outcome => {
  const why = setupWhy(error);
  if (why) return { status: 503, body: { ok: false, setupNeeded: true, error: why } };
  console.error(`[price-board ${step}]`, error?.code ?? "", error?.message ?? "");
  return { status: 500, body: { ok: false, step, error: `${step} 실패` } };
};
/** supabase 가 던진 오류를 DbError 로 */
const asDbError = (e: unknown): DbError => (e && typeof e === "object" ? (e as DbError) : { message: String(e) });

export function adminOrNull(): SupabaseClient | null {
  return getSupabaseAdmin();
}

// ── 적재 ──

/** 숫자 칸이 PostgREST 에서 문자열로 올 수 있어 숫자로 맞춘다 */
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
function normalizeListing(r: Record<string, unknown>): ListingRow {
  return {
    ...(r as unknown as ListingRow),
    option_id: String(r.option_id ?? ""), product_id: String(r.product_id),
    list_price: num(r.list_price), sale_price: Number(r.sale_price), customer_price: num(r.customer_price),
    bundle_qty: num(r.bundle_qty), stock: num(r.stock),
  };
}

/** 적재 흐름(src/lib/price-board-ingest.ts)에 끼우는 실제 DB 포트 */
function ingestPort(db: SupabaseClient): IngestPort {
  return {
    previousRows: async (channel, store, since, before) => {
      const rows = await fetchAll<Record<string, unknown>>(
        db.from(LISTING_TABLE).select("snap_date,channel,store,product_id,option_id,list_price,sale_price,customer_price")
          .eq("channel", channel).eq("store", store).lt("snap_date", before).gte("snap_date", since)
          .order("snap_date").order("product_id"),
        "option_id",
      );
      return rows.map(normalizeListing);
    },
    upsertListings: async (rows) => {
      for (let i = 0; i < rows.length; i += CHUNK) {
        const { error } = await db.from(LISTING_TABLE).upsert(rows.slice(i, i + CHUNK), { onConflict: "snap_date,channel,store,product_id,option_id" });
        if (error) throw error;
      }
    },
    deleteChangeKeys: async (keys) => {
      for (let i = 0; i < keys.length; i += 200) {
        const { error } = await db.from(CHANGE_TABLE).delete().in("dedup_key", keys.slice(i, i + 200));
        if (error) throw error;
      }
    },
    upsertChanges: async (rows) => {
      for (let i = 0; i < rows.length; i += CHUNK) {
        const { error } = await db.from(CHANGE_TABLE).upsert(rows.slice(i, i + CHUNK), { onConflict: "dedup_key" });
        if (error) throw error;
      }
    },
  };
}

/** 가격 스냅샷 적재(검사는 호출하는 쪽에서 끝냄). 흐름은 runListingIngest. skipped = 검사에서 건너뛴 줄(판매가 없음) */
export async function ingestListingPrice(rows: readonly ListingRow[], skipped: Skipped): Promise<Outcome> {
  const db = getSupabaseAdmin();
  if (!db) return { status: 503, body: { ok: false, setupNeeded: true, error: KEY_MISSING_MESSAGE } };
  try {
    const res = await runListingIngest(ingestPort(db), rows, new Date().toISOString());
    return { status: 200, body: { ok: true, table: LISTING_TABLE, ...res, skipped } };
  } catch (e) {
    if (e instanceof IngestStepError) return failOutcome(e.step, asDbError(e.cause));
    return failOutcome("적재", asDbError(e));
  }
}

/**
 * 위킵 매칭관리 스냅샷 적재(검사는 호출하는 쪽에서 끝냄, validateWekeepMapRows). 한 요청 = 한 날짜 전체.
 * 한 번의 upsert(한 문장이라 다 들어가거나 하나도 안 들어간다)로 넣고, 모든 줄에 같은 적재 시각(ingested_at)을 단다.
 * 화면은 최신 날짜의 가장 늦은 적재 시각 줄만 읽으므로, 같은 날 다시 보내 위킵에서 지운 매칭은 옛 적재 시각으로 남아 안 읽힌다(리뷰 L4).
 * 그 옛 줄은 넣은 뒤 지운다(지우기가 실패해도 화면은 맞다).
 */
export async function ingestWekeepMapping(rows: readonly WekeepIngestRow[]): Promise<Outcome> {
  const db = getSupabaseAdmin();
  if (!db) return { status: 503, body: { ok: false, setupNeeded: true, error: KEY_MISSING_MESSAGE } };
  const date = rows[0].snap_date;
  const ingestedAt = new Date().toISOString();
  const { error } = await db.from(WEKEEP_MAP_TABLE).upsert(rows.map((r) => ({ ...r, ingested_at: ingestedAt })), { onConflict: "snap_date,mapping_no" });
  if (error) return failOutcome("위킵 매칭 넣기", error);
  const { error: cleanErr } = await db.from(WEKEEP_MAP_TABLE).delete().eq("snap_date", date).lt("ingested_at", ingestedAt);
  if (cleanErr) console.error("[price-board 위킵 매칭 옛 줄 지우기]", cleanErr.code ?? "", cleanErr.message ?? "");
  return { status: 200, body: { ok: true, table: WEKEEP_MAP_TABLE, snap_date: date, ingested_at: ingestedAt, written: rows.length } };
}

// ── 화면 읽기 ──

interface CostRow { cost_key: string; sku_no: string | null; cost: number | string }

async function readAnon<T>(table: string, select: string, order: string, tie: string | null): Promise<T[]> {
  try {
    return await fetchAll<T>(supabase.from(table).select(select).order(order), tie);
  } catch (error) {
    if (isMissingTable(error as { code?: string })) return [];
    throw error;
  }
}

/**
 * 제안·원가 재료 표 읽기. 못 읽거나 비었으면 빈 목록과 경고 한 줄(화면에 보인다. 조용히 「제안 없음」으로 넘어가지 않게, 12-03 리뷰).
 * ★ 이 재료 표(wekeep_sku_map·inventory_costs·product_components·coupang_rg_sku_map)는 아직 익명 키로 쓰기가 열려 있다.
 *   누가 고쳐 넣으면 제안·원가가 틀어질 수 있다. 보호(RLS·관리자 키 전환)는 2단계 과제(기획 7-4절 「익명 쓰기 회수」).
 */
async function readSource<T>(label: string, read: () => Promise<T[]>): Promise<{ rows: T[]; warning: string | null }> {
  try {
    const rows = await read();
    return { rows, warning: rows.length ? null : `${label} 표가 비어 있음(연결 제안·원가가 빠짐)` };
  } catch (e) {
    console.error(`[price-board ${label}]`, asDbError(e)?.message ?? "");
    return { rows: [], warning: `${label} 표를 못 읽음(연결 제안·원가가 빠짐)` };
  }
}

/** 위킵 매칭표 + 원가 → 제품 정보(가격판 묶음 이름·브랜드·원가) */
export function productInfos(catalog: readonly CatalogItem[], costs: readonly CostRow[]): ProductInfo[] {
  const costBy = new Map<string, number>();
  for (const c of costs) {
    const n = Number(c.cost);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (c.sku_no) costBy.set(c.sku_no, n);
    if (c.cost_key && !costBy.has(c.cost_key)) costBy.set(c.cost_key, n);
  }
  return catalog.map((c) => ({ key: c.key, sku_no: c.sku_no, brand: c.brand, supplier: c.supplier, unit_cost: costBy.get(c.sku_no) ?? null }));
}

export type BoardLoad =
  | { kind: "setup"; why: string }
  | { kind: "ok"; board: Board; dates: Record<string, string>; catalog: { key: string; sku_no: string; brand: string; supplier: string | null }[]; latest: string | null;
    today: string; warnings: string[]; dropped: Record<string, { date: string; prev_date: string; missing: number }>;
    /** 위킵 매칭 스냅샷 날짜(없으면 null)·상태(none·ok·stale 3일 넘음·off 7일 넘어 자동 끔)·자동 연결된 칸 수(전체 탭) */
    wekeep: { snap_date: string | null; rows: number; auto: number; state: WekeepFreshState } };

const WEKEEP_COLUMNS = "mapping_no,sale_channel_name,channel_product_no,channel_product_name,channel_option_name,legacy_option_no,wekeep_product_name,skus,qty_ok";
/**
 * 위킵 매칭 최신 스냅샷 + 끊은 기록. 표가 없으면(SQL 실행 전) 가격판은 그대로 두고 경고 한 줄만(자동 연결 없음).
 * 둘 다 관리자 키로만 읽는다(RLS 잠금 표).
 */
async function readWekeep(db: SupabaseClient): Promise<{ snapDate: string | null; rows: WekeepMapRow[]; unlinked: Set<string>; warning: string | null }> {
  const off = (why: string) => ({ snapDate: null, rows: [], unlinked: new Set<string>(), warning: why });
  try {
    // 최신 날짜의 가장 늦은 적재 시각 한 묶음만(같은 날 다시 보낸 경우 옛 묶음 줄은 안 읽는다)
    const { data: top, error } = await db.from(WEKEEP_MAP_TABLE).select("snap_date,ingested_at")
      .order("snap_date", { ascending: false }).order("ingested_at", { ascending: false }).limit(1);
    if (error) throw error;
    const head = (top as { snap_date: string; ingested_at: string }[] | null)?.[0] ?? null;
    const snapDate = head?.snap_date ?? null;
    const rows = head
      ? await fetchAll<WekeepMapRow>(db.from(WEKEEP_MAP_TABLE).select(WEKEEP_COLUMNS).eq("snap_date", head.snap_date).eq("ingested_at", head.ingested_at).order("mapping_no"), null)
      : [];
    const gone = await fetchAll<{ channel: string; store: string; product_id: string; option_id: string }>(
      db.from(UNLINK_TABLE).select("channel,store,product_id,option_id").order("channel").order("store").order("product_id"), "option_id");
    return { snapDate, rows, unlinked: new Set(gone.map((g) => listingKey({ ...g, option_id: g.option_id ?? "" }))), warning: null };
  } catch (e) {
    const err = asDbError(e);
    if (isMissingTable(err as { code?: string })) return off("위킵 자동 연결 꺼짐: 표 없음, SQL 실행 필요 (docs/sql/2026-12-04-wekeep-sku-mapping.sql)");
    console.error("[price-board 위킵 매칭]", err?.code ?? "", err?.message ?? "");
    return off("위킵 매칭표를 못 읽어 위킵 자동 연결이 꺼져 있습니다");
  }
}

/** 화면 한 번 그릴 값 전부. 재고 계산(187일 출고)은 돌리지 않는다. 하루 출고·남은 날은 화면이 이미 가진 재고 행에서 sku_no 로 붙인다 */
export async function loadBoard(): Promise<BoardLoad> {
  const db = getSupabaseAdmin();
  if (!db) return { kind: "setup", why: KEY_MISSING_MESSAGE };

  const { data: top, error: topErr } = await db.from(LISTING_TABLE).select("snap_date").order("snap_date", { ascending: false }).limit(1);
  if (topErr) {
    const why = setupWhy(topErr);
    if (why) return { kind: "setup", why };
    throw topErr;
  }
  const latest = (top as { snap_date: string }[] | null)?.[0]?.snap_date ?? null;
  const from = latest ? addDays(latest, -SNAPSHOT_LOOKBACK_DAYS) : kstDate();
  const changeFrom = addDays(kstDate(), -CHANGE_LOOKBACK_DAYS);

  let loaded;
  try {
    loaded = await Promise.all([
      latest
        ? fetchAll<Record<string, unknown>>(db.from(LISTING_TABLE).select(LISTING_COLUMNS).gte("snap_date", from)
          .order("snap_date").order("channel").order("store").order("product_id"), "option_id")
        : Promise.resolve([]),
      fetchAll<MapRow>(db.from(MAP_TABLE).select("channel,store,product_id,option_id,product_key,sku_no,bundle_qty,confirmed,note,updated_at,updated_by")
        .order("channel").order("store").order("product_id"), "option_id"),
      fetchAll<ChangeRow>(db.from(CHANGE_TABLE).select("id,detected_at,snap_date,channel,store,product_id,option_id,field,before,after,source,note")
        .gte("snap_date", changeFrom).order("snap_date", { ascending: false }), "id"),
      readSource("위킵 매칭표", () => readAnon<CatalogSourceRow>("wekeep_sku_map", "sku_no,product_name,product_code,barcode,component,brand,supplier,exclude", "sku_no", null)),
      readSource("원가", () => readAnon<CostRow>("inventory_costs", "cost_key,sku_no,cost", "cost_key", null)),
      readSource("판매 구성표", () => loadComponentRows()),
      readSource("쿠팡 로켓그로스 매칭표", () => readAnon<RgMapLike>("coupang_rg_sku_map", "vendor_item_id,sku_no,qty", "vendor_item_id", "sku_no")),
      readWekeep(db),
    ]);
  } catch (e) {
    const why = setupWhy(asDbError(e));
    if (why) return { kind: "setup", why };
    throw e;
  }
  const [listings, maps, changes, wkSrc, costSrc, compSrc, rgSrc, wekeep] = loaded;
  const today = kstDate();
  // 스냅샷 날짜 알림은 경고 상자가 아니라 화면의 위킵 안내 줄 자리에 한 줄(wekeep.state). 표가 없을 때만 경고
  const fresh = wekeepFreshness(wekeep.snapDate, today, wekeep.rows.length);
  const warnings = [wkSrc, costSrc, compSrc, rgSrc].map((x) => x.warning).concat([wekeep.warning]).filter((w): w is string => !!w);
  const wk = wkSrc.rows;
  const costs = costSrc.rows;
  const components = compSrc.rows;
  const rg = rgSrc.rows;

  const allRows = (listings as Record<string, unknown>[]).map(normalizeListing);
  const { rows } = latestPerColumn(allRows);
  const { dates } = latestPerColumn(inScopeRows(allRows));
  const dropped = droppedSincePrevious(inScopeRows(allRows));
  const catalog = buildCatalog(wk as CatalogSourceRow[]);
  const ctx = { catalog, components, rgMap: rg as RgMapLike[] };
  const wctx = { index: buildWekeepIndex(wekeep.rows), catalog, components, rgMap: rg as RgMapLike[], optionCount: productOptionCounts(rows),
    siblings: rows, autoOff: fresh.autoOff };
  let autoCount = 0;
  const board = buildBoard({
    rows,
    maps: (maps as MapRow[]).map((m) => ({ ...m, option_id: m.option_id ?? "", bundle_qty: num(m.bundle_qty) })),
    products: productInfos(catalog, costs as CostRow[]),
    changes: (changes as ChangeRow[]).map((c) => ({ ...c, before: num(c.before), after: num(c.after) })),
    // 위킵에 맞는 매칭이 있으면 그 제안(옵션별로 갈림·수량 모름·제품 목록에 없는 SKU), 없으면 이름 규칙 제안.
    // 끊은 줄은 위킵 자동 연결 값을 제안으로만 보인다(되살리지 않음)
    suggest: (r) => {
      const w = matchWekeep(r, wctx);
      if (w?.kind === "suggest") return w.suggestion;
      if (w?.kind === "auto") return { product_key: w.link.product_key, sku_no: w.link.sku_no, bundle_qty: w.link.bundle_qty, confidence: "medium", basis: ["사람이 「연결 풀기」 한 상품이라 자동 연결하지 않음", ...w.link.basis] };
      return suggestListing(r, ctx, rows);
    },
    auto: (r) => {
      const w = matchWekeep(r, wctx);
      if (w?.kind !== "auto") return null;
      autoCount += 1;
      return w.link;
    },
    unlinked: wekeep.unlinked,
    productTab: (key) => productTab(key, catalog, components),
    listingTab: (r) => tabFromText(r.brand, r.product_name),
  });
  return {
    kind: "ok", board, dates, latest, today, warnings, dropped,
    wekeep: { snap_date: wekeep.snapDate, rows: wekeep.rows.length, auto: autoCount, state: wekeep.warning ? "none" : fresh.state },
    catalog: catalog.map((c) => ({ key: c.key, sku_no: c.sku_no, brand: c.brand, supplier: c.supplier })),
  };
}

// ── 연결 쓰기 ──

/** 화면 「확인」·「수정」·「연결 풀기」. 그 상품이 스냅샷에 실제로 있어야 하고, sku_no 는 위킵 매칭표에 있어야 한다 */
export async function writeMap(items: readonly MapItem[], who: string): Promise<Outcome> {
  const db = getSupabaseAdmin();
  if (!db) return { status: 503, body: { ok: false, setupNeeded: true, error: KEY_MISSING_MESSAGE } };

  // 1. 최근 스냅샷에 있는 상품인지. 한 번에 1,000행 상한이 있어 fetchAll(기본키 순서)로 다 읽는다
  const ids = [...new Set(items.map((i) => i.product_id))];
  const known = new Set<string>();
  const since = addDays(kstDate(), -MAP_CHECK_DAYS);
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const rows = await fetchAll<{ channel: string; store: string; product_id: string; option_id: string }>(
        db.from(LISTING_TABLE).select("snap_date,channel,store,product_id,option_id").in("product_id", ids.slice(i, i + 100)).gte("snap_date", since)
          .order("snap_date").order("channel").order("store").order("product_id"),
        "option_id",
      );
      for (const r of rows) known.add(listingKey({ ...r, option_id: r.option_id ?? "" }));
    }
  } catch (e) {
    return failOutcome("상품 확인", asDbError(e));
  }
  const missing = items.filter((i) => !known.has(listingKey(i)));
  if (missing.length) return { status: 400, body: { ok: false, error: `가격 스냅샷에 없는 상품 ${missing.length}개`, details: missing.slice(0, 10).map(listingKey) } };

  // 2. 위킵 SKU 확인. SKU 가 있으면 제품 이름은 위킵 쪽 이름으로 맞춘다(같은 제품이 두 이름으로 갈라지지 않게)
  let catalog: CatalogItem[] = [];
  try {
    catalog = buildCatalog(await readAnon<CatalogSourceRow>("wekeep_sku_map", "sku_no,product_name,product_code,barcode,component,brand,supplier,exclude", "sku_no", null));
  } catch (e) {
    return failOutcome("위킵 매칭표 읽기", asDbError(e));
  }
  const bySku = new Map(catalog.map((c) => [c.sku_no, c]));
  const badSku = items.filter((i) => !i.remove && i.sku_no && !bySku.has(i.sku_no));
  if (badSku.length) return { status: 400, body: { ok: false, error: `위킵 매칭표에 없는 SKU ${badSku.length}개`, details: badSku.slice(0, 10).map((i) => i.sku_no) } };

  const now = new Date().toISOString();
  const upserts = items.filter((i) => !i.remove).map((i) => ({
    channel: i.channel, store: i.store, product_id: i.product_id, option_id: i.option_id,
    product_key: i.sku_no ? bySku.get(i.sku_no)!.key : i.product_key, sku_no: i.sku_no, bundle_qty: i.bundle_qty,
    confirmed: true, note: i.note, updated_at: now, updated_by: who,
  }));
  for (let i = 0; i < upserts.length; i += CHUNK) {
    const { error } = await db.from(MAP_TABLE).upsert(upserts.slice(i, i + CHUNK), { onConflict: "channel,store,product_id,option_id" });
    if (error) return failOutcome("연결 저장", error);
  }
  // 확인한 줄은 예전 「끊기」 기록을 지운다(사람이 다시 연결했으니). 표가 없으면(SQL 실행 전) 넘어간다
  const keyCols = (i: MapItem) => ({ channel: i.channel, store: i.store, product_id: i.product_id, option_id: i.option_id });
  // 끊기 기록은 한 번만 읽고 있는 줄만 지운다(「확신 높음 모두」 300개에 300번 부르지 않게)
  const confirmed = items.filter((i) => !i.remove);
  if (confirmed.length) {
    const { data: gone, error: goneErr } = await db.from(UNLINK_TABLE).select("channel,store,product_id,option_id");
    if (goneErr && !isMissingTable(goneErr as { code?: string })) return failOutcome("끊기 기록 읽기", goneErr);
    const have = new Set(((gone ?? []) as { channel: string; store: string; product_id: string; option_id: string }[]).map((g) => listingKey({ ...g, option_id: g.option_id ?? "" })));
    for (const r of confirmed.filter((i) => have.has(listingKey(i)))) {
      const { error } = await db.from(UNLINK_TABLE).delete().eq("channel", r.channel).eq("store", r.store).eq("product_id", r.product_id).eq("option_id", r.option_id);
      if (error) return failOutcome("끊기 기록 지우기", error);
    }
  }
  let removed = 0;
  for (const r of items.filter((i) => i.remove)) {
    const { error, count } = await db.from(MAP_TABLE).delete({ count: "exact" })
      .eq("channel", r.channel).eq("store", r.store).eq("product_id", r.product_id).eq("option_id", r.option_id);
    if (error) return failOutcome("연결 풀기", error);
    // 연결 풀기 기록: 위킵 자동 연결이 다음 읽기에서 이 줄을 되살리지 않게(자동 연결 줄은 listing_map 에 없어 지울 행이 0개일 수 있다)
    const { error: tombErr } = await db.from(UNLINK_TABLE).upsert({ ...keyCols(r), unlinked_at: now, unlinked_by: who }, { onConflict: "channel,store,product_id,option_id" });
    if (tombErr && !isMissingTable(tombErr as { code?: string })) return failOutcome("끊기 기록", tombErr);
    if ((count ?? 0) > 0 || !tombErr) removed += 1;
  }
  return { status: 200, body: { ok: true, saved: upserts.length, removed } };
}
