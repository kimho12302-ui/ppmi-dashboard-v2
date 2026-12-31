import { supabase } from "@/lib/supabase";
import { kstDate } from "@/lib/date";
import { staleRunCutoffOf } from "@/lib/collector-grace";
import { fetchAll } from "@/lib/db";
import { healthWhilePaused, isPaused, type PausedSource } from "@/lib/source-pause";

const DAY_MS = 86400000;

// 수집 소스별 신선도 판정. /api/data-status(화면 상태 레일)와 /api/watchdog(텔레그램 알림)이
// 같은 기준을 쓰도록 여기 한 곳에만 정의한다.
//
// ★ 2026-08-18 재설계: 소스를 3분류(mode)로 가른다.
//   auto     자동 수집 — 늦으면 고장. 사람이 할 일이 없다. 눈에 띄어야 한다.
//   manual   수기 입력 — 비면 사람이 넣어야 한다. 할 일이지 고장이 아니다.
//   inactive 미운영    — 애초에 안 돌리는 채널. 경고가 아니다. 조용해야 한다.
//
//   이전에는 14개가 전부 한 덩어리라 "구글 애즈 D+96"(회사가 집행을 안 함)이
//   실제 고장인 meta 토큰 만료와 같은 무게로 표시됐다. 진짜 고장이 노이즈에 묻혔다.

export type SourceMode = "auto" | "manual" | "inactive";
/** 왜 고장인지. 조치가 각각 다르므로 화면에 그대로 노출한다. */
export type BreakReason = "auth_failed" | "collector_stopped" | "data_frozen" | "unknown";

export interface SourceStatus {
  id: string;
  label: string;
  /** 3분류. 화면 그룹핑·경고 강도의 기준. */
  mode: SourceMode;
  /** 하위호환(watchdog 등): inactive 는 auto 로 접힌다. */
  type: "auto" | "manual";
  latestDate: string | null;
  ok: boolean;
  /**
   * ok           정상
   * broken       자동 수집인데 늦음 = 고장 (reason 으로 원인 구분)
   * input_needed 수기 입력인데 비었음 = 사람이 할 일
   * inactive     미운영 (경고 아님)
   */
  status: "ok" | "broken" | "input_needed" | "inactive";
  reason: BreakReason | null;
  /** 화면에 그대로 쓰는 조치 문구. */
  action: string | null;
  lastSync: string | null;
  /** 수집기가 마지막으로 "돌았다"고 보고한 시각(날짜). last_success 와 다르게 실패 실행도 포함. */
  lastRun: string | null;
  /** 수집기가 스스로 보고한 최신 데이터 날짜. 이게 lastRun 보다 한참 뒤처지면 죽은 수집기다. */
  heartbeatDataDate: string | null;
  /** 최신 데이터가 기준일(어제)보다 며칠 뒤처졌는지. 데이터가 아예 없으면 null. */
  staleDays: number | null;
  /**
   * 이 소스가 기여하는 숫자를 지금 믿을 수 있는가.
   * false 면 화면은 그 숫자를 0 으로 찍으면 안 되고 '측정 불가'로 표기해야 한다.
   * (meta 토큰 만료 때 광고비 0원이 "집행 안 함"으로 읽힌 사고)
   */
  measurable: boolean;
  /** 미운영 사유. mode=inactive 일 때만. */
  inactiveNote: string | null;
  /** 이 소스가 채우는 대시보드 지표. 신뢰도 배지를 붙일 때 쓴다. */
  metrics: MetricKey[];
}

/** 소스 고장이 어떤 화면 숫자를 오염시키는지. */
export type MetricKey = "adSpend" | "roas" | "revenue" | "funnel";

/**
 * 미운영 소스. 고장이 아니라 "애초에 안 돌린다".
 * 여기서 빼면 다시 빨간 경고로 돌아온다. 재개하면 이 목록에서 지운다.
 */
/**
 * 운영을 안 하는 소스. '미입력(할 일)'이 아니라 '미운영'으로 표시한다.
 * ★ 여기 없으면 집행을 안 해도 매일 "입력 안 했다"고 뜬다. 집행을 멈췄으면 여기 적는다.
 *   재개할 때는 해당 줄을 지우면 된다.
 */
const INACTIVE_SOURCES: Record<string, PausedSource> = {
  google_ads: {
    since: "2026-05-14",
    note: "구글 애즈 미집행 (2026-05-14 마지막 집행). GA4 광고비 익스포트(ga4_campaigns)도 같이 멈춤. 재개 시 이 목록에서 해제",
  },
  meta_ads: {
    since: "2026-12-29",
    note: "메타 광고 중단 (2026-12-28 마지막 집행, 김호 확인 2026-12-30). 다시 집행하면 저절로 풀리지만 미입력 날짜 목록은 이 줄을 지워야 다시 센다",
    resumeOnData: true,
  },
  gfa_ironpet: {
    since: "2026-09-15",
    note: "아이언펫 GFA 집행 이력 없음. 통계시트 [I]Paid 의 GFA COST 열이 전 기간 0원(집행일 0일)이고, 네이버 광고계정 1406004 의 GFA 캠페인 8개도 전부 OFF·비용 0 (2026-09-15 양쪽 확인). 브랜드 자리는 만들어 두되 집행 전까지는 미운영. 시작하면 이 줄을 지운다",
  },
  gfa_nutty: {
    since: "2026-10-06",
    note: "너티 GFA 광고 중단 (2026-10-05 마지막 집행 6,209원, 김호 확인 2026-10-07·10-13). 수집기 gap-check KNOWN_SINCE 에도 같은 날짜로 적혀 있다. 재개 시 이 목록에서 해제",
  },
  gfa_balancelab: {
    since: "2026-07-09",
    note: "밸런스랩 GFA 집행 중단 (2026-07-08 마지막 집행, 김호 확인 2026-09-15). 광고계정 2009261 은 2026-04-17 이후 집행 없음. 재개 시 이 목록에서 해제",
  },
};

/**
 * 소스 하나의 "최신 입력일"을 무엇으로 재는지. 예전엔 소스마다 질의 함수(fetcher)를 따로 불러
 * 소스 15개 = 질의 15개가 한꺼번에 나갔다(+하트비트 1개). 2026-11-09 속도 수정으로 판정 규칙을 값으로 적고,
 * 표마다 최근 LATEST_WINDOW_DAYS 일을 한 번에 읽어 JS 에서 같은 규칙으로 최신일을 고른다.
 * 그 창 안에 행이 없는 소스(오래 멈춘 채널)만 예전처럼 단건 질의로 찾는다. 결과는 예전과 같다:
 *   창 안에 맞는 행이 있으면 그중 가장 늦은 날이 곧 전체에서 가장 늦은 날이다(창은 오늘 이후로 열려 있다).
 *
 * - ad      : daily_ad_spend. positiveSpend=true 면 spend>0 행만 (0원 행을 '입력됨'으로 세지 않는다)
 * - funnel  : daily_funnel. nonZero 열 중 하나라도 0보다 커야 '데이터 있음' (아래 설명)
 * - sales   : daily_sales 의 최신 date
 */
type Probe =
  | { kind: "ad"; channel: string; brand?: string; positiveSpend: boolean }
  | { kind: "funnel"; channel: string; brand?: string; nonZero?: string[] }
  | { kind: "sales" };

/** 한 번에 읽는 최근 일수. 멈춘 지 이보다 오래된 소스만 따로 묻는다. */
const LATEST_WINDOW_DAYS = 60;

/**
 * 광고비 소스의 최신 입력일 규칙(positiveSpend).
 *
 * 기본은 0원 행을 '입력됨'으로 세지 않는다 (쿠팡 광고 업로드처럼 빈 날짜가 0으로 깔릴 수 있어서).
 * GFA 는 예외(positiveSpend=false). GFA 는 DB에 쓰는 경로 네 곳이 **전부** 0원을 건너뛴다
 *   (import_sheet_gfa_to_db `cost<=0: continue`, reverse_sync_paid 동일, sync_ho_dashboard `gfa_cost>0`,
 *   push_bl_gfa 는 아웃바운드). 그래서 GFA 의 0원 행은 사람이 폼으로 직접 넣은 것뿐이고,
 *   그건 '집행이 없었음을 확인했다'는 기록이다. 그걸 안 세면 집행을 멈춘 기간 내내
 *   "입력 안 했다"가 뜨고, 0을 아무리 넣어도 사라지지 않는다(2026-09-15 확인).
 *
 * 퍼널 소스의 nonZero: 이 컬럼들 중 하나라도 0보다 커야 '데이터 있음'으로 본다.
 * 값이 전부 0인 행을 '있음'으로 세면 안 된다. 실제로 쿠팡 퍼널 업로드가 빈 날짜까지
 * 0으로 채워 넣는 바람에, 07-17 이후 값이 전무한데도 배너가 07-28 정상으로 표시됐다
 * (2026-07-29 확인). 수기 소스는 '행의 존재'가 아니라 '값의 존재'로 판정해야 한다.
 */
const adProbe = (channel: string, brand?: string, positiveSpend = false): Probe => ({ kind: "ad", channel, brand, positiveSpend });
const funnelProbe = (channel: string, brand?: string, nonZero?: string[]): Probe => ({ kind: "funnel", channel, brand, nonZero });

type Row = Record<string, unknown> & { date: string; channel: string; brand: string | null };

/** 이 행이 probe 의 조건에 맞는가. 아래 단건 질의(latestByQuery)의 필터와 같은 뜻이어야 한다. */
function rowMatches(probe: Probe, r: Row): boolean {
  if (probe.kind === "sales") return false;
  if (r.channel !== probe.channel) return false;
  if (probe.brand && r.brand !== probe.brand) return false;
  if (probe.kind === "ad") return !probe.positiveSpend || Number(r.spend ?? 0) > 0;
  if (probe.nonZero?.length) return probe.nonZero.some((c) => r[c] != null && Number(r[c]) > 0);
  return true;
}

/** 단건 질의(예전 방식). 창 안에 행이 없는 소스와 창 읽기가 실패했을 때 쓴다. 오류는 null(예전과 같음). */
async function latestByQuery(probe: Probe): Promise<string | null> {
  if (probe.kind === "sales") {
    const { data } = await supabase.from("daily_sales").select("date").order("date", { ascending: false }).limit(1);
    return data?.[0]?.date || null;
  }
  const table = probe.kind === "ad" ? "daily_ad_spend" : "daily_funnel";
  let q = supabase.from(table).select("date").eq("channel", probe.channel);
  if (probe.kind === "ad" && probe.positiveSpend) q = q.gt("spend", 0);
  if (probe.brand) q = q.eq("brand", probe.brand);
  if (probe.kind === "funnel" && probe.nonZero?.length) q = q.or(probe.nonZero.map((c) => `${c}.gt.0`).join(","));
  const { data } = await q.order("date", { ascending: false }).limit(1);
  return data?.[0]?.date || null;
}

/** 표 하나의 최근 창을 한 번에 읽는다. 실패하면 null(그 표의 소스는 전부 단건 질의로). */
async function readWindow(table: "daily_ad_spend" | "daily_funnel", probes: Probe[], since: string): Promise<Row[] | null> {
  const channels = Array.from(new Set(probes.flatMap((p) => (p.kind === "sales" ? [] : [p.channel]))));
  if (!channels.length) return [];
  const extra = table === "daily_ad_spend"
    ? ["spend"]
    : Array.from(new Set(probes.flatMap((p) => (p.kind === "funnel" ? p.nonZero || [] : []))));
  const cols = ["date", "channel", "brand", ...extra].join(",");
  try {
    return await fetchAll<Row>(supabase.from(table).select(cols).in("channel", channels).gte("date", since));
  } catch {
    return null;
  }
}

/** 모든 소스의 최신 입력일. 키 = 소스 id. */
async function latestDates(defs: SourceDef[]): Promise<Map<string, string | null>> {
  const since = kstDate(-LATEST_WINDOW_DAYS);
  const ads = defs.filter((d) => d.probe.kind === "ad").map((d) => d.probe);
  const funnels = defs.filter((d) => d.probe.kind === "funnel").map((d) => d.probe);
  const [adRows, funnelRows] = await Promise.all([
    readWindow("daily_ad_spend", ads, since),
    readWindow("daily_funnel", funnels, since),
  ]);
  const out = new Map<string, string | null>();
  await Promise.all(defs.map(async (def) => {
    const rows = def.probe.kind === "ad" ? adRows : def.probe.kind === "funnel" ? funnelRows : null;
    let best: string | null = null;
    if (rows) for (const r of rows) if (rowMatches(def.probe, r) && (!best || r.date > best)) best = r.date;
    if (!best) {
      try {
        best = await latestByQuery(def.probe);
      } catch {
        best = null;
      }
    }
    out.set(def.id, best);
  }));
  return out;
}

interface SourceDef {
  id: string;
  label: string;
  type: "auto" | "manual";
  /** 최신 입력일을 재는 규칙(위 Probe). */
  probe: Probe;
  metrics: MetricKey[];
  /** 수기 입력 폼으로 보내는 링크. mode=manual 인데 없으면 화면에 '입력 위치 미정'으로 뜬다. */
  entry?: string;
  /** 수기 입력 안내 문구. */
  entryLabel?: string;
  /**
   * 허용 지연(일). 기본 1 = "어제 데이터가 있어야 정상".
   *
   * ★ 원천마다 당연한 지연이 다르다. 전부 '어제까지'로 재면 정상인 소스가 매일 아침
   *   빨간불이 된다. GA4(카페24 세션)가 그랬다 — 데이터는 매일 들어오는데 D-1 지연이라
   *   수집 전 시간대에는 늘 '수집 끊김'으로 떴다(2026-09-15, 09-23 두 번 확인).
   *   상시 오탐은 진짜 고장을 묻는다. 소스별로 실제 지연에 맞춘다.
   */
  lagDays?: number;
  /**
   * 로컬 aside 수집기(크론 dashboard-daily-collect, 매일 07:36)가 채우는 소스. 2026-09-18 수기 입력 종료.
   * 이 소스는 sync_heartbeat 를 쓰지 않으므로 늦을 때 원인 추정 대신 이 문구를 보인다.
   */
  collector?: string;
}

const ASIDE_ACTION = "aside 자동 수집(매일 07:36)이 늦음. 설정 > 일일 입력의 '자동 수집 상태'에서 원인 확인. 급하면 손 입력 가능";

const SOURCE_DEFS: SourceDef[] = [
  // Auto - API
  { id: "meta_ads", label: "Meta 광고비", type: "auto", metrics: ["adSpend", "roas"], probe: adProbe("meta") },
  { id: "google_ads", label: "Google Ads", type: "auto", metrics: ["adSpend", "roas"], probe: adProbe("google_pmax") },
  // GA4 는 D-1 집계라 당일 수집 전에는 어제 데이터가 없는 게 정상이다. 2일까지 허용한다.
  { id: "ga4", label: "GA4 (카페24 세션)", type: "auto", metrics: ["funnel"], lagDays: 2, probe: funnelProbe("cafe24", undefined, ["sessions"]) },
  { id: "naver_sa", label: "네이버 검색광고", type: "auto", metrics: ["adSpend", "roas"], probe: adProbe("naver_search") },
  { id: "naver_shopping", label: "네이버 쇼핑광고", type: "auto", metrics: ["adSpend", "roas"], probe: adProbe("naver_shopping") },
  // 아래 여섯(쿠팡 광고비·GFA 사입/너티·스마트스토어 둘·카페24 퍼널)은 2026-09-18 부터 aside 자동 수집이다(collector).
  // 남은 manual 은 판매실적 엑셀 업로드와 미운영 소스뿐이다.
  { id: "coupang_ads", label: "쿠팡 광고비", type: "auto", collector: "coupang-ads", metrics: ["adSpend"], entry: "/settings?tab=upload", entryLabel: "엑셀 업로드", probe: adProbe("coupang_ads", undefined, true) },
  // GFA 는 브랜드별 입력 주기가 달라 통합 최신일이 결측을 가림 (2026-07 사용성 리뷰) → 브랜드별 분리
  { id: "gfa_saip", label: "GFA (사입)", type: "auto", collector: "gfa-spend", metrics: ["adSpend"], entry: "/settings?tab=daily#gfa", entryLabel: "GFA 광고비 입력", probe: adProbe("gfa", "saip", false) },
  { id: "gfa_nutty", label: "GFA (너티)", type: "auto", collector: "gfa-spend", metrics: ["adSpend"], entry: "/settings?tab=daily#gfa", entryLabel: "GFA 광고비 입력", probe: adProbe("gfa", "nutty", false) },
  { id: "gfa_ironpet", label: "GFA (아이언펫)", type: "manual", metrics: ["adSpend"], entry: "/settings?tab=daily#gfa", entryLabel: "GFA 광고비 입력", probe: adProbe("gfa", "ironpet", false) },
  { id: "gfa_balancelab", label: "GFA (밸런스랩)", type: "manual", metrics: ["adSpend"], entry: "/settings?tab=daily#gfa", entryLabel: "GFA 광고비 입력", probe: adProbe("gfa", "balancelab", false) },
  { id: "sales", label: "판매실적", type: "manual", metrics: ["revenue"], entry: "/settings?tab=upload", entryLabel: "판매 엑셀 업로드", probe: { kind: "sales" } },
  // 쿠팡 퍼널은 2026-07-17~09-19 비었다가 다시 들어온다. 볼트 coupang-funnel.mjs 가 매일 채운다(2026-12-31 미운영에서 뺌).
  { id: "coupang_funnel", label: "쿠팡 퍼널", type: "auto", collector: "coupang-funnel", metrics: ["funnel"], entry: "/settings?tab=upload", entryLabel: "엑셀 업로드", probe: funnelProbe("coupang", "all", ["sessions", "impressions", "cart_adds", "purchases"]) },
  { id: "smartstore_ironpet", label: "스마트스토어 (아이언펫)", type: "auto", collector: "smartstore-inflow", metrics: ["funnel"], entry: "/settings?tab=daily#smartstore", entryLabel: "스마트스토어 퍼널 입력", probe: funnelProbe("smartstore", "all", ["sessions", "subscribers", "repurchases"]) },
  { id: "smartstore_balancelab", label: "스마트스토어 (밸런스랩)", type: "auto", collector: "smartstore-inflow", metrics: ["funnel"], entry: "/settings?tab=daily#smartstore", entryLabel: "스마트스토어 퍼널 입력", probe: funnelProbe("smartstore", "balancelab", ["sessions", "subscribers", "repurchases"]) },
  // brand='all' 행이 있으면 값이 0이어도 수집된 것이다(2026-12-31). 장바구니 0건인 날이 흔해 값>0 으로 재면 「고장」이 떴다.
  //   GA4 세션은 brand='nutty' 행에 따로 들어가 섞이지 않는다. /api/missing-dates 의 카페24 판정과 같은 기준이다.
  //   장바구니 화면이 통째로 비면 수집기가 그날 보내지 않아 0건 행이 늦게 생긴다(실측 최대 4일: 12-24 행이 12-28 에 생김) → 5일까지 허용.
  { id: "cafe24_funnel", label: "카페24 퍼널", type: "auto", collector: "cafe24-cart", metrics: ["funnel"], lagDays: 5, entry: "/settings?tab=daily#cafe24", entryLabel: "카페24 퍼널 입력", probe: funnelProbe("cafe24", "all") },
];

// 하트비트 소스명 매핑 (고장 원인 구분용)
const HB_KEY: Record<string, string> = {
  meta_ads: "meta",
  google_ads: "google_ads",
  naver_sa: "naver_sa",
  naver_shopping: "naver_sa",
  // ★ ga4 소스(카페24 세션)는 하트비트를 매핑하지 않는다.
  //   예전엔 ga4_campaigns 를 봤는데 그건 GA4 **광고비 익스포트**(ga4_Performance Max 등)라
  //   전혀 다른 수집기다. 구글 광고를 끈 2026-05-14 이후 그 익스포트가 멈추자,
  //   멀쩡히 매일 세션이 들어오는 카페24 퍼널 소스가 "고장(데이터 정지)"으로 표시됐다.
  //   세션 수집 자체는 sync_ga4_funnel.py 가 하고, 신선도는 latestDate 로 이미 판정된다.
};

/** 수집기가 스스로 보고한 최신 데이터가 이 일수 이상 뒤처지면 '죽은 수집기'로 본다. */
const FROZEN_THRESHOLD_DAYS = 7;
/** watchdog 이 자기 알림 기록용으로 쓰는 의사 소스. 수집기가 아니다. */
const PSEUDO_HB_SOURCES = new Set(["watchdog_manual_alert"]);

interface HeartbeatRow {
  source: string;
  last_run: string | null;
  last_success: string | null;
  latest_data_date: string | null;
  rows_written: number | null;
  ok: boolean | null;
  note: string | null;
}

/** 수집기 자체 건강 상태. SOURCE_DEFS 에 없는 수집기(cafe24_sales 등)도 여기서 드러난다. */
export interface CollectorHealth {
  source: string;
  lastRun: string | null;
  lastSuccess: string | null;
  latestDataDate: string | null;
  rowsWritten: number | null;
  ok: boolean;
  /** running=정상, frozen=돌지만 데이터가 안 늘어남, failing=ok:false, stopped=실행 자체가 멈춤 */
  health: "running" | "frozen" | "failing" | "stopped";
  /** latest_data_date 가 어제보다 며칠 뒤처졌는지 */
  dataLagDays: number | null;
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(a) - Date.parse(b)) / DAY_MS);
}

function classifyCollector(hb: HeartbeatRow, yesterday: string, staleRunCutoff: string): CollectorHealth {
  const lastRun = hb.last_run ? String(hb.last_run).slice(0, 10) : null;
  const lastSuccess = hb.last_success ? String(hb.last_success).slice(0, 10) : null;
  const latestDataDate = hb.latest_data_date ? String(hb.latest_data_date).slice(0, 10) : null;
  const dataLagDays = latestDataDate ? Math.max(0, dayDiff(yesterday, latestDataDate)) : null;
  const ranRecently = !!lastRun && lastRun >= staleRunCutoff;

  let health: CollectorHealth["health"];
  if (hb.ok === false) health = "failing";
  else if (!ranRecently) health = "stopped";
  // ★ ok:true 인데 데이터가 안 늘어나는 경우. cafe24_sales 가 매일 성공 보고하면서
  //   최신 데이터는 2026-03-10 에 멈춰 있었다(2026-08-18 실측). 정상으로 보고하는 죽은 수집기.
  else if (dataLagDays !== null && dataLagDays > FROZEN_THRESHOLD_DAYS) health = "frozen";
  else health = "running";

  return {
    source: hb.source,
    lastRun,
    lastSuccess,
    latestDataDate,
    rowsWritten: hb.rows_written ?? null,
    ok: hb.ok !== false,
    health,
    dataLagDays,
  };
}

const REASON_ACTION: Record<BreakReason, string> = {
  auth_failed: "토큰·인증 만료. 재발급 후 백필 필요",
  collector_stopped: "수집 워크플로가 멈춤. daily-sync 재실행 필요",
  data_frozen: "수집은 도는데 새 데이터가 안 들어옴. 수집기 점검 필요",
  unknown: "원인 미확인. 수집 로그 확인 필요",
};

export async function getSourceStatuses(): Promise<{
  sources: SourceStatus[];
  collectors: CollectorHealth[];
  referenceDate: string;
}> {
  const yesterday = kstDate(-1);
  const today = kstDate();

  const latestPromise = latestDates(SOURCE_DEFS);
  const { data: hbData } = await supabase
    .from("sync_heartbeat")
    .select("source,last_run,last_success,latest_data_date,rows_written,ok,note");
  const hbRows = (hbData || []) as HeartbeatRow[];
  const hbMap = new Map(hbRows.map((h) => [h.source, h]));

  const allCollectors = hbRows
    .filter((h) => !PSEUDO_HB_SOURCES.has(h.source))
    .map((h) => classifyCollector(h, yesterday, staleRunCutoffOf(h.source, today)))
    .sort((a, b) => (a.health === "running" ? 1 : 0) - (b.health === "running" ? 1 : 0));

  // 소스 15개의 최신일을 표마다 한 번에 읽는다(위 latestDates). 하트비트와 동시에.
  const latestById = await latestPromise;

  const sources = await Promise.all(
    SOURCE_DEFS.map(async (def): Promise<SourceStatus> => {
      const latestDate = latestById.get(def.id) ?? null;
      // 소스별 허용 지연을 적용한다(기본 1일 = 어제까지).
      const lag = def.lagDays ?? 1;
      const freshCutoff = lag === 1 ? yesterday : kstDate(-lag);
      const ok = !!latestDate && latestDate >= freshCutoff;
      const hb = hbMap.get(HB_KEY[def.id] || "");
      const lastSync = hb?.last_success ? String(hb.last_success).slice(0, 10) : null;
      const lastRun = hb?.last_run ? String(hb.last_run).slice(0, 10) : null;
      const heartbeatDataDate = hb?.latest_data_date ? String(hb.latest_data_date).slice(0, 10) : null;
      const listed = INACTIVE_SOURCES[def.id];
      const inactive = isPaused(listed, latestDate) ? listed : undefined;

      const mode: SourceMode = inactive ? "inactive" : def.type;

      let status: SourceStatus["status"];
      let reason: BreakReason | null = null;

      if (mode === "inactive") {
        status = "inactive";
      } else if (ok) {
        status = "ok";
      } else if (mode === "manual") {
        status = "input_needed";
      } else {
        status = "broken";
        // ★ heartbeat 의 ok:false 를 읽는다. 이전 코드는 타임스탬프만 봐서
        //   토큰 인증 실패가 "수집은 됐고 집행이 0"(no_activity)으로 표시됐다.
        //   측정 불가를 0 으로 표기한 셈이고, 사장님이 "메타를 안 돌렸나"로 읽었다.
        if (hb?.ok === false) reason = "auth_failed";
        else if (!lastRun || lastRun < staleRunCutoffOf(hb?.source ?? "", today)) reason = "collector_stopped";
        else if (heartbeatDataDate && dayDiff(yesterday, heartbeatDataDate) > FROZEN_THRESHOLD_DAYS) reason = "data_frozen";
        else reason = "unknown";
      }

      const staleDays = latestDate ? Math.max(0, dayDiff(yesterday, latestDate)) : null;

      return {
        id: def.id,
        label: def.label,
        mode,
        type: def.type,
        latestDate,
        ok,
        status,
        reason,
        action:
          status === "broken"
            ? def.collector ? ASIDE_ACTION : REASON_ACTION[reason || "unknown"]
            : status === "input_needed"
            ? def.entryLabel || "설정 > 일일 입력에서 입력"
            : null,
        lastSync,
        lastRun,
        heartbeatDataDate,
        staleDays,
        // 미운영은 '측정 불가'가 아니다. 실제로 0 이 맞다.
        measurable: status !== "broken",
        inactiveNote: inactive ? `${inactive.note}` : null,
        metrics: def.metrics,
      };
    })
  );

  const pausedCollectors = new Set(sources.filter((s) => s.mode === "inactive").map((s) => HB_KEY[s.id]));
  const collectors = allCollectors.map((c) => ({ ...c, health: healthWhilePaused(c.health, pausedCollectors.has(c.source)) }));

  return { sources, collectors, referenceDate: yesterday };
}

/** 수기 입력 소스의 폼 진입 경로. 화면에서 '그 자리에서 입력으로 보내기' 용. */
export function sourceEntryLink(id: string): string | null {
  return SOURCE_DEFS.find((d) => d.id === id)?.entry || null;
}

/** 미운영 소스 id 집합. 결측 목록에서 걸러낼 때 쓴다. */
export const INACTIVE_SOURCE_IDS = new Set(Object.keys(INACTIVE_SOURCES));
export { INACTIVE_SOURCES };
