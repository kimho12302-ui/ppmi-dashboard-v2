// 가이드 투어 「화면을 불러오는 중」 판단 (2026-12-08, 재고 「시트처럼」 보기 검수 M4).
// 화면 요소를 짚는 단계 중 지금 보이는 것이 절반 미만이면 아직 그리는 중으로 본다.
// 한 보기에서만 있는 요소(TourStep.optional)는 세지 않는다: 보기를 바꾸면 그 단계들이 통째로 없어
// 다 그린 화면도 「불러오는 중」으로 10초를 기다리던 것. components/guide/guide-tour.tsx 가 쓴다.
import type { TourStep } from "./types";

export function tourStillLoading(steps: readonly TourStep[], isShown: (target: string) => boolean): boolean {
  const targets = steps.filter((s) => s.target !== "" && !s.optional);
  if (targets.length === 0) return false;
  const seen = targets.filter((s) => isShown(s.target)).length;
  return seen * 2 < targets.length;
}
