// 재고 화면 「유통기한」 칸·상세 (2026-12-02 김호 「이번에 입고된 거 유통기한을 재고에서도 볼 수 있게」).
// 규칙(대표 날짜·색·재확인)은 src/lib/inventory-expiry.ts. 여기는 그리기만 한다. 문구를 바꾸면 src/lib/guides/screens/inventory.ts 도 고친다.
//   큰 글자 = 지금 출고분 기준 가장 빠른 날짜(색: 지남·임박 빨강, 6개월 안 주황)
//   회색 보조 = 기존 재고가 먼저 나가는 입고분 「입고분 · 기존 재고 먼저」
//     입고분은 위킵 가용 0 이거나 확인일 다음 날부터 출고가 옛 재고 N개를 넘으면 큰 글자로 올라간다(선입선출, inventory-expiry.ts lotFifo, 2026-12-08)
//   「추정」 점선 배지 = 선입선출 계산으로 올린 큰 날짜(SkuExpiry.promoted = "fifo"). 원장 그대로의 날짜와 구분
//   「재확인」 회색 배지 = 보이는 날짜의 확인일이 30일 넘었거나 없음
// 자리: 아주 넓은 화면(2xl)은 표 맨 끝 칸(ExpiryCell), 그보다 좁은 넓은 화면은 상품명 아래 한 줄(ExpiryInline),
//   휴대폰은 셋째 줄 글자(expiryMobileText). 칸을 늘 두면 1366~1440 화면에서 상품명 칸이 거의 사라진다(2026-12-02 실측 계산).
// 행 전체가 버튼이라 누를 요소는 넣지 않는다. 로트 전부는 마우스 올림(title)과 상세(ExpiryLots)에.
import { EXPIRY_RECHECK_DAYS, expiryToneText, fifoText, lotLine, type SkuExpiry } from "@/lib/inventory-expiry";
import { EXPIRY_TONE, RECHECK_TONE } from "./inventory-ui";

/** 대표 날짜가 선입선출로 올라온 입고분이면 그 이유 「 · 입고분, 옛 재고 13개 출고 끝(12-01~ 출고 15개)」, 아니면 빈 문자열 */
export function primaryFifoNote(e: SkuExpiry): string {
  const p = e.primary;
  return p && p.after_existing && p.fifo?.done ? ` · 입고분, ${fifoText(p)}` : "";
}

/** 마우스 올림: 로트 전부 + 지금 나가는 기존 재고 날짜를 모르는 경우 그 뜻 */
export function expiryTitle(e: SkuExpiry): string {
  const head = e.primary
    ? `지금 출고분 기준 가장 빠른 유통기한 ${e.primary.expiry}${expiryToneText(e) ? ` (${expiryToneText(e)})` : ""}${primaryFifoNote(e)}`
    : "원장에 있는 것은 입고분뿐입니다. 지금 나가는 기존 재고의 유통기한은 모릅니다(선입선출이라 기존 재고가 먼저 나감)";
  const recheck = e.recheck ? ` · 확인일이 ${EXPIRY_RECHECK_DAYS}일 넘었거나 없음: 답하기 전에 다시 확인` : "";
  return [`${head}${recheck}`, ...e.lots.map((l) => `- ${lotLine(l)}`)].join("\n");
}

const toneColor = (e: SkuExpiry) => (e.tone ? EXPIRY_TONE[e.tone].color : undefined);
/** 남은 기간 글자 색: 기본(6개월 넘음)은 흐린 글자, 나머지는 날짜와 같은 색 */
const subColor = (e: SkuExpiry) => (e.tone === "normal" ? "var(--muted-foreground)" : toneColor(e));

/** 선입선출 출고 계산으로 올린 큰 날짜 옆 「추정」(원장 그대로의 날짜와 구분, 12-08 검수 L3). 까닭은 마우스 올림·상세 로트 줄에 */
export function EstimateBadge() {
  return (
    <span className="inline-block px-1 rounded text-[10px] whitespace-nowrap border border-dashed text-muted-foreground"
      title="입고분을 선입선출 출고 계산으로 지금 출고분으로 본 날짜입니다(원장 위치 문구는 아직 「기존 재고 먼저」)">
      추정
    </span>
  );
}

export function RecheckBadge() {
  return (
    <span className="inline-block px-1 rounded text-[10px] whitespace-nowrap border"
      style={{ color: RECHECK_TONE.color, background: RECHECK_TONE.surface, borderColor: RECHECK_TONE.border }}>
      재확인
    </span>
  );
}

/** 2xl 표 칸. 원장에 없으면 「-」 */
export function ExpiryCell({ expiry }: { expiry: SkuExpiry | null | undefined }) {
  if (!expiry) return <span className="text-right text-muted-foreground">-</span>;
  const { primary, incoming } = expiry;
  return (
    <span className="text-right" title={expiryTitle(expiry)}>
      {primary && (
        <>
          <span className="block whitespace-nowrap font-medium" style={{ color: toneColor(expiry) }}>{primary.expiry}</span>
          {expiry.promoted === "fifo" && <span className="block"><EstimateBadge /></span>}
          <span className="block text-[10px] whitespace-nowrap" style={{ color: subColor(expiry) }}>{expiryToneText(expiry)}</span>
        </>
      )}
      {incoming && (
        <span className="block text-[10px] text-muted-foreground whitespace-nowrap">
          {primary ? <span className="block">입고분 {incoming.expiry.slice(2)}</span> : <><span className="block text-xs">{incoming.expiry}</span><span className="block">입고분</span></>}
          <span className="block">기존 재고 먼저</span>
        </span>
      )}
      {expiry.recheck && <span className="block mt-0.5"><RecheckBadge /></span>}
    </span>
  );
}

/** md ~ 2xl 미만: 상품명 아래 한 줄. 원장에 없으면 아무것도 안 그림 */
export function ExpiryInline({ expiry }: { expiry: SkuExpiry | null | undefined }) {
  if (!expiry) return null;
  const { primary, incoming } = expiry;
  return (
    // 자르지 않고 줄을 바꾼다: 1366 화면 상품명 칸(약 120px)에서 잘라 쓰면 남은 기간·「기존 재고 먼저」가 안 보였다(2026-12-02 실측)
    <span className="block text-[11px] leading-tight num" title={expiryTitle(expiry)}>
      <span className="text-muted-foreground">유통기한 </span>
      {primary && (
        <>
          <span className="font-medium whitespace-nowrap" style={{ color: toneColor(expiry) }}>{primary.expiry}</span>
          <span style={{ color: subColor(expiry) }}> {expiryToneText(expiry)}</span>
          {expiry.promoted === "fifo" && <> <EstimateBadge /></>}
        </>
      )}
      {incoming && <span className="text-muted-foreground">{primary ? " · " : ""}입고분 <span className="whitespace-nowrap">{incoming.expiry}</span> · 기존 재고 먼저</span>}
      {expiry.recheck && <> <RecheckBadge /></>}
    </span>
  );
}

/** 휴대폰 셋째 줄에 붙는 조각. 원장에 없으면 빈 문자열 */
export function expiryMobileText(expiry: SkuExpiry | null | undefined): string {
  if (!expiry) return "";
  const parts: string[] = [];
  if (expiry.primary) parts.push(`유통기한 ${expiry.primary.expiry}${expiryToneText(expiry) ? `(${expiryToneText(expiry)})` : ""}${expiry.promoted === "fifo" ? "(추정)" : ""}`);
  if (expiry.incoming) parts.push(`입고분 ${expiry.incoming.expiry}(기존 재고 먼저)`);
  if (expiry.recheck) parts.push("유통기한 재확인");
  return parts.length ? ` · ${parts.join(" · ")}` : "";
}

/** 상세(행을 누르면): 로트 전부 */
export function ExpiryLots({ expiry }: { expiry: SkuExpiry }) {
  return (
    <span className="block">
      {expiry.primary
        ? <>지금 출고분 가장 빠른 날짜 <b className="num" style={{ color: toneColor(expiry) }}>{expiry.primary.expiry}</b> {expiryToneText(expiry)}{expiry.promoted === "fifo" && <> <EstimateBadge /></>}{primaryFifoNote(expiry)}</>
        : <span className="text-muted-foreground">지금 나가는 기존 재고의 유통기한은 모릅니다(선입선출)</span>}
      {expiry.recheck && <> <RecheckBadge /></>}
      {expiry.lots.map((l, i) => (
        <span key={i} className="block text-muted-foreground">{lotLine(l)}</span>
      ))}
    </span>
  );
}
