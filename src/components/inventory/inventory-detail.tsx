"use client";

// 행을 누르면 열리는 상품 하나의 상세 (기획 v2). 그래프는 한 번에 하나.
//   그래프: 「하루 출고와 아침 재고」(product-stock-chart.tsx, 2026-12-02 쿠팡 옵션 그래프와 같은 문법으로 바꿈)
//     막대 = 그날 시작 재고(행 없는 날은 이어 그려 옅게), 검은 선 = 출고, ▲ = 입고, 주황 점선 = 오늘부터 예상, 위에 예상 소진일 글자
//     보라 ◆ + 점선 + 그래프 아래 작은 표 = 발주(입고) 때 예상 vs 실제(2026-12-03, ?compare=1)
//   맨 아래: 날짜별 원본 표(위킵 날짜별 그대로)
import { useEffect, useMemo, useState } from "react";
import { COUPANG_RG_SALES_DAYS, MIN_STOCK_DAYS, RATE_DAYS, RATE_DAYS_WIDE, RG_MIN_STOCK_DAYS, RG_OPTION_SOON_DAYS, compareRgOptions, rgRunwayNote, type InventoryRow } from "@/lib/inventory";
import { coupangSourceLabel, coupangText, fmt1, fmtInt, fmtWon, md, scaleTitle, type InventoryRowX } from "./inventory-ui";
import { ExpiryLots } from "./expiry-cell";
import { RgHealthCell, RgInboundCell, RgStatusBadge } from "./coupang-option-table";
import { ProductStockChart, type DetailDaysKey, type DetailResponse } from "./product-stock-chart";

export function InventoryDetail({ row, asOf }: { row: InventoryRowX; asOf: string | null }) {
  const [days, setDays] = useState<DetailDaysKey>("90");
  const [data, setData] = useState<DetailResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const unsellable = row.speed.unsellable ?? 0;

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    // compare=1: 발주 때 예상 vs 실제(2026-12-03). u = 지금 못 파는 양(예상·실제 하루에서 「재고 있던 날」을 가를 때 표와 같은 값)
    fetch(`/api/inventory?sku=${encodeURIComponent(row.sku_no)}&days=${days}&compare=1&u=${Math.max(0, Math.floor(unsellable))}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: DetailResponse) => { if (alive) setData(j); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [row.sku_no, days, unsellable]);

  const table = useMemo(() => [...(data?.series ?? [])].reverse(), [data]);

  return (
    <div className="space-y-4 p-3 sm:p-4 bg-muted/20 border-t" data-tour="inventory-detail">
      <div className="grid gap-3 sm:grid-cols-3 text-xs">
        <Fact title="하루 출고 (위킵, 발주서와 같은 기준)">
          {row.speed.unknown
            ? <>판단 불가: 최근 {RATE_DAYS_WIDE}일 중 재고 있던 날이 {MIN_STOCK_DAYS}일 미만</>
            : <>재고 있던 날 {row.speed.days}일 위킵 출고 <b className="num">{fmtInt(row.speed.total)}</b>개 ÷ {row.speed.days}일 = <b className="num">{fmt1(row.speed.perDay)}</b>개/일</>}
          <span className="block text-muted-foreground">
            최근 {row.speed.window ?? RATE_DAYS}일({md(row.speed.from)} ~ {md(row.speed.to)}) 중 시작 재고 − 못 파는 {fmtInt(row.speed.unsellable ?? 0)}개 &gt; 0 이거나 출고가 있던 날
            {row.speed.window && row.speed.window !== RATE_DAYS ? ` (${RATE_DAYS}일에 ${MIN_STOCK_DAYS}일 미만이라 넓힘)` : ""} · 시트 방식 {fmt1(row.sheet_per_day)}개/일 ({row.sheet_basis})
          </span>
        </Fact>
        <Fact title="재고">
          위킵 가용 <b className="num">{fmtInt(row.available)}</b>
          <OtherStock row={row} />
          <span className="block text-muted-foreground">안전 {fmtInt(row.safe)} · 유보 {fmtInt(row.reserve)} · 하자 {fmtInt(row.faulty)} (판정에 안 씀)</span>
          {row.expiry && <span className="block mt-1 pt-1 border-t"><span className="font-medium">유통기한</span> <ExpiryLots expiry={row.expiry} /></span>}
        </Fact>
        <Fact title="판정">
          {row.reason}
          {row.runway_coupang !== null && (
            <span className="block">위킵 쪽 {row.runway_wekeep === null ? "계산 불가" : `${fmt1(row.runway_wekeep)}일`} · 쿠팡 쪽 {fmt1(row.runway_coupang)}일 (짧은 쪽으로 판정)</span>
          )}
          {row.coupang_note && <span className="block" style={{ color: "var(--sig-warn)" }}>{row.coupang_note}</span>}
          <span className="block text-muted-foreground">
            {row.coupang_per_day !== null && <>쿠팡 하루 판매 {fmt1(row.coupang_per_day)}개({row.coupang_speed_basis === "wing30" ? `로켓그로스 ${COUPANG_RG_SALES_DAYS}일 판매 ÷ 재고 있던 날` : "판매 원장 쿠팡, 판매자배송 섞일 수 있음"}) · </>}
            {row.runway_coupang_with_inbound !== null && row.coupang_inbound ? <>쿠팡 입고 중 포함 {fmt1(row.runway_coupang_with_inbound)}일 · </> : null}
            재고 가치 {fmtWon(row.value)}{row.unit_cost ? ` (원가 ${fmtInt(row.unit_cost)}원 · ${row.cost_basis ?? "출처 없음"})` : " (원가 표에 없음: 설정 > 재고 > 원가)"}
            {row.runway_with_incoming !== null && <> · 입고 포함 {fmt1(row.runway_with_incoming)}일</>}
          </span>
          <span className="block text-muted-foreground">판매 규모 {scaleTitle(row)}{row.held ? " · 보류 묶음(① 아래 접힘)" : ""}</span>
        </Fact>
      </div>

      {row.coupang_rg && <CoupangOptions row={row} />}

      <ProductStockChart row={row} asOf={asOf} data={data} failed={failed} days={days} onDays={setDays} />

      {data?.series && (
        <div className="rounded-lg border bg-card overflow-hidden">
          <div className="max-h-64 overflow-auto">
            <table className="w-full text-xs num">
              <thead className="sticky top-0 bg-muted text-muted-foreground">
                <tr>{["날짜", "시작 재고", "입고", "출고", "반품", "하자 입고", "파손 입고"].map((h) => <th key={h} className="px-2 py-1.5 text-right first:text-left font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {table.map((p) => (
                  <tr key={p.date} className={`border-t ${p.hasRow ? "" : "text-muted-foreground"}`}>
                    <td className="px-2 py-1 text-left">{p.date}{!p.hasRow && <span className="ml-1 text-[10px]">(행 없음)</span>}</td>
                    <td className="px-2 py-1 text-right">{fmtInt(p.start)}</td>
                    <td className="px-2 py-1 text-right">{p.shipin ? fmtInt(p.shipin) : 0}</td>
                    <td className="px-2 py-1 text-right">{p.shipout ? fmtInt(p.shipout) : 0}</td>
                    <td className="px-2 py-1 text-right">{p.returned}</td>
                    <td className="px-2 py-1 text-right">{p.faulty}</td>
                    <td className="px-2 py-1 text-right">{p.damage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/** 쿠팡·이동·내부 재고. 미입력은 0 이 아니라 「미입력」 */
function OtherStock({ row }: { row: InventoryRow }) {
  const v = (n: number | null) => (n === null ? "미입력" : fmtInt(n));
  return (
    <>
      {(row.brand === "nutty" || row.coupang !== null) && <> · 쿠팡 <b className="num">{coupangText(row)}</b>{coupangSourceLabel(row) ? <span className="text-muted-foreground"> ({coupangSourceLabel(row)})</span> : null}</>}
      {row.coupang_inbound ? <span className="text-muted-foreground"> · 쿠팡 입고 중 {fmtInt(row.coupang_inbound)}</span> : null}
      {" "}· 이동 {v(row.transit)} · 내부 {v(row.internal)}
      {row.incoming && <span className="block" style={{ color: "#2563eb" }}>입고 예정 {fmtInt(row.incoming.qty)}개{row.incoming.expected_at ? ` · ${row.incoming.expected_at}` : ""}</span>}
    </>
  );
}

function Fact({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-2.5">
      <p className="text-[11px] font-semibold text-muted-foreground mb-1">{title}</p>
      <div className="leading-relaxed">{children}</div>
    </div>
  );
}

/** WING 로켓그로스 옵션별 내역. 수량은 옵션 묶음, 괄호 안은 낱개 환산 */
function CoupangOptions({ row }: { row: InventoryRow }) {
  const rg = row.coupang_rg;
  if (!rg) return null;
  const u = (n: number | null, q: number) => (n === null ? "-" : q === 1 ? fmtInt(n) : `${fmtInt(n)} (${fmtInt(n * q)})`);
  return (
    <div className="rounded-lg border bg-card overflow-hidden" data-tour="inventory-coupang-options">
      <div className="px-3 pt-3 pb-2">
        <p className="text-sm font-semibold">쿠팡 로켓그로스 옵션별 ({md(row.coupang_as_of)} WING 재고현황)</p>
        <p className="text-[11px] text-muted-foreground">
          수량은 옵션 묶음, 괄호 안은 이 상품 낱개. 합계: 판매 가능 {fmtInt(rg.orderable)} · 입고 중 {fmtInt(rg.inbound)}(위킵에서 나간 것만){rg.inbound_requested ? <> · 입고 요청만 {fmtInt(rg.inbound_requested)}(위킵 미출고라 위킵 가용에 들어 있어 쿠팡 쪽에 안 셈)</> : null} ·
          최근 30일 판매 {fmtInt(rg.sales_30d)}(하루 {fmt1(rg.per_day ?? rg.sales_30d / COUPANG_RG_SALES_DAYS)}{rg.per_day === undefined ? "" : ", 재고 있던 날로 나눔"}) · 최근 7일 {fmtInt(rg.sales_7d)}(하루 {fmt1(rg.sales_7d / 7)}).
          판정은 30일 판매 ÷ 재고 있던 날(품절·판매중지였던 날은 뺌). 30일 안에 새로 연 옵션은 7일 속도가 더 빠를 수 있습니다.
          옵션 남은 날 = 판매 가능 ÷ (30일 판매 ÷ 재고 있던 날), 재고 있던 날이 {RG_MIN_STOCK_DAYS}일 미만이면 쿠팡 남은 날(없으면 {RG_MIN_STOCK_DAYS}일로 나눔). 품절임박 = 쿠팡 판정 품절임박이거나 남은 날 ≤ {RG_OPTION_SOON_DAYS}일. 입고 예정은 남은 날에 안 넣습니다.
          {!rg.active && " 판매 중인 옵션이 없어 쿠팡 쪽은 판정에서 뺐습니다."}
        </p>
      </div>
      <div className="max-h-64 overflow-auto">
        <table className="w-full text-xs num">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>{["옵션", "묶음", "판매 가능", "남은 날", "쿠팡 판정", "입고 중", "입고 예정", "7일 판매", "30일 판매"].map((h) => (
              <th key={h} className={`px-2 py-1.5 font-medium whitespace-nowrap ${h === "옵션" || h === "쿠팡 판정" || h === "입고 예정" ? "text-left" : "text-right"}`}>{h}</th>
            ))}</tr>
          </thead>
          <tbody>
            {/* 옛 캐시 응답(옵션 상태 없음)은 예전 순서(낱개 재고 큰 순), 새 응답은 쿠팡 옵션별 표와 같은 순서(품절 → 품절임박 → 남은 날) */}
            {[...rg.options].sort((a, b) => (a.status && b.status ? compareRgOptions(a, b) : b.orderable * b.qty - a.orderable * a.qty || (b.sales_30d ?? 0) - (a.sales_30d ?? 0))).map((o) => (
              <tr key={o.vendor_item_id} className={`border-t ${o.sale_suspended || (o.status === "soldout" && o.no_sales_30d) ? "text-muted-foreground" : ""}`}>
                <td className="px-2 py-1 text-left">
                  {o.name}
                  {o.sale_suspended && <span className="ml-1 text-[10px]">(판매중지)</span>}
                  {o.needs_review && <span className="ml-1 text-[10px]" style={{ color: "var(--sig-warn)" }} title="이름으로 추정한 짝. 볼트 짝짓기 초안에서 확인">(짝 확인 필요)</span>}
                </td>
                <td className="px-2 py-1 text-right">×{o.qty}</td>
                <td className="px-2 py-1 text-right">{u(o.orderable, o.qty)}</td>
                <td className="px-2 py-1 text-right whitespace-nowrap" title={o.runway === null || o.runway === undefined ? undefined : rgRunwayNote(o)}>
                  {o.status === "soldout" ? "0일" : o.runway === null || o.runway === undefined ? <span className="text-muted-foreground">{o.status === "suspended" ? "판매중지" : "판매 없음"}</span> : `${fmt1(o.runway)}일`}
                  {o.status === "soldout" && o.no_sales_30d
                    ? <span className="block text-[10px] whitespace-nowrap">30일 판매 없음</span>
                    : o.status && o.status !== "ok" && o.status !== "suspended" && <span className="block"><RgStatusBadge status={o.status} /></span>}
                </td>
                <td className="px-2 py-1 text-left"><RgHealthCell o={o} /></td>
                <td className="px-2 py-1 text-right">
                  {o.inbound ? u(o.inbound, o.qty) : 0}
                  {o.inbound_requested ? <span className="block text-[10px] text-muted-foreground">요청만 {u(o.inbound_requested, o.qty)}</span> : null}
                </td>
                <td className="px-2 py-1 text-left"><RgInboundCell inbounds={o.inbounds} /></td>
                <td className="px-2 py-1 text-right">{u(o.sales_7d, o.qty)}</td>
                <td className="px-2 py-1 text-right">{u(o.sales_30d, o.qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
