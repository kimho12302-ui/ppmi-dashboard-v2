// 엑셀 업로드 API(쿠팡 광고·쿠팡 퍼널)가 같이 쓰는 칸 읽기 도우미(2026-12-01 중복 정리: 두 route 에 같은 사본이 있었다).
// xlsx 를 import 하지 않는다. 시험: scripts/tests/upload-cells.test.mjs

/** 칸 값 → 숫자. 비었거나 "-" 면 0, 쉼표·₩·원·공백·% 는 떼고 읽는다. 숫자가 아니면 NaN(호출하는 쪽이 오류로 센다) */
export function safeNum(val: unknown): number {
  if (val === null || val === undefined || val === "") return 0;
  const s = String(val).replace(/[,₩원\s%]/g, "");
  if (s === "" || s === "-") return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** 머리글 줄에서 names 중 처음 맞는 이름의 열 번호. 없으면 -1 */
export function findCol(headers: string[], names: string[]): number {
  for (const name of names) {
    const i = headers.indexOf(name);
    if (i >= 0) return i;
  }
  return -1;
}
