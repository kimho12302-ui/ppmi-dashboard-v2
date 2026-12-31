"use client";

import { useState } from "react";
import { PageShell } from "@/components/page-shell";
import { Card, CardContent } from "@/components/ui/card";
import { KpiCard } from "@/components/ui/kpi-card";
import { useFetch } from "@/hooks/use-dashboard-data";
import { formatCurrency } from "@/lib/utils";
import { B2B_MAX_COUNT, B2B_SERVICES, type B2bMonth, type B2bService, type InquiryRow } from "@/lib/b2b";

// 시험분석 · 펫세이프 인증: 문의 건수(손 입력)와 네이버 광고비 (2026-12-31).
interface B2bData {
  today: string;
  /** 최근 달이 앞 */
  months: B2bMonth[];
  inquiries: InquiryRow[];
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
    <PageShell title="시험분석·펫세이프" description="와이에스환경 B2B 문의 건수와 네이버 검색광고비 (최근 6개월)" hideFilters>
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
  const now = data.months[0];
  return (
    <>
      <div data-tour="b2b-kpi" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {B2B_SERVICES.map((s) => {
          const c = now.cells[s.key];
          return <KpiCard key={s.key} title={`${s.label} 문의 (이번 달)`} value={count(c.inquiries)}
            subtitle={c.inquiries === null ? "아래에서 건수를 넣으면 보입니다" : `${c.daysEntered}일치 입력`} />;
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
            {data.adThrough ? ` ${data.adThrough}까지 수집됐습니다.` : " 최근 6개월에 수집된 행이 없습니다."} 문의에는 광고를 거치지 않은 것도 들어갑니다.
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
                        <td key={s.key + "q"} className={`num text-right px-2 border-l ${c.inquiries === null ? "text-muted-foreground text-xs" : "font-medium"}`}>{count(c.inquiries)}</td>,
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

function InquiryInput({ data, reload }: { data: B2bData; reload: () => Promise<void> }) {
  const [date, setDate] = useState(data.today);
  const [service, setService] = useState<B2bService>("testing");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const oldest = `${data.months[data.months.length - 1].month}-01`;
  const existing = data.inquiries.find((r) => r.date === date && r.service === service);

  const send = async (url: string, init: RequestInit, done: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(url, init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `실패(${res.status})`);
      setValue("");
      await reload(); // 위 숫자가 바뀐 뒤에 「완료」를 띄운다
      setMsg({ ok: true, text: done });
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
          <h2 className="font-semibold">문의 건수 넣기</h2>
          <p className="text-xs text-muted-foreground mt-1">
            문의가 들어온 날짜에 전화·메일·게시판 문의를 모두 더한 건수를 넣습니다. 같은 문의가 여러 경로로 오면 1건으로 셉니다. 같은 날을 다시 저장하면 더하지 않고 바꿉니다. 문의가 없던 날은 0 을 넣으면 「입력 없음」과 구분됩니다.
          </p>
        </div>
        {data.setup ? (
          <p className="text-sm rounded-md border p-3" style={{ color: "var(--sig-warn)", backgroundColor: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)" }}>
            설정 필요: {data.setup}
          </p>
        ) : (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (value.trim() === "") return;
              send("/api/b2b", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, service, count: Number(value) }) },
                `${date} ${LABEL[service]} ${Number(value)}건 저장 완료`);
            }}
          >
            <label className="text-xs text-muted-foreground flex flex-col gap-1">날짜
              <input type="date" required value={date} min={oldest} max={data.today} onChange={(e) => setDate(e.target.value)} className={FIELD} />
            </label>
            <label className="text-xs text-muted-foreground flex flex-col gap-1">사업
              <select value={service} onChange={(e) => setService(e.target.value as B2bService)} className={FIELD}>
                {B2B_SERVICES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </label>
            <label className="text-xs text-muted-foreground flex flex-col gap-1">문의 건수
              <input type="number" required min={0} max={B2B_MAX_COUNT} step={1} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} className={`${FIELD} w-24`} />
            </label>
            <button type="submit" disabled={busy} className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60">
              {busy ? "저장 중" : existing ? "바꾸기" : "저장"}
            </button>
            {existing && <span className="text-xs text-muted-foreground pb-2.5">지금 {existing.count}건이 저장돼 있습니다</span>}
          </form>
        )}
        {msg && <p role="status" className="text-sm" style={{ color: msg.ok ? "var(--sig-ok)" : "var(--sig-danger)" }}>{msg.text}</p>}
        {data.inquiries.length > 0 && (
          <ul data-tour="b2b-list" className="divide-y border-t text-sm max-h-80 overflow-y-auto">
            {data.inquiries.map((r) => (
              <li key={r.date + r.service} className="flex items-center gap-3 py-2">
                <span className="num">{r.date}</span>
                <span className="flex-1">{LABEL[r.service]}</span>
                <span className="num font-medium">{r.count}건</span>
                <button type="button" disabled={busy} aria-label={`${r.date} ${LABEL[r.service]} 지우기`}
                  onClick={() => send(`/api/b2b?date=${r.date}&service=${r.service}`, { method: "DELETE" }, `${r.date} ${LABEL[r.service]} ${r.count}건을 지웠습니다`)}
                  className="rounded-md border px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-60">지우기</button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
