"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { freshFetch } from "@/lib/fresh-fetch";
import { SalesEntryReport } from "@/components/settings/sales-entry-report";
import { MatchTablePanel, SaveOutcomeNote, UnmatchedFixList, useSalesMatch, type SaveOutcome } from "@/components/settings/sales-match-editor";
import { kstMonthDayTime } from "@/lib/date";
import { FinePrint } from "@/components/ui/fine-print";

// 「📤 엑셀 업로드」 탭의 「자동 판매입력」 칸 (2026-11-26).
// 회사 PC 스크립트(볼트 sales_entry_push.py)가 날마다 보낸 판매입력을 날짜별로 보여 주고, 그날 엑셀을 내려받는다.
// 보관·받기만 한다. 매출 원장 반영은 위 「판매 실적 (이카운트)」 칸에 이 엑셀을 올려야 된다.
// API: GET /api/sales-entry(목록), GET /api/sales-entry/xlsx?date=(엑셀)
// 2026-11-26 원본 보관: 회사 PC 가 원본 엑셀(고객정보 포함, 15탭)을 보내면 서버가 암호화해 둔다(/api/sales-entry/file).
//   그날 「원본」이면 「엑셀 받기」가 그 원본 그대로, 「요약본」이면 고객정보 없는 생성본(판매정리·요약·미매칭·누락 탭)
// 2026-11-26 매칭표 편집: 미매칭 상품마다 「코드 넣기」, 아래 「매칭표 보기」(sales-match-editor.tsx, /api/sales-match)
// 2026-11-26 원본 다시 만들기: 「코드 넣기」로 원본이 있는 날 줄을 고치면 그날 original_stale=true.
//   회사 PC 아침 회차(볼트 sales_entry_daily.py plan)가 그날을 다시 만들어 올리고, 원본 POST 가 성공하면 false 로 돌아간다.
//   그동안 「엑셀 받기」는 옛 원본 그대로 주고 그날 줄 아래에 「원본 다시 만드는 중」을 띄운다
// 2026-11-30 「표 보기」: 날짜 하나를 펼치면 상품별 매출·수량 그래프와 판매현황 집계 표(sales-entry-report.tsx, ?date= 로 받음)

interface Unmatched { 판매몰?: string; 매칭열쇠?: string; 줄수?: number }
interface Item {
  date: string;
  line_count: number;
  total: number;
  revenue: number | null;
  shipping: number;
  unmatched_count: number;
  gap_count: number;
  problem_count: number;
  unmatched: Unmatched[] | null;
  /** 스토어별 누락 검사. 카드는 「클레임」(반품·교환 진행 중이라 매출에서 뺀 주문)만 읽는다 */
  gaps?: Record<string, { 클레임?: unknown } | null> | null;
  generated_at: string | null;
  updated_at?: string;
  /** 원본 엑셀(암호화 보관) 경로. 없으면(또는 SQL 전) 생성본 */
  original_file_path?: string | null;
  /** 원본을 다시 만들어야 하는 날(코드 넣기로 줄이 바뀜). 칸 SQL 전이면 없음 */
  original_stale?: boolean;
}
type ListState =
  | { kind: "loading" }
  | { kind: "setup"; message: string }
  | { kind: "error"; message: string }
  | { kind: "ok"; days: number; items: Item[] };

const DAYS = 30;
const won = (n: number | null | undefined) => (typeof n === "number" ? Math.round(n).toLocaleString("ko-KR") : "-");
const fileName = (date: string) => `판매입력_${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}.xlsx`;
const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
const dayLabel = (d: string) => `${d.slice(5)} (${WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()]})`;

/**
 * 보낸 시각 → KST "11-26 16:19". 계산은 src/lib/date.ts kstMonthDayTime 한 곳(2026-12-01 중복 정리).
 * (sales-entry-core.ts kstStamp 는 초까지 찍는 엑셀용이고 그 모듈은 xlsx 를 끌고 와 화면에서 import 하지 않는다)
 */
const sentAt = (it: Item): string => kstMonthDayTime(it.generated_at);

const hasOriginal = (it: Item) => !!it.original_file_path;
const isStale = (it: Item) => hasOriginal(it) && it.original_stale === true;
const STALE_NOTE = "원본 다시 만드는 중: 다음 아침 회차에 고친 코드로 다시 올라옵니다";
const hasWarning = (it: Item) => it.unmatched_count > 0 || it.gap_count > 0 || it.problem_count > 0;
/** 반품·교환(클레임) 주문 줄. 누락(빠짐)이 아니라 경고색은 안 쓰고 따로 보인다(원본 엑셀에는 누락 탭이 없어 여기서만 보인다) */
function claimsOf(it: Item): string[] {
  const out: string[] = [];
  for (const g of Object.values(it.gaps ?? {})) {
    const arr = g?.클레임;
    if (Array.isArray(arr)) for (const c of arr) if (typeof c === "string") out.push(c);
  }
  return out;
}
function ClaimNote({ claims }: { claims: string[] }) {
  if (!claims.length) return null;
  return (
    <div className="text-muted-foreground text-[11px]" title={claims.join("\n")}>
      반품·교환 {claims.length}건 (매출 제외)
    </div>
  );
}

export function SalesEntryCard() {
  const [state, setState] = useState<ListState>({ kind: "loading" });
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const match = useSalesMatch();
  const [outcome, setOutcome] = useState<SaveOutcome | null>(null);
  // 펼친 날짜(한 번에 하나). reload 가 바뀌면 펼친 표도 캐시 없이 다시 받는다
  const [expanded, setExpanded] = useState<string | null>(null);
  const [reload, setReload] = useState({ n: 0, fresh: false });
  // 좁은 화면은 날짜 표가 가로로 밀린다. 펼친 그래프·표는 보이는 폭에 맞춰 왼쪽에 붙인다(sticky)
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollW, setScrollW] = useState<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !expanded) return;
    const ro = new ResizeObserver(() => setScrollW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
    // 목록을 다시 읽으면 스크롤 칸이 새로 생기므로 state.kind 도 본다
  }, [expanded, state.kind]);

  const load = useCallback((fresh = false) => {
    setState({ kind: "loading" });
    setReload((r) => ({ n: r.n + 1, fresh: r.fresh || fresh }));
    const url = `/api/sales-entry?days=${DAYS}`;
    (fresh ? freshFetch(url) : fetch(url))
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (d.setupNeeded) return setState({ kind: "setup", message: d.message || "표 없음, SQL 실행 필요" });
        if (!r.ok) return setState({ kind: "error", message: d.message || d.error || `HTTP ${r.status}` });
        setState({ kind: "ok", days: d.days ?? DAYS, items: d.items ?? [] });
      })
      .catch((e) => setState({ kind: "error", message: e instanceof Error ? e.message : String(e) }));
  }, []);

  useEffect(() => { load(); }, [load]);

  // <a download> 로 바로 받으면 오류(저장 덜 끝남 409 등)가 JSON 파일로 저장된다. 받아 보고 엑셀일 때만 저장한다.
  const download = async (date: string) => {
    if (downloading) return;
    setDownloading(date);
    setDownloadError(null);
    try {
      const r = await fetch(`/api/sales-entry/xlsx?date=${date}`, { cache: "no-store" });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        setDownloadError(`${date}: ${d.error || `HTTP ${r.status}`}`);
        return;
      }
      const blob = await r.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = fileName(date);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(href);
    } catch (e) {
      setDownloadError(`${date}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDownloading(null);
    }
  };

  const items = state.kind === "ok" ? state.items : [];
  const warnDays = items.filter(hasWarning).length;
  // 미매칭 상품은 표 밖(아래)에 둔다. 표는 좁은 화면에서 가로로 밀려 선택 상자가 잘린다(2026-11-26 390px 캡처)
  const unmatchedDays = items
    .map((it) => ({ date: it.date, entries: (it.unmatched ?? []).filter((u) => u && (u.매칭열쇠 ?? "") !== "") }))
    .filter((d) => d.entries.length > 0);
  const anyUnmatched = unmatchedDays.length > 0;
  const editable = match.state.kind === "ok" && match.state.seeded;

  // 코드를 저장하면 보관 줄이 고쳐지므로 목록·매칭표를 캐시 없이 다시 읽는다
  const afterSave = (o: SaveOutcome | null) => {
    if (o) setOutcome(o);
    load(true);
    match.reload();
  };

  return (
    <div data-tour="daily-upload-sales-entry" className="border rounded-lg p-4 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h4 className="font-medium">자동 판매입력</h4>
          <FinePrint id="settings-sales-entry" summary="보관만으로는 매출에 안 들어갑니다. 받은 파일을 위 「판매 실적」에 올리세요">
          <p>
            회사 PC 가 매일 만든 이카운트 판매입력을 날짜별로 보관합니다. 「엑셀 받기」는 「원본」인 날은 회사 PC 가 만든 파일 그대로, 「요약본」인 날은 판매정리·요약·미매칭·누락 탭만 든 파일을 받습니다.
            여기 보관만으로는 매출에 반영되지 않습니다. 반영하려면 받은 파일을 위 「판매 실적 (이카운트)」에 올립니다.
          </p>
          </FinePrint>
        </div>
        <button type="button" onClick={() => load(true)} disabled={state.kind === "loading"}
          className="text-xs text-primary hover:underline disabled:opacity-50 shrink-0">
          새로고침
        </button>
      </div>

      {state.kind === "loading" && <p className="text-xs text-muted-foreground">불러오는 중...</p>}

      {state.kind === "setup" && (
        <div className="text-xs rounded px-3 py-2 leading-relaxed" style={{ background: "var(--sig-warn-surface)", color: "var(--sig-warn)" }}>
          <p className="font-medium">표 없음, SQL 실행 필요</p>
          <p>보관 표가 아직 없습니다. Supabase SQL 편집기에서 <code>docs/sql/2026-11-26-sales-entry.sql</code> 를 실행하면 이 칸이 켜집니다.</p>
        </div>
      )}

      {state.kind === "error" && (
        <p className="text-xs rounded px-3 py-2" style={{ background: "var(--sig-danger-surface)", color: "var(--sig-danger)" }}>
          자동 판매입력 목록을 불러오지 못했습니다: {state.message}
        </p>
      )}

      {state.kind === "ok" && (
        <>
          <p className="stamp">
            최근 {state.days}일 중 {items.length}일 보관
            {warnDays > 0
              ? <span style={{ color: "var(--sig-warn)" }}> · 미매칭·누락 확인 필요 {warnDays}일</span>
              : items.length > 0 && <span style={{ color: "var(--sig-ok)" }}> · 경고 없음</span>}
          </p>
          {items.length === 0 ? (
            <p className="text-xs text-muted-foreground">최근 {state.days}일 동안 보관된 판매입력이 없습니다. 회사 PC 수집이 아직 보내지 않았거나 멈춘 상태입니다.</p>
          ) : (
            <div ref={scrollRef} className="overflow-x-auto">
              <table className="num text-xs border-collapse w-full min-w-[560px] whitespace-nowrap">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="text-left font-medium py-1 pr-2">날짜</th>
                    <th className="text-right font-medium py-1 px-2">줄</th>
                    <th className="text-right font-medium py-1 px-2">총매출</th>
                    <th className="text-right font-medium py-1 px-2">배송비</th>
                    <th className="text-left font-medium py-1 px-2">경고</th>
                    <th className="text-left font-medium py-1 px-2">보낸 시각</th>
                    <th className="py-1 pl-2" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => {
                    const warn = hasWarning(it);
                    const bg = warn ? { background: "var(--sig-warn-surface)" } : undefined;
                    return (
                      <Fragment key={it.date}>
                      <tr className="border-t border-border/40 align-top" style={bg}>
                        <td className="py-1.5 pr-2 whitespace-nowrap font-medium">
                          {dayLabel(it.date)}
                          <span
                            className={cn("ml-1.5 font-sans font-normal text-[10px] rounded px-1 py-px border border-current",
                              !hasOriginal(it) && "text-muted-foreground")}
                            style={hasOriginal(it) ? { color: "var(--sig-ok)" } : undefined}
                            title={hasOriginal(it) ? "회사 PC 가 만든 원본 파일(고객정보 포함, 암호화 보관)" : "원본 파일 없음. 고객정보 없는 생성본을 받습니다"}>
                            {hasOriginal(it) ? "원본" : "요약본"}
                          </span>
                        </td>
                        <td className="py-1.5 px-2 text-right">{it.line_count}</td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">{won(it.total)}</td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">{won(it.shipping)}</td>
                        <td className="py-1.5 px-2 font-sans">
                          {warn ? (
                            <div style={{ color: "var(--sig-warn)" }}>
                              <span className="font-medium">
                                {[
                                  it.unmatched_count > 0 && `미매칭 ${it.unmatched_count}줄`,
                                  it.gap_count > 0 && `누락 ${it.gap_count}건`,
                                  it.problem_count > 0 && `문제 ${it.problem_count}건`,
                                ].filter(Boolean).join(" · ")}
                              </span>
                              <ClaimNote claims={claimsOf(it)} />
                            </div>
                          ) : claimsOf(it).length ? (
                            <ClaimNote claims={claimsOf(it)} />
                          ) : (
                            <span className="text-muted-foreground">없음</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 whitespace-nowrap text-muted-foreground">{sentAt(it)}</td>
                        <td className="py-1.5 pl-2 text-right whitespace-nowrap">
                          <button type="button" onClick={() => setExpanded((e) => (e === it.date ? null : it.date))}
                            aria-expanded={expanded === it.date}
                            className="mr-1.5 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap font-sans border border-border hover:bg-muted">
                            {expanded === it.date ? "접기" : "표 보기"}
                          </button>
                          <button type="button" onClick={() => download(it.date)} disabled={downloading !== null}
                            className={cn("px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap font-sans",
                              "bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed")}>
                            {downloading === it.date ? "받는 중..." : "엑셀 받기"}
                          </button>
                        </td>
                      </tr>
                      {isStale(it) && (
                        <tr style={bg}>
                          <td colSpan={7} className="pb-1.5 pr-2 font-sans text-[11px] whitespace-normal" style={{ color: "var(--sig-warn)" }}>
                            {/* 좁은 화면은 표가 가로로 밀려 오른쪽 글이 잘린다: 왼쪽에 붙여 화면 폭 안에서 접는다 */}
                            <div className="sticky left-0 w-fit max-w-[calc(100vw-8rem)] sm:max-w-none sm:ml-auto sm:text-right">
                              {STALE_NOTE}. 지금 「엑셀 받기」는 고치기 전 원본입니다.
                            </div>
                          </td>
                        </tr>
                      )}
                      {expanded === it.date && (
                        <tr className="border-t border-border/40">
                          <td colSpan={7} className="py-3 font-sans whitespace-normal">
                            <div className="sticky left-0" style={scrollW ? { width: scrollW } : undefined}>
                              <SalesEntryReport key={`${it.date}-${reload.n}`} date={it.date} fresh={reload.fresh} />
                            </div>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {anyUnmatched && (
            <div className="rounded px-3 py-2 space-y-2" style={{ background: "var(--sig-warn-surface)" }}>
              <p className="text-xs font-medium" style={{ color: "var(--sig-warn)" }}>
                미매칭 상품 (품목코드 #N/A) · 「코드 넣기」로 코드를 넣으면 보관된 그 상품 줄도 바로 고쳐집니다
              </p>
              <p className="text-[11px] text-muted-foreground">
                「원본」인 날은 받는 파일이 회사 PC 가 만든 그대로라 코드를 넣어도 바로는 #N/A 가 남습니다. 대신 그날에 「원본 다시 만드는 중」이 켜지고, 다음 아침 회차가 고친 코드로 그날 원본을 다시 만들어 올립니다. 그 전에 받은 파일을 그대로 올리면 「미등록 품목코드」로 막힙니다.
              </p>
              {unmatchedDays.map((d) => (
                <div key={d.date} className="text-[11px] leading-snug">
                  <p className="font-medium text-muted-foreground mb-0.5">{dayLabel(d.date)}</p>
                  <UnmatchedFixList entries={d.entries} match={match.state} onSaved={afterSave} />
                </div>
              ))}
            </div>
          )}
          {outcome && <SaveOutcomeNote outcome={outcome} onClose={() => setOutcome(null)} />}
          {anyUnmatched && !editable && match.state.kind !== "loading" && (
            <p className="text-[11px] text-muted-foreground">
              「코드 넣기」는 매칭표 표를 만들고(SQL) 회사 PC 에서 매칭표를 한 번 옮긴 뒤 켜집니다. 아래 「매칭표 보기」에 지금 상태가 있습니다.
            </p>
          )}
          {downloadError && (
            <p className="text-xs rounded px-3 py-2" style={{ background: "var(--sig-danger-surface)", color: "var(--sig-danger)" }}>
              엑셀을 받지 못했습니다. {downloadError}
            </p>
          )}
          <FinePrint id="settings-sales-entry-terms" summary="미매칭 = 품목코드를 못 찾은 상품, 누락 = 판매정리에 빠진 주문">
          <p>
            미매칭 = 품목코드를 못 찾은 상품(엑셀에 #N/A). 「코드 넣기」로 「상품 목록」 코드를 고르면 매칭표에 저장되고 보관된 그 상품 줄도 바로 고쳐집니다. 목록에 없는 새 상품(새 공구 등)은 「코드 넣기」 안 「새 품목 등록」에 코드·제품을 넣으면 「상품 목록」 맨 아래에 한 줄 등록하고 같이 저장합니다(시트를 따로 열 필요 없음). 누락 = 스마트스토어 발주확인 목록에는 있는데 판매정리에 빠진 주문. 원본 = 회사 PC 가 만든 파일 그대로(받는 사람 이름·연락처·주소 포함). 서버에서 암호화해 보관하고 받을 때만 풉니다. 표로 저장하는 판매정리 데이터에는 받는 사람 정보와 적요 칸을 넣지 않습니다.
          </p>
          </FinePrint>
        </>
      )}

      <MatchTablePanel match={match.state} onChanged={afterSave} />
    </div>
  );
}
