"use client";

// 재고 상세 그래프 아래 「발주 때 예상 vs 실제」 작은 표 (2026-12-03 김호 「재고 발주 시에 예상 소진량과 실 소진량을 비교해서 볼 수 있으면 좋겠음. 그래프에서」).
//   한 줄 = 그래프의 ◆ 하나(발주일, 발주 기록이 없는 상품은 입고일). 계산은 src/lib/inventory-order-compare.ts.
//   예상 하루 = 그날을 오늘로 둔 발주서 식, 실제 하루 = 다음 날 ~ 다음 ◆ 전날 재고 있던 날 평균. 차이 + 면 예상보다 더 팔림.
import { DIFF_MARK_PCT, type CompareView, type CompareRow } from "@/lib/inventory-order-compare";
import { fmt1, fmtInt, md } from "./inventory-ui";
import { PLAN_COLOR } from "./stock-chart-parts";

export function OrderCompareTable({ view }: { view: CompareView }) {
  if (view.kind === "hidden") return null;
  if (view.kind === "note") return <p className="px-3 pt-2 text-[11px] text-muted-foreground">{view.text}</p>;
  const order = view.basis === "order";
  return (
    <div className="mx-3 mt-2 rounded-md border">
      <div className="flex flex-wrap items-baseline gap-x-2 px-2 pt-1.5 text-xs">
        <span className="font-semibold"><span style={{ color: PLAN_COLOR }}>◆</span> {order ? "발주" : "입고"} 때 예상 vs 실제 하루 출고</span>
        <span className="text-muted-foreground">({view.label}{view.note ? `, ${view.note}` : ""})</span>
      </div>
      {view.rows.length === 0
        ? <p className="px-2 py-1.5 text-[11px] text-muted-foreground">이 기간에 {order ? "발주" : "입고"}가 없습니다. 기간을 넓혀 보세요.</p>
        : (
          <div className="max-h-48 overflow-auto">
            {/* 좁은 화면(375)에서는 칸을 접지 않고 옆으로 밀어 본다 */}
            <table className="w-full min-w-[30rem] text-xs num">
              <thead className="sticky top-0 bg-card text-muted-foreground">
                <tr>
                  {[order ? "발주일" : "입고일", order ? "발주 수량" : "입고 수량", "그때 예상 하루", "실제 하루", "차이"].map((h) => (
                    <th key={h} className="px-2 py-1 text-right first:text-left font-medium whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>{view.rows.map((r) => <CompareLine key={r.date} r={r} order={order} />)}</tbody>
            </table>
          </div>
        )}
    </div>
  );
}

function CompareLine({ r, order }: { r: CompareRow; order: boolean }) {
  const span = r.actualFrom > r.actualTo ? "구간 없음" : `${md(r.actualFrom)} ~ ${md(r.actualTo)}${r.ongoing ? " 진행 중" : ""}`;
  return (
    <tr className="border-t align-top">
      <td className="px-2 py-1 text-left whitespace-nowrap">
        {r.date}
        {!order && r.through !== r.date && <span className="block text-[10px] text-muted-foreground">~{md(r.through)} 나눠 들어옴</span>}
        {order && r.suppliers.length > 0 && <span className="block text-[10px] text-muted-foreground">{r.suppliers.join(" · ")}</span>}
        {r.startCarried && <span className="block text-[10px] text-muted-foreground" title="위킵이 그날 행을 안 줘서 전날 마감 재고를 이어 그린 값에서 점선을 시작">기록 없는 날(재고 이어 그림)</span>}
      </td>
      <td className="px-2 py-1 text-right whitespace-nowrap">{fmtInt(r.qty)}개</td>
      <td className="px-2 py-1 text-right">
        {r.expected === null ? <span className="text-muted-foreground">판단 불가</span> : `${fmt1(r.expected)}개`}
        <span className="block text-[10px] text-muted-foreground">
          {r.expected === null ? "그 앞 120일 중 재고 있던 날 10일 미만" : `그 앞 재고 있던 ${r.expectedDays}일(${r.expectedWindow ?? "-"}일 중)`}
        </span>
      </td>
      <td className="px-2 py-1 text-right">
        {r.actual === null ? <span className="text-muted-foreground">-</span> : `${fmt1(r.actual)}개`}
        <span className="block text-[10px] text-muted-foreground">{r.actualDays > 0 ? `재고 있던 ${r.actualDays}일 · ` : ""}{span}</span>
      </td>
      <td className="px-2 py-1 text-right"><Diff pct={r.diffPct} /></td>
    </tr>
  );
}

function Diff({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-muted-foreground">-</span>;
  const color = pct >= DIFF_MARK_PCT ? "var(--sig-warn)" : pct <= -DIFF_MARK_PCT ? "var(--sig-idle)" : undefined;
  const word = pct >= DIFF_MARK_PCT ? "더 팔림" : pct <= -DIFF_MARK_PCT ? "덜 팔림" : "비슷";
  return (
    <span style={color ? { color } : undefined} className={color ? "font-semibold" : ""}>
      {pct > 0 ? "+" : ""}{fmt1(pct)}%
      <span className="block text-[10px] font-normal">{word}</span>
    </span>
  );
}
