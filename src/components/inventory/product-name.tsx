// 재고 표의 상품명 (2026-12-03 김호 「상품명이 잘려 어느 상품인지 모른다」).
// 같은 이름에 100g · 7kg · (미디움) 12kg 처럼 용량만 다른 SKU 가 여럿이라, 끝의 용량·구분 토막(src/lib/inventory.ts splitSizeTail)은
// 줄임 밖에 두고 진하게 보인다. 앞 이름만 두 줄까지 줄바꿈하고 넘치면 줄이며, 마우스를 올리면 전체 이름이 나온다.
//   - sub 를 주면(재고 표): 앞 이름 두 줄 + 아래 회색 줄 맨 앞에 용량. 1366 폭에서 이름 칸이 좁아 옆에 붙이면 앞 이름이 거의 안 보인다
//   - sub 가 없으면(쿠팡 옵션별 표): 앞 이름 옆에 용량
import type { ReactNode } from "react";
import { splitSizeTail } from "@/lib/inventory";

const HEAD = "min-w-0 line-clamp-2 break-keep [overflow-wrap:anywhere]";
const TAIL = "shrink-0 whitespace-nowrap font-semibold text-foreground";

export function ProductName({ name, full, sub, className = "" }: { name: string; full?: string; sub?: ReactNode; className?: string }) {
  const { head, tail } = splitSizeTail(name);
  if (sub === undefined) {
    return (
      <span className={`flex items-baseline gap-1 min-w-0 ${className}`} title={full ?? name}>
        <span className={HEAD}>{head}</span>
        {tail && <b data-size-tail className={TAIL}>{tail}</b>}
      </span>
    );
  }
  return (
    <span className={`block min-w-0 ${className}`} title={full ?? name}>
      <span className={`block text-sm leading-snug ${HEAD}`}>{head}</span>
      <span className="flex items-baseline gap-1 min-w-0 text-[11px] text-muted-foreground">
        {tail && <b data-size-tail className={`text-xs ${TAIL}`}>{tail}</b>}
        {tail && sub ? <span aria-hidden>·</span> : null}
        <span className="truncate">{sub}</span>
      </span>
    </span>
  );
}
