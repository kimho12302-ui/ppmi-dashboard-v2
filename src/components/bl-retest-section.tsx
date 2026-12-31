"use client";

// 밸런스랩 「재검사 · 영양제」 구역 (2026-12-31). 숫자 규칙은 src/lib/bl-retest.ts.
// 그래프는 그리지 않는다. 재검사 고객이 달마다 0~8명이라 선이나 색 지도는 우연을 무늬로 보이게 한다.
import { useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { KpiCard } from "@/components/ui/kpi-card";
import { ToggleButtons } from "@/components/ui/toggle-buttons";
import { FinePrint } from "@/components/ui/fine-print";
import { SectionHeading } from "@/components/ui/section";
import { useFetch } from "@/hooks/use-dashboard-data";
import {
  RETEST_TARGET_PCT, WINDOWS, cohortLines, headline,
  type BlRetestResponse, type CohortCell, type GroupKey, type RetestHeadline, type SupplementCounts,
} from "@/lib/bl-retest";

const GROUPS: readonly { key: GroupKey; label: string }[] = [
  { key: "all", label: "전체" }, { key: "smartstore", label: "스마트스토어" }, { key: "gonggu", label: "공구" },
];
const pct = (v: number | null) => (v === null ? "-" : `${v.toFixed(1)}%`);
const ym = (d: string) => d.slice(0, 7);
const VERDICT = { reached: "목표 달성", missed: "목표 미달", pending: "판단 보류" } as const;

function headlineText(h: RetestHeadline): string {
  if (!h.customers) return "180일 관찰이 끝난 고객이 아직 없음";
  return `${h.customers}명 중 ${h.retested}명${h.range ? ` · 실제 범위 ${h.range.low.toFixed(1)} ~ ${h.range.high.toFixed(1)}%` : ""}`;
}

function CohortTd({ cell, customers }: { cell: CohortCell; customers: number }) {
  return (
    <td className="py-2 pr-2 sm:pr-4 text-right num whitespace-nowrap">
      {!cell.settled && <span className="hidden sm:inline text-xs text-muted-foreground">지금까지 </span>}{cell.count} / {customers}
      <span className="block text-xs text-muted-foreground">
        {!cell.settled ? "관찰 중" : cell.small ? "표본 적음" : pct(cell.rate)}
      </span>
    </td>
  );
}

export function BlRetestSection() {
  const { data, loading, error } = useFetch<BlRetestResponse>("/api/bl-retest");
  const [group, setGroup] = useState<GroupKey>("all");
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const heads = useMemo(() => GROUPS.map((g) => ({ ...g, h: headline(rows, g.key) })), [rows]);
  const lines = useMemo(() => cohortLines(rows, group), [rows, group]);
  const all = heads[0].h;

  return (
    <>
      <SectionHeading eyebrow="Retest" title="재검사 · 영양제" note="위에서 고른 기간과 상관없이 전체 기록으로 셉니다" />
      <div data-tour="brand-retest" className="space-y-4">
        {error ? (
          <Card><CardContent className="p-4 text-sm text-muted-foreground">불러오지 못했습니다 ({error}). 새로고침해 주세요</CardContent></Card>
        ) : loading && !data ? (
          <Card><CardContent className="p-4 text-sm text-muted-foreground">로딩 중...</CardContent></Card>
        ) : data?.failed.cohorts ? (
          <Card><CardContent className="p-4 text-sm text-muted-foreground">재검사율을 불러오지 못했습니다. 새로고침해 주세요</CardContent></Card>
        ) : data?.setup ? (
          <Card><CardContent className="p-4 text-sm text-muted-foreground">재검사율: {data.setup}</CardContent></Card>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {heads.map(({ key, label, h }) => (
                <KpiCard key={key} size="compact" title={key === "all" ? "180일 재검사율 · 전체" : label} value={pct(h.rate)} subtitle={headlineText(h)} />
              ))}
            </div>
            <p className="text-xs text-muted-foreground -mt-2">
              목표 {RETEST_TARGET_PCT}%{all.verdict && ` · ${VERDICT[all.verdict]}`}
              {all.from && all.to && ` · 첫 주문 ${ym(all.from)} ~ ${ym(all.to)} 고객(180일 관찰 끝남)`}
              {rows[0] && ` · 기준일 ${rows[0].as_of}`}
              {all.customers > 0 && ` · 14일 안 재주문만 있는 고객을 빼면 ${all.retestedEx14}명(${pct(all.rateEx14)})`}
            </p>
            <Card><CardContent className="p-4">
              <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                <h3 className="font-semibold text-sm">첫 주문 월별 재검사 <span className="text-xs text-muted-foreground font-normal">다시 주문한 고객 / 첫 주문 고객</span></h3>
                <ToggleButtons options={GROUPS} value={group} onChange={setGroup} />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground border-b">
                      <th className="text-left py-2 pr-2 sm:pr-4 font-medium">첫 주문</th>
                      {WINDOWS.map((w) => <th key={w} className="text-right py-2 pr-2 sm:pr-4 font-medium">{w}일 안</th>)}
                      <th className="text-right py-2 font-medium">상태</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.month} className="border-b last:border-0">
                        <td className="py-2 pr-2 sm:pr-4 whitespace-nowrap">{ym(l.month)}</td>
                        {WINDOWS.map((w) => <CohortTd key={w} cell={l.cells[w]} customers={l.customers} />)}
                        <td className="py-2 text-right text-xs text-muted-foreground whitespace-nowrap">{l.settled ? "확정" : <>{l.settledOn}<span className="block sm:inline"> 확정</span></>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <FinePrint id="brand-retest-rule" className="mt-3" summary="휴대폰 번호가 같은 검사 주문을 한 고객으로 봅니다">
                가족이 같은 번호로 주문하면 재검사로 셉니다. 와디즈는 안심번호라 사람을 이을 수 없어 뺍니다. 취소·체험단·영업용·테스트 주문도 뺍니다. 2025-11 전 구매는 기록이 없어, 그 전에 산 고객도 첫 주문으로 셀 수 있습니다. 「실제 범위」는 고객 수가 적어 실제 비율이 있을 수 있는 폭(95%)입니다. 스마트스토어 고객현황의 「재구매」와는 다른 숫자입니다.
              </FinePrint>
            </CardContent></Card>
          </>
        )}
        {data?.failed.supplement && (
          <Card><CardContent className="p-4 text-sm text-muted-foreground">영양제 판매를 불러오지 못했습니다. 새로고침해 주세요</CardContent></Card>
        )}
        {data?.supplement && <SupplementCard s={data.supplement} />}
      </div>
    </>
  );
}

function SupplementCard({ s }: { s: NonNullable<BlRetestResponse["supplement"]> }) {
  const rows: { label: string; key: keyof SupplementCounts }[] = [
    { label: "영양제 단품 판매", key: "single" }, { label: "검사 + 맞춤 영양제 묶음", key: "bundle" }, { label: "검사 판매(묶음 포함)", key: "exam" },
  ];
  return (
    <Card data-tour="brand-supplement"><CardContent className="p-4">
      <h3 className="font-semibold text-sm mb-3">검사 뒤 영양제 <span className="text-xs text-muted-foreground font-normal">스마트스토어 자체 판매, 공구 제외 · {s.through}까지</span></h3>
      <table className="w-full text-sm">
        <thead><tr className="text-xs text-muted-foreground border-b">
          <th className="text-left py-2 font-medium">구분</th>
          <th className="text-right py-2 font-medium">최근 90일</th>
          <th className="text-right py-2 font-medium">최근 1년</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b last:border-0">
              <td className="py-2">{r.label}</td>
              <td className="py-2 text-right num">{s.months3[r.key].toLocaleString("ko-KR")}개</td>
              <td className="py-2 text-right num">{s.year1[r.key].toLocaleString("ko-KR")}개</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="stamp text-muted-foreground mt-2">누가 검사 뒤에 샀는지는 아직 이을 수 없어 비율 없이 개수만 적습니다</p>
    </CardContent></Card>
  );
}
