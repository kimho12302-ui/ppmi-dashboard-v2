"use client";

// 사입 「재구매」·아이언펫 「재검사」 구역 (2026-12-31). 숫자 규칙은 src/lib/brand-repurchase.ts.
// 밸런스랩 구역(bl-retest-section.tsx)과 같은 모양이다. 분모가 기간마다 달라 표를 따로 둔다.
import { useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { KpiCard } from "@/components/ui/kpi-card";
import { ToggleButtons } from "@/components/ui/toggle-buttons";
import { FinePrint } from "@/components/ui/fine-print";
import { SectionHeading } from "@/components/ui/section";
import { useFetch } from "@/hooks/use-dashboard-data";
import {
  REPURCHASE_SPEC, repurchaseHeadline, repurchaseLines,
  type BrandRepurchaseResponse, type RepurchaseBrand, type RepurchaseCell, type RepurchaseChannel, type RepurchaseHeadline,
} from "@/lib/brand-repurchase";

const TEXT: Record<RepurchaseBrand, { word: string; first: string; again: string; rule: string }> = {
  saip: { word: "재구매", first: "첫 주문", again: "다시 산", rule: "사입 상품이면 다른 제품을 사도 재구매로 셉니다. 샘플은 뺍니다." },
  ironpet: { word: "재검사", first: "첫 검사", again: "다시 검사한", rule: "검사 키트만 셉니다. 주문이 적어 한두 명에 비율이 크게 바뀌니 「실제 범위」를 함께 봅니다." },
};
const CHANNELS: readonly { key: RepurchaseChannel; label: string }[] = [
  { key: "all", label: "전체" }, { key: "smartstore", label: "스마트스토어" }, { key: "cafe24", label: "자사몰" },
];
const VERDICT = { reached: "목표 달성", missed: "목표 미달", pending: "판단 보류" } as const;
const pct = (v: number | null) => (v === null ? "-" : `${v.toFixed(1)}%`);
const ym = (d: string) => d.slice(0, 7);

function headlineText(h: RepurchaseHeadline, days: number): string {
  if (!h.eligible) return `${days}일 관찰이 끝난 고객이 아직 없음`;
  if (h.rate === null) return `${days}일 관찰이 끝난 고객이 ${h.eligible}명뿐이라 아직 비율을 내지 않음`;
  return `${h.eligible}명 중 ${h.repeat}명${h.range ? ` · 실제 범위 ${h.range.low.toFixed(1)} ~ ${h.range.high.toFixed(1)}%` : ""}`;
}

function Cell({ cell }: { cell: RepurchaseCell }) {
  if (!cell.eligible) return <td className="py-2 pr-2 sm:pr-4 text-right text-xs text-muted-foreground whitespace-nowrap">{cell.state === "gap" ? "기록 빠짐" : "관찰 중"}</td>;
  return (
    <td className="py-2 pr-2 sm:pr-4 text-right num whitespace-nowrap">
      {cell.repeat} / {cell.eligible}
      <span className="block text-xs text-muted-foreground">{cell.small ? "표본 적음" : pct(cell.rate)}{cell.state === "gap" && <span className="block">일부 기록 빠짐</span>}</span>
    </td>
  );
}

export function BrandRepurchaseSection({ brand }: { brand: RepurchaseBrand }) {
  const spec = REPURCHASE_SPEC[brand], text = TEXT[brand];
  const { data, loading, error } = useFetch<BrandRepurchaseResponse>(`/api/brand-repurchase?brand=${brand}`);
  const [channel, setChannel] = useState<RepurchaseChannel>("all");
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const tabs = spec.channels.length > 1 ? CHANNELS : CHANNELS.slice(0, 1);
  const lines = useMemo(() => repurchaseLines(rows, channel, spec), [rows, channel, spec]);
  const all = repurchaseHeadline(rows, "all", spec);
  const message = error ? `불러오지 못했습니다 (${error}). 새로고침해 주세요` : loading && !data ? "로딩 중..." : data?.setup ? `${text.word}율: ${data.setup}` : null;

  return (
    <>
      <SectionHeading eyebrow="Repeat" title={text.word} note="위에서 고른 기간과 상관없이 전체 기록으로 셉니다" />
      <div data-tour="brand-repurchase" className="space-y-4">
        {message ? <Card><CardContent className="p-4 text-sm text-muted-foreground">{message}</CardContent></Card> : (
          <>
            <div className={`grid grid-cols-1 gap-2.5 ${tabs.length > 1 ? "sm:grid-cols-3" : ""}`}>
              {tabs.map(({ key, label }) => {
                const h = repurchaseHeadline(rows, key, spec);
                return <KpiCard key={key} size="compact" title={key === "all" ? `${spec.main}일 ${text.word}율${tabs.length > 1 ? " · 전체" : ""}` : label} value={pct(h.rate)} subtitle={headlineText(h, spec.main)} />;
              })}
            </div>
            <p className="text-xs text-muted-foreground -mt-2">
              {[
                spec.target !== null && `목표 ${spec.target}%`,
                all.verdict && VERDICT[all.verdict],
                all.from && all.to && `${text.first} ${ym(all.from)} ~ ${ym(all.to)} 고객 가운데 ${spec.main}일 관찰이 끝난 고객`,
                rows[0] && `기준일 ${rows[0].as_of}`,
              ].filter(Boolean).join(" · ")}
            </p>
            <Card><CardContent className="p-4">
              <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                <h3 className="font-semibold text-sm">{text.first} 월별 {text.word} <span className="text-xs text-muted-foreground font-normal">{text.again} 고객 / 관찰이 끝난 고객</span></h3>
                {tabs.length > 1 && <ToggleButtons options={tabs} value={channel} onChange={setChannel} />}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground border-b">
                      <th className="text-left py-2 pr-2 sm:pr-4 font-medium">{text.first}</th>
                      <th className="text-right py-2 pr-2 sm:pr-4 font-medium">고객</th>
                      {spec.windows.map((w) => <th key={w} className="text-right py-2 pr-2 sm:pr-4 font-medium">{w}일 안</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.month} className="border-b last:border-0">
                        <td className="py-2 pr-2 sm:pr-4 whitespace-nowrap">{ym(l.month)}</td>
                        <td className="py-2 pr-2 sm:pr-4 text-right num">{l.customers}</td>
                        {spec.windows.map((w) => <Cell key={w} cell={l.cells[w]!} />)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <FinePrint id={`brand-repurchase-rule-${brand}`} className="mt-3" summary="수령인 번호가 같은 주문을 한 고객으로 봅니다">
                {text.rule} 스마트스토어와 자사몰 주문만 셉니다. 쿠팡은 구매자를 알 수 없습니다. 번호가 없거나 안심번호인 주문은 뺍니다. 스마트스토어의 취소 주문은 가려낼 수 없어 섞여 있습니다. 판매 기록이 빠진 기간이 있어, {text.first} 뒤 {spec.main}일째까지 기록이 이어진 고객만 분모에 넣습니다. 빠진 기간에 처음 산 고객은 그 뒤 주문이 「첫 주문」으로 보일 수 있습니다. 「실제 범위」는 고객 수가 적어 실제 비율이 있을 수 있는 폭(95%)입니다.
              </FinePrint>
            </CardContent></Card>
          </>
        )}
      </div>
    </>
  );
}
