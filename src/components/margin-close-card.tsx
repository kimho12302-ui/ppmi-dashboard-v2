"use client";

import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { FinePrint } from "@/components/ui/fine-print";
import { useFetch } from "@/hooks/use-dashboard-data";
import { useMargin } from "@/hooks/use-margin";
import { compareClose, type MarginCloseResponse } from "@/lib/margin-close";
import { marginNotes, type MarginBrand } from "@/lib/margin";
import { BRAND_LABELS } from "@/lib/types";
import { cn, formatCurrency } from "@/lib/utils";

const labelOf = (b: string) => BRAND_LABELS[b] || b;
// 휴대폰에서 네 칸이 한 화면에 들어오게 표 안 숫자에는 「원」을 붙이지 않는다(머리글에 단위)
const num = (v: number) => Math.round(v).toLocaleString("ko-KR");
const signed = (v: number) => (v > 0 ? `+${num(v)}` : num(v));
const lastDay = (month: string) => { const [y, m] = month.split("-").map(Number); return `${month}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}`; };

/**
 * 월 확정 이익 (2026-12-31 김호 결정). 매달 3PL 청구와 정산이 온 뒤 마감한 값을 일별 추정의 합과 나란히 보여 준다.
 * 마감한 브랜드끼리만 견준다. 안 된 브랜드는 「확정 전」으로 이름만 적는다(추정을 확정 칸에 채우지 않는다).
 * endedMonths = 이익 자료가 있는 끝난 달(오름차순)
 */
export function MarginCloseCard({ year, brand, endedMonths }: { year: number; brand: string; endedMonths: string[] }) {
  const { data, error } = useFetch<MarginCloseResponse>(`/api/margin-close?${new URLSearchParams({ year: String(year), brand })}`);
  const [picked, setPicked] = useState<string | null>(null);
  const fresh = data && data.brand === brand && data.year === String(year) ? data : null;
  const closedMonths = (fresh?.closed ?? []).map((c) => c.month).sort();
  const months = Array.from(new Set([...endedMonths, ...closedMonths])).sort();
  const month = picked && months.includes(picked) ? picked : closedMonths[closedMonths.length - 1] ?? months[months.length - 1] ?? null;
  const range = month ?? `${year}-01`;
  const margin = useMargin(brand, `${range}-01`, lastDay(range));
  // 표가 없으면(만들기 전) 카드를 그리지 않는다
  if (fresh?.setup || (fresh && !month)) return null;

  const closed = (fresh?.closed ?? []).filter((c) => c.month === month);
  const est = margin.data?.brands ?? {};
  // 추정이 아예 없는 브랜드는 견줄 짝이 없어 표에서 빼고 확정 금액만 적는다
  const pairs = closed.filter((c) => est[c.brand] && est[c.brand]?.profit !== null);
  const alone = closed.filter((c) => !pairs.includes(c));
  const open = (Object.keys(est) as MarginBrand[]).filter((b) => est[b]?.profit !== null && !closed.some((c) => c.brand === b));
  const lines = pairs.length ? compareClose(pairs.map((c) => est[c.brand]!), pairs.map((c) => c.actual)).filter((l) => l.effect !== null) : [];
  const profit = lines.find((l) => l.key === "profit");
  const notes = pairs.flatMap((c) => [...(c.note ? [`${labelOf(c.brand)} 확정: ${c.note}`] : []), ...marginNotes(est[c.brand]!, labelOf).map((n) => `${labelOf(c.brand)} 추정: ${n}`)]);

  return (
    <Card data-tour="monthly-close">
      <CardContent className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
          <div>
            <h3 className="font-semibold text-sm">확정 이익{month && ` · ${Number(month.slice(0, 4))}년 ${Number(month.slice(5))}월`}</h3>
            <p className="text-xs text-muted-foreground mt-0.5">물류비 청구서와 정산이 온 뒤 다시 계산한 값입니다. 다음 달 11일 이후에 나옵니다.</p>
          </div>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            달
            <select value={month ?? ""} onChange={(e) => setPicked(e.target.value)} className="text-xs px-2 py-1 rounded-md bg-muted border-none text-foreground">
              {months.map((m) => <option key={m} value={m}>{m}{closedMonths.includes(m) ? "" : " (확정 전)"}</option>)}
            </select>
          </label>
        </div>
        {!fresh ? (error ? <p className="text-sm text-muted-foreground py-4 text-center">확정 이익을 읽지 못했습니다.</p> : <div className="h-32 bg-muted rounded-lg animate-pulse" />)
          : margin.state === "loading" ? <div className="h-32 bg-muted rounded-lg animate-pulse" />
          : margin.state === "error" ? <p className="text-sm text-muted-foreground py-4 text-center">추정 이익을 읽지 못했습니다.</p>
          : (
            <>
              {profit && (
                <>
                  <p className="text-sm mb-2">{pairs.map((c) => labelOf(c.brand)).join(", ")} 이익은 추정보다 <b>{formatCurrency(Math.abs(profit.effect ?? 0))} {(profit.effect ?? 0) >= 0 ? "많습니다" : "적습니다"}</b>.</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs sm:text-sm">
                      <thead>
                        <tr className="text-right border-b text-[11px] sm:text-xs text-muted-foreground">
                          <th className="pb-2 pr-2 sm:pr-3 text-left font-medium">항목 (원)</th><th className="pb-2 pr-2 sm:pr-3 font-medium">추정</th><th className="pb-2 pr-2 sm:pr-3 font-medium">확정</th><th className="pb-2 font-medium">이익 영향</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l) => (
                          <tr key={l.key} className={cn("text-right border-b last:border-0 tabular-nums whitespace-nowrap", l.key === "profit" && "font-semibold")}>
                            <td className="py-1.5 pr-2 sm:pr-3 text-left">{l.label}</td>
                            <td className="py-1.5 pr-2 sm:pr-3">{l.estimate === null ? "-" : num(l.estimate)}</td>
                            <td className="py-1.5 pr-2 sm:pr-3">{l.actual === null ? "-" : num(l.actual)}</td>
                            <td className={cn("py-1.5", l.effect! > 0 ? "text-emerald-600" : l.effect! < 0 ? "text-red-500" : "text-muted-foreground")}>{signed(l.effect!)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {alone.map((c) => <p key={c.brand} className="text-sm py-1">{labelOf(c.brand)} 확정 {formatCurrency(c.actual.profit)} (견줄 추정 자료 없음)</p>)}
              {open.length > 0 && <p className="text-xs text-muted-foreground mt-2">확정 전: {open.map((b) => `${labelOf(b)} (추정 ${formatCurrency(est[b]!.profit!)})`).join(", ")}</p>}
              {!closed.length && !open.length && <p className="text-sm text-muted-foreground py-4 text-center">이 달은 이익 자료가 없습니다.</p>}
              {closed.length > 0 && (
                <FinePrint id="monthly-close" className="mt-2" summary="추정은 일별 이익을 더한 값입니다">
                  <p>추정은 일별 매출 보고 마진을 한 달 더한 값입니다. 이익 영향은 확정이 추정과 달라 이익이 늘거나 준 금액입니다. {[...notes, ...alone.flatMap((c) => (c.note ? [`${labelOf(c.brand)} 확정: ${c.note}`] : []))].join(" · ")}</p>
                </FinePrint>
              )}
            </>
          )}
      </CardContent>
    </Card>
  );
}
