"use client";

// 자동 판매입력 카드에서 날짜를 펼치면 보이는 「판매현황 집계」 (2026-11-30 김호 요청).
// 위: 상품별 매출(막대, 아래 축 원)·수량(선, 위 축 개) 그래프. 아래: 슬랙 「판매현황 집계」 이미지와 같은 표.
// 데이터: GET /api/sales-entry?date= 의 run.summary(볼트 sales_report.py summarize 와 같은 모양). 줄(lines)은 쓰지 않는다.
// 계산(품목 합치기·배송비 빼기·정렬·축 범위)은 src/lib/sales-entry-report.ts(테스트 있음).
// 2026-11-30 「이미지로 저장」(김호 요청, 슬랙 올리기용): 화면과 따로 폭 1200px 라이트 색 복사본을 화면 밖에 그려
//   html-to-image 로 PNG 한 장(제목·날짜 + 그래프 + 표 전체)을 만든다. 브라우저 안에서만 만들고 서버는 안 거친다.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine, type BarShapeProps } from "recharts";
import { freshFetch } from "@/lib/fresh-fetch";
import { DeferredResponsiveContainer } from "@/components/deferred-chart";
import {
  HoverBar, gridPropsH, tooltipProps, xAxisProps, yAxisProps, activeDotProps, LINE_DOT, BAR_RADIUS_H, TIP_CARD, AXIS_FONT,
} from "@/components/charts/chart-style";
import {
  alignedDomains, axisTicks, parseSummary, productTotals, reportTotals, shortLabel, type ProductPoint, type ReportSummary,
} from "@/lib/sales-entry-report";

/** 매출 = 다른 화면 매출 막대와 같은 파랑(store-detail-chart), 수량 = 주황(src/lib/types.ts 팔레트 ironpet 색) */
const REVENUE_COLOR = "#2563eb";
const QTY_COLOR = "#ea580c";
/** 품목 이름 축 폭(px): 그래프 폭의 32%, 120~300 사이. 넓은 화면에서는 이름을 덜 줄인다 */
const nameAxisWidth = (chartW: number) => Math.round(Math.min(300, Math.max(120, chartW * 0.32)));
/** 축 폭에 들어가는 글자 폭(한글 1 단위 ≈ AXIS_FONT px) */
const nameUnits = (axisW: number) => Math.floor((axisW - 8) / AXIS_FONT);
const ROW_H = 26;
/** 이미지 폭(px). 화면이 좁아도 데스크톱 폭으로 만든다 */
const CAPTURE_W = 1200;
const CAPTURE_PAD = 32;
/** 크롬 캔버스 한 변 한도(약 16,384px)를 넘지 않게 배율을 줄인다 */
const CANVAS_MAX = 16000;
const CAPTURE_TIMEOUT_MS = 10000;

type DetailState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "empty" }
  | { kind: "ok"; summary: ReportSummary };

const won = (n: number) => Math.round(n).toLocaleString("ko-KR");
const manWon = (v: number) => (Math.abs(v) >= 10000 ? `${Math.round(v / 10000).toLocaleString("ko-KR")}만` : won(v));

export function SalesEntryReport({ date, fresh }: { date: string; fresh: boolean }) {
  const [state, setState] = useState<DetailState>({ kind: "loading" });

  useEffect(() => {
    // 다른 날짜로 바로 바꾸면 앞 요청은 버린다
    const ac = new AbortController();
    setState({ kind: "loading" });
    const url = `/api/sales-entry?date=${date}`;
    (fresh ? freshFetch(url, { signal: ac.signal }) : fetch(url, { signal: ac.signal }))
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (ac.signal.aborted) return;
        if (d.setupNeeded) return setState({ kind: "error", message: d.message || "표 없음, SQL 실행 필요" });
        if (!r.ok) return setState({ kind: "error", message: d.message || d.error || `HTTP ${r.status}` });
        const summary = parseSummary(d.run?.summary);
        setState(summary ? { kind: "ok", summary } : { kind: "empty" });
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        setState({ kind: "error", message: e instanceof Error ? e.message : String(e) });
      });
    return () => ac.abort();
  }, [date, fresh]);

  if (state.kind === "loading") return <p className="text-xs text-muted-foreground">판매현황을 불러오는 중...</p>;
  if (state.kind === "error") {
    return (
      <p className="text-xs rounded px-3 py-2" style={{ background: "var(--sig-danger-surface)", color: "var(--sig-danger)" }}>
        판매현황을 불러오지 못했습니다: {state.message}
      </p>
    );
  }
  if (state.kind === "empty") return <p className="text-xs text-muted-foreground">표 정보 없음 (이 날 보관분에는 판매현황 집계가 들어 있지 않습니다)</p>;
  return (
    <div className="space-y-3">
      <SaveImageButton date={date} summary={state.summary} />
      <ProductChart summary={state.summary} />
      <ReportTable summary={state.summary} />
    </div>
  );
}

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "error"; message: string };

/** 다음 화면 그리기까지 기다린다 */
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** 복사본의 그래프가 다 그려질 때까지(막대·선이 생길 때까지) 기다린다. 품목이 없는 날은 그래프가 없으니 바로 */
async function waitForChart(node: HTMLElement, products: number) {
  const deadline = Date.now() + CAPTURE_TIMEOUT_MS;
  for (;;) {
    const bars = node.querySelectorAll(".recharts-bar-rectangle").length;
    // recharts 는 점이 1개면 선(곡선)을 안 그린다. 품목 1개인 날은 막대만 보고 넘어간다
    const line = products < 2 || node.querySelector(".recharts-line-curve");
    if (products === 0 || (bars > 0 && line)) return;
    if (Date.now() > deadline) throw new Error("그래프가 그려지지 않았습니다");
    await nextFrame();
  }
}

/** 「이미지로 저장」: 누르면 복사본을 화면 밖에 그리고, 다 그려지면 PNG 로 받은 뒤 복사본을 치운다 */
function SaveImageButton({ date, summary }: { date: string; summary: ReportSummary }) {
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const nodeRef = useRef<HTMLDivElement>(null);
  const products = useMemo(() => productTotals(summary).length, [summary]);

  const busyRef = useRef(false);
  const capture = useCallback(async () => {
    // 저장 중에 date·품목 수가 바뀌거나 StrictMode 로 effect 가 두 번 돌아도 한 번만 받는다
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      // 복사본이 붙을 때까지
      for (let i = 0; i < 10 && !nodeRef.current; i++) await nextFrame();
      const node = nodeRef.current;
      if (!node) throw new Error("이미지 영역을 만들지 못했습니다");
      await document.fonts.ready;
      await waitForChart(node, products);
      await nextFrame();
      const { toBlob } = await import("html-to-image");
      const w = node.offsetWidth;
      const h = node.offsetHeight;
      const pixelRatio = Math.max(1, Math.min(2, CANVAS_MAX / Math.max(w, h)));
      const blob = await toBlob(node, { backgroundColor: "#ffffff", pixelRatio, width: w, height: h, cacheBust: true });
      if (!blob) throw new Error("이미지를 만들지 못했습니다");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `판매현황집계_${date}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSave({ kind: "idle" });
    } catch (e) {
      setSave({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    } finally {
      busyRef.current = false;
    }
  }, [date, products]);

  useEffect(() => {
    if (save.kind === "saving") void capture();
  }, [save.kind, capture]);

  return (
    <div className="flex items-center justify-end gap-2 flex-wrap">
      {save.kind === "error" && (
        <span className="text-xs" style={{ color: "var(--sig-danger)" }}>이미지 저장 실패: {save.message}</span>
      )}
      <button type="button" disabled={save.kind === "saving"}
        onClick={() => setSave({ kind: "saving" })}
        className="text-xs px-2.5 py-1 rounded border border-border hover:bg-muted disabled:opacity-60">
        {save.kind === "saving" ? "저장 중..." : "이미지로 저장"}
      </button>
      {save.kind === "saving" && createPortal(
        // 바깥 상자만 화면 밖으로. 찍는 것은 안쪽(보통 배치)이라 복제본이 화면 밖에 그려지지 않는다
        <div aria-hidden style={{ position: "fixed", left: -100000, top: 0, pointerEvents: "none" }}>
          <div ref={nodeRef} className="capture-light" style={{ width: CAPTURE_W, padding: CAPTURE_PAD }}>
            <div className="mb-4">
              <div className="text-xl font-bold">판매현황 집계</div>
              <div className="text-sm text-muted-foreground mt-0.5">{date}</div>
            </div>
            <div className="space-y-4">
              <ProductChart summary={summary} fixedWidth={CAPTURE_W - CAPTURE_PAD * 2} />
              <ReportTable summary={summary} capture />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** 품목 이름 눈금: 가운데를 줄이고, 마우스를 올리면 전체 이름 */
function NameTick(props: { x?: number; y?: number; payload?: { value?: string }; units: number }) {
  const { x = 0, y = 0 } = props;
  const name = String(props.payload?.value ?? "");
  return (
    <text x={x} y={y} dy="0.35em" textAnchor="end" fontSize={AXIS_FONT} fill="var(--chart-tick)">
      <title>{name}</title>
      {shortLabel(name, props.units)}
    </text>
  );
}

/** 마이너스 막대(취소)는 0 쪽이 아닌 왼쪽 끝을 둥글게 */
function SignedBar(props: BarShapeProps) {
  const w = (props as unknown as { width?: number }).width ?? 0;
  return <HoverBar {...props} radius={w < 0 ? [4, 0, 0, 4] : BAR_RADIUS_H} />;
}

/** fixedWidth: 이미지 저장용. 크기를 정해 바로 그린다(늦게 그리기·마우스 말풍선 없음) */
function ProductChart({ summary, fixedWidth }: { summary: ReportSummary; fixedWidth?: number }) {
  const points = useMemo(() => productTotals(summary), [summary]);
  const domains = useMemo(() => alignedDomains(points), [points]);
  // 그래프 폭을 재서 이름 축 폭을 정한다
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [points.length]);
  const axisW = nameAxisWidth(fixedWidth ?? boxW);
  if (!points.length) return <p className="text-xs text-muted-foreground">그래프로 그릴 상품이 없습니다(배송비만 있는 날).</p>;
  const hasNegative = points.some((p) => p.revenue < 0 || p.qty < 0);
  const height = points.length * ROW_H + 56;
  return (
    <div>
      <div className="flex items-center gap-3 text-[11px] text-muted-foreground mb-1 flex-wrap">
        <span className="font-medium text-foreground">상품별 매출·수량</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: REVENUE_COLOR }} />매출 (아래 축, 원)</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block w-3 h-0.5" style={{ background: QTY_COLOR }} />수량 (위 축, 개)</span>
        <span>배송비 제외 · 판매몰 합산 · {points.length}품목</span>
      </div>
      {/* w-0 min-w-full: 표 칸 안에서 그래프 폭이 표를 밀어 키우지 않게 */}
      <div ref={boxRef} className={fixedWidth ? undefined : "w-0 min-w-full"}>
        <ChartBox fixedWidth={fixedWidth} height={height}>
          <ComposedChart data={points} layout="vertical" margin={{ top: 4, right: 12, left: 0, bottom: 0 }}
            {...(fixedWidth ? { width: fixedWidth, height } : {})}>
            <CartesianGrid {...gridPropsH} />
            <XAxis {...xAxisProps} xAxisId="r" type="number" orientation="bottom" domain={domains.revenue}
              allowDataOverflow ticks={axisTicks(domains.revenue)} interval={0} tickFormatter={manWon} />
            <XAxis {...xAxisProps} xAxisId="q" type="number" orientation="top" domain={domains.qty}
              allowDataOverflow ticks={axisTicks(domains.qty, 4, true)} interval={0} axisLine={false} />
            <YAxis {...yAxisProps} type="category" dataKey="name" width={axisW} interval={0} tick={<NameTick units={nameUnits(axisW)} />} />
            {hasNegative && <ReferenceLine xAxisId="r" x={0} stroke="var(--chart-dim)" />}
            {!fixedWidth && <Tooltip {...tooltipProps({ kind: "bar-h", pill: false })}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const p = payload[0].payload as ProductPoint;
                return (
                  <div className={TIP_CARD}>
                    <div className="font-semibold text-[11.5px] mb-1">{p.name}</div>
                    <div className="text-[11px] text-muted-foreground mb-1">{p.malls.join(" · ")}</div>
                    <div className="flex justify-between gap-4"><span style={{ color: REVENUE_COLOR }}>매출</span><span className="font-bold chart-num">{won(p.revenue)}원</span></div>
                    <div className="flex justify-between gap-4"><span style={{ color: QTY_COLOR }}>수량</span><span className="font-bold chart-num">{won(p.qty)}개</span></div>
                  </div>
                );
              }} />}
            <Bar xAxisId="r" dataKey="revenue" name="매출" fill={REVENUE_COLOR} barSize={14}
              shape={SignedBar} isAnimationActive={false} />
            <Line xAxisId="q" dataKey="qty" name="수량" stroke={QTY_COLOR} strokeWidth={1.75} type="linear"
              dot={{ ...LINE_DOT, stroke: QTY_COLOR }} {...activeDotProps} isAnimationActive={false} />
          </ComposedChart>
        </ChartBox>
      </div>
    </div>
  );
}

/** 화면에서는 폭에 맞춰 늦게 그리고, 이미지용(fixedWidth)은 그대로 둔다 */
function ChartBox({ fixedWidth, height, children }: { fixedWidth?: number; height: number; children: React.ReactElement }) {
  if (fixedWidth) return children;
  return <DeferredResponsiveContainer width="100%" height={height}>{children}</DeferredResponsiveContainer>;
}

/** 슬랙 「판매현황 집계」 이미지와 같은 표. 순서는 summary.groups 그대로, 소계·총합계는 다시 세지 않는다 */
/** capture: 이미지 저장용. 가로 스크롤 상자 없이 표 전체를 그린다 */
function ReportTable({ summary, capture = false }: { summary: ReportSummary; capture?: boolean }) {
  const totals = reportTotals(summary);
  const cell = "py-1 px-2 border border-border/60";
  return (
    <div className={capture ? undefined : "overflow-x-auto"}>
      <table className="text-xs border-collapse w-full min-w-[480px]">
        <thead>
          <tr className="bg-muted/60">
            <th className={`${cell} text-center font-medium`}>거래처별</th>
            <th className={`${cell} text-center font-medium`}>품목별</th>
            <th className={`${cell} text-center font-medium w-16`}>수량</th>
            <th className={`${cell} text-center font-medium w-28`}>합계</th>
          </tr>
        </thead>
        <tbody className="num">
          {summary.groups.map((g, gi) => (
            <Fragment key={`${gi}-${g.mall}`}>
              {g.lines.map((l, li) => (
                <tr key={li}>
                  <td className={`${cell} font-sans whitespace-nowrap`}>{g.mall}</td>
                  <td className={`${cell} font-sans`}>{l.name}</td>
                  <td className={`${cell} text-right`}>{won(l.qty)}</td>
                  <td className={`${cell} text-right whitespace-nowrap`}>{won(l.sum)}</td>
                </tr>
              ))}
              <tr className="bg-muted/40 font-semibold">
                <td className={`${cell} font-sans text-center`} colSpan={2}>{g.mall} 계</td>
                <td className={`${cell} text-right`}>{won(g.qty)}</td>
                <td className={`${cell} text-right whitespace-nowrap`}>{won(g.sum)}</td>
              </tr>
            </Fragment>
          ))}
          <tr className="font-bold" style={{ background: `color-mix(in srgb, ${REVENUE_COLOR} 12%, transparent)` }}>
            <td className={`${cell} font-sans text-center`} colSpan={2}>총합계</td>
            <td className={`${cell} text-right`}>{won(totals.qty)}</td>
            <td className={`${cell} text-right whitespace-nowrap`}>{won(totals.sum)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
