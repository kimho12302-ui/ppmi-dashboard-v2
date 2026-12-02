// 재고 화면 「유통기한」 칸·상세 (2026-12-02 김호 「이번에 입고된 거 유통기한을 재고에서도 볼 수 있게」).
// 규칙(대표 날짜·색·재확인)은 src/lib/inventory-expiry.ts. 여기는 그리기만 한다. 문구를 바꾸면 src/lib/guides/screens/inventory.ts 도 고친다.
//   큰 글자 = 지금 출고분 기준 가장 빠른 날짜(색: 지남·임박 빨강, 6개월 안 주황)
//   회색 보조 = 기존 재고가 먼저 나가는 입고분 「입고분 · 기존 재고 먼저」
//   「재확인」 회색 배지 = 보이는 날짜의 확인일이 30일 넘었거나 없음
// 행 전체가 버튼이라 누를 요소는 넣지 않는다. 로트 전부는 마우스 올림(title)과 상세(ExpiryLots)에.
import { EXPIRY_RECHECK_DAYS, expiryToneText, lotLine, type SkuExpiry } from "@/lib/inventory-expiry";
import { EXPIRY_TONE, RECHECK_TONE } from "./inventory-ui";

/** 마우스 올림: 로트 전부 + 지금 나가는 기존 재고 날짜를 모르는 경우 그 뜻 */
export function expiryTitle(e: SkuExpiry): string {
  const head = e.primary
    ? `지금 출고분 기준 가장 빠른 유통기한 ${e.primary.expiry}${expiryToneText(e) ? ` (${expiryToneText(e)})` : ""}`
    : "원장에 있는 것은 입고분뿐입니다. 지금 나가는 기존 재고의 유통기한은 모릅니다(선입선출이라 기존 재고가 먼저 나감)";
  const recheck = e.recheck ? ` · 확인일이 ${EXPIRY_RECHECK_DAYS}일 넘었거나 없음: 답하기 전에 다시 확인` : "";
  return [`${head}${recheck}`, ...e.lots.map((l) => `- ${lotLine(l)}`)].join("\n");
}

function RecheckBadge() {
  return (
    <span className="inline-block mt-0.5 px-1 rounded text-[10px] whitespace-nowrap border"
      style={{ color: RECHECK_TONE.color, background: RECHECK_TONE.surface, borderColor: RECHECK_TONE.border }}>
      재확인
    </span>
  );
}

/** 넓은 화면 표 칸. 원장에 없으면 「-」 */
export function ExpiryCell({ expiry }: { expiry: SkuExpiry | null | undefined }) {
  if (!expiry) return <span className="text-right text-muted-foreground">-</span>;
  const { primary, incoming } = expiry;
  const tone = expiry.tone ? EXPIRY_TONE[expiry.tone] : null;
  return (
    <span className="text-right" title={expiryTitle(expiry)}>
      {primary ? (
        <>
          <span className="block whitespace-nowrap font-medium" style={tone ? { color: tone.color } : undefined}>{primary.expiry}</span>
          <span className="block text-[10px] whitespace-nowrap" style={expiry.tone === "normal" ? { color: "var(--muted-foreground)" } : tone ? { color: tone.color } : undefined}>
            {expiryToneText(expiry)}
          </span>
        </>
      ) : null}
      {incoming && (
        <span className="block text-[10px] text-muted-foreground">
          {primary ? <span className="whitespace-nowrap">입고분 {incoming.expiry}</span> : <span className="block whitespace-nowrap text-xs">{incoming.expiry}</span>}
          <span className="block whitespace-nowrap">{primary ? "기존 재고 먼저" : "입고분 · 기존 재고 먼저"}</span>
        </span>
      )}
      {expiry.recheck && <RecheckBadge />}
    </span>
  );
}

/** 휴대폰 셋째 줄에 붙는 조각. 원장에 없으면 빈 문자열 */
export function expiryMobileText(expiry: SkuExpiry | null | undefined): string {
  if (!expiry) return "";
  const parts: string[] = [];
  if (expiry.primary) parts.push(`유통기한 ${expiry.primary.expiry}${expiryToneText(expiry) ? `(${expiryToneText(expiry)})` : ""}`);
  if (expiry.incoming) parts.push(`입고분 ${expiry.incoming.expiry}(기존 재고 먼저)`);
  if (expiry.recheck) parts.push("유통기한 재확인");
  return parts.length ? ` · ${parts.join(" · ")}` : "";
}

/** 상세(행을 누르면): 로트 전부 */
export function ExpiryLots({ expiry }: { expiry: SkuExpiry }) {
  const tone = expiry.tone ? EXPIRY_TONE[expiry.tone] : null;
  return (
    <span className="block">
      {expiry.primary
        ? <>지금 출고분 가장 빠른 날짜 <b className="num" style={tone ? { color: tone.color } : undefined}>{expiry.primary.expiry}</b> {expiryToneText(expiry)}</>
        : <span className="text-muted-foreground">지금 나가는 기존 재고의 유통기한은 모릅니다(선입선출)</span>}
      {expiry.recheck && <> <RecheckBadge /></>}
      {expiry.lots.map((l, i) => (
        <span key={i} className="block text-muted-foreground">{lotLine(l)}</span>
      ))}
    </span>
  );
}
