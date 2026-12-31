"use client";

import { KpiCard } from "@/components/ui/kpi-card";
import type { MarginView } from "@/hooks/use-margin";
import { BRAND_LABELS } from "@/lib/types";
import { LEGACY_PROFIT_LABEL, marginNotes } from "@/lib/margin";
import { formatCurrency, formatPercent } from "@/lib/utils";

/** 이익 카드. Overview 와 브랜드 화면이 같이 쓴다. 자료가 없으면 0원이 아니라 「-」 */
export function ProfitKpi({ margin, legacyProfit, onClick, active }: { margin: MarginView; legacyProfit: number; onClick?: () => void; active?: boolean }) {
  if (margin.state === "legacy") {
    return <KpiCard size="compact" title={LEGACY_PROFIT_LABEL} value={formatCurrency(legacyProfit)} subtitle="수수료·배송비·부가세 빼기 전" onClick={onClick} active={active} />;
  }
  const sum = margin.data?.total;
  // 추정은 거의 늘 섞여 있어 「부분 측정」 표를 붙이지 않고 부제에만 적는다
  const notes = sum ? marginNotes({ ...sum, estimated: false }, (b) => BRAND_LABELS[b] || b) : [];
  const note = margin.state === "error" ? "이익 자료를 읽지 못했습니다" : notes.join(" · ");
  return (
    <KpiCard size="compact" title="이익" value={sum && sum.profit !== null ? formatCurrency(sum.profit) : "-"}
      subtitle={sum && sum.rate !== null ? `이익률 ${formatPercent(sum.rate)} (부가세 뺀 매출 대비)${sum.estimated ? " · 일부 추정" : ""}` : undefined}
      confidence={note ? { level: "partial", note } : undefined} onClick={onClick} active={active} />
  );
}
