"use client";

import { useState } from "react";
import { PageShell } from "@/components/page-shell";
import { Card, CardContent } from "@/components/ui/card";
import { KpiCard } from "@/components/ui/kpi-card";
import { useFetch } from "@/hooks/use-dashboard-data";
import { formatCurrency } from "@/lib/utils";
import { B2B_MAX_COUNT, B2B_MAX_NOTE, B2B_SERVICES, type B2bMonth, type B2bService } from "@/lib/b2b";

// 시험분석 · 펫세이프 인증: 월별 문의 건수(손 입력)와 네이버 광고비 (2026-12-31).
interface B2bData {
  /** 최근 달이 앞 */
  months: B2bMonth[];
  adThrough: string | null;
  setup: string | null;
}

const LABEL = Object.fromEntries(B2B_SERVICES.map((s) => [s.key, s.label])) as Record<B2bService, string>;
const count = (n: number | null) => (n === null ? "입력 없음" : `${n.toLocaleString("ko-KR")}건`);
const won = (n: number | null) => (n === null ? "-" : formatCurrency(n));
const monthLabel = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;
const FIELD = "h-9 rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default function B2bPage() {
  const { data, error, refetch } = useFetch<B2bData>("/api/b2b");

  return (
    <PageShell title="시험분석·펫세이프" description="와이에스환경 B2B 문의 건수와 네이버 검색광고비 (2026년 1월부터 월별)" hideFilters>
      {error && (
        <Card><CardContent className="p-4 text-sm flex flex-wrap items-center gap-3" role="alert">
          <span style={{ color: "var(--sig-danger)" }}>못 읽었습니다: {error}</span>
          <button type="button" onClick={() => refetch()} className="rounded-md border px-2.5 py-1 hover:bg-muted">다시 읽기</button>
        </CardContent></Card>
      )}
      {!data && !error && <Card className="p-5"><div className="h-24 bg-muted rounded animate-pulse" /></Card>}
      {data && <Loaded data={data} reload={refetch} />}
    </PageShell>
  );
}

function Loaded({ data, reload }: { data: B2bData; reload: () => Promise<void> }) {
  const [now, prev] = data.months;
  return (
    <>
      <div data-tour="b2b-kpi" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {B2B_SERVICES.map((s) => {
          const c = now.cells[s.key];
          return <KpiCard key={s.key} title={`${s.label} 문의 (이번 달)`} value={count(c.inquiries)}
            subtitle={prev ? `지난달 ${count(prev.cells[s.key].inquiries)}` : undefined} />;
        })}
        {B2B_SERVICES.map((s) => {
          const c = now.cells[s.key];
          return <KpiCard key={s.key} title={`${s.label} 광고비 (이번 달)`} value={won(c.cost)}
            subtitle={c.cost === null ? "이번 달 수집된 캠페인 없음" : `클릭 ${(c.clicks ?? 0).toLocaleString("ko-KR")}회`} />;
        })}
      </div>

      <Card data-tour="b2b-months">
        <CardContent className="p-4">
          <h2 className="font-semibold">월별 문의와 광고비</h2>
          <p className="text-xs text-muted-foreground mt-1 mb-3">
            광고비는 네이버 검색광고 {B2B_SERVICES.map((s) => `「${s.campaignLabel}」`).join("와 ")} 캠페인입니다.
            {data.adThrough ? ` ${data.adThrough}까지 수집됐습니다.` : " 수집된 행이 없습니다."} 문의에는 광고를 거치지 않은 것도 들어갑니다.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[560px]">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th rowSpan={2} className="text-left py-2 font-medium">월</th>
                  {B2B_SERVICES.map((s) => <th key={s.key} colSpan={3} className="text-center py-1.5 font-medium border-l">{s.label}</th>)}
                </tr>
                <tr className="border-b">
                  {B2B_SERVICES.flatMap((s) => ["문의", "광고비", "클릭"].map((h, i) => (
                    <th key={s.key + h} className={`text-right py-1.5 px-2 font-medium ${i === 0 ? "border-l" : ""}`}>{h}</th>
                  )))}
                </tr>
              </thead>
              <tbody>
                {data.months.map((m) => (
                  <tr key={m.month} className="border-b last:border-0">
                    <td className="py-2 whitespace-nowrap">{monthLabel(m.month)}</td>
                    {B2B_SERVICES.flatMap((s) => {
                      const c = m.cells[s.key];
                      return [
                        <td key={s.key + "q"} className={`num text-right px-2 border-l ${c.inquiries === null ? "text-muted-foreground text-xs" : "font-medium"}`}>
                          {count(c.inquiries)}
                          {(c.note || c.source === "auto") && <div className="text-[11px] font-normal text-muted-foreground">{[c.source === "auto" && "자동", c.note].filter(Boolean).join(" · ")}</div>}
                        </td>,
                        <td key={s.key + "c"} className="num text-right px-2">{won(c.cost)}</td>,
                        <td key={s.key + "k"} className="num text-right px-2">{c.clicks === null ? "-" : c.clicks.toLocaleString("ko-KR")}</td>,
                      ];
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <InquiryInput data={data} reload={reload} />
    </>
  );
}

type Draft = Record<string, { count: string; note: string }>;

/** 손 입력만 칸에 채운다. 자동 값은 흐린 글자로만 보인다 */
function toDraft(months: B2bMonth[], service: B2bService): Draft {
  return Object.fromEntries(months.map((m) => {
    const c = m.cells[service];
    const mine = c.source === "manual";
    return [m.month, { count: mine ? String(c.inquiries) : "", note: mine ? c.note ?? "" : "" }];
  }));
}

function InquiryInput({ data, reload }: { data: B2bData; reload: () => Promise<void> }) {
  const [service, setService] = useState<B2bService>("testing");
  // 고친 칸만 들고 있는다. 저장 뒤 새 값이 오면 나머지 칸은 서버 값을 따라간다
  const [edits, setEdits] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const saved = toDraft(data.months, service);
  const changed = Object.entries(edits).filter(([m, d]) => saved[m] && (d.count.trim() !== saved[m].count || d.note.trim() !== saved[m].note));
  const noteOnly = changed.find(([, d]) => d.count.trim() === "" && d.note.trim() !== "");

  const edit = (month: string, patch: Partial<Draft[string]>) => {
    setMsg(null);
    setEdits((e) => ({ ...e, [month]: { ...(e[month] ?? saved[month]), ...patch } }));
  };

  const save = async () => {
    if (noteOnly) return setMsg({ ok: false, text: `${monthLabel(noteOnly[0])}: 건수를 넣거나 센 범위를 비우세요` });
    setBusy(true);
    setMsg(null);
    try {
      const entries = changed.map(([month, d]) => ({ month, count: d.count.trim() === "" ? null : Number(d.count), note: d.note.trim() || null }));
      const res = await fetch("/api/b2b", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ service, entries }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `실패(${res.status})`);
      await reload(); // 위 숫자가 바뀐 뒤에 「완료」를 띄운다
      setEdits({});
      setMsg({ ok: true, text: `${LABEL[service]} ${entries.length}개 달 저장 완료` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-tour="b2b-input">
      <CardContent className="p-4 space-y-3">
        <div>
          <h2 className="font-semibold">월별 문의 건수 넣기</h2>
          <p className="text-xs text-muted-foreground mt-1">
            그 달에 처음 들어온 새 문의 수를 넣습니다. 같은 곳이 같은 일로 다시 연락하면 1건입니다. 문의가 없던 달은 0, 모르는 달은 빈칸으로 둡니다. 일부 경로만 셌다면 「센 범위」에 적어 두세요(예: 게시판만).
          </p>
        </div>
        {data.setup ? (
          <p className="text-sm rounded-md border p-3" style={{ color: "var(--sig-warn)", backgroundColor: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)" }}>
            설정 필요: {data.setup}
          </p>
        ) : (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <div role="group" aria-label="사업" className="inline-flex rounded-md border overflow-hidden">
              {B2B_SERVICES.map((s) => (
                <button key={s.key} type="button" aria-pressed={service === s.key} disabled={busy || (changed.length > 0 && service !== s.key)}
                  onClick={() => { setService(s.key); setEdits({}); setMsg(null); }}
                  className={`h-9 px-3 text-sm disabled:opacity-50 ${service === s.key ? "bg-primary text-primary-foreground font-medium" : "hover:bg-muted"}`}>{s.label}</button>
              ))}
            </div>
            <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
              {data.months.map((m) => {
                const d = edits[m.month] ?? saved[m.month];
                const c = m.cells[service];
                return (
                  <div key={m.month} className="flex items-center gap-2">
                    <span className="w-24 shrink-0 text-sm">{monthLabel(m.month)}</span>
                    <input type="number" aria-label={`${monthLabel(m.month)} 문의 건수`} min={0} max={B2B_MAX_COUNT} step={1} inputMode="numeric"
                      placeholder={c.source === "auto" ? `자동 ${c.inquiries}` : "건수"} value={d.count} disabled={busy}
                      onChange={(e) => edit(m.month, { count: e.target.value })} className={`${FIELD} w-20 shrink-0`} />
                    <input type="text" aria-label={`${monthLabel(m.month)} 센 범위`} maxLength={B2B_MAX_NOTE} placeholder="센 범위(선택)" value={d.note} disabled={busy}
                      onChange={(e) => edit(m.month, { note: e.target.value })} className={`${FIELD} min-w-0 flex-1`} />
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-3">
              <button type="submit" disabled={busy || changed.length === 0} className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60">
                {busy ? "저장 중" : changed.length > 0 ? `${changed.length}개 달 저장` : "저장"}
              </button>
              {changed.length > 0 && !busy && <button type="button" onClick={() => { setEdits({}); setMsg(null); }} className="text-sm text-muted-foreground hover:underline">되돌리기</button>}
            </div>
          </form>
        )}
        {msg && <p role="status" className="text-sm" style={{ color: msg.ok ? "var(--sig-ok)" : "var(--sig-danger)" }}>{msg.text}</p>}
      </CardContent>
    </Card>
  );
}
