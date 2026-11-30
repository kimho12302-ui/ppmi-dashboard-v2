// npm test. 쿠팡 광고·퍼널 업로드 route 의 safeNum·findCol(colIdx) 사본을 src/lib/upload-cells.ts 로 모은 것(2026-12-01)이 예전과 같은 값을 내는지.
import { test } from "node:test";
import assert from "node:assert/strict";
import { safeNum, findCol } from "../../src/lib/upload-cells.ts";

// 예전 두 route 의 식 그대로(둘은 글자까지 같았다)
function oldSafeNum(val) {
  if (val === null || val === undefined || val === "") return 0;
  const s = String(val).replace(/[,₩원\s%]/g, "");
  if (s === "" || s === "-") return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
function oldColIdx(headers, names) {
  for (const n of names) {
    const i = headers.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
}

test("safeNum: 예전 식과 같다", () => {
  for (const v of [null, undefined, "", "-", " - ", "1,234", "₩5,000", "3,000원", "12.5%", " 7 ", 42, 0, -3, "abc", "1e3", Infinity, NaN, true, "1 2"]) {
    const a = safeNum(v), b = oldSafeNum(v);
    if (Number.isNaN(b)) assert.ok(Number.isNaN(a), String(v)); else assert.equal(a, b, String(v));
  }
});

test("findCol: 예전 colIdx·findCol 과 같다", () => {
  const h = ["날짜", "노출수", "클릭수", "노출수"];
  for (const names of [["노출", "노출수"], ["클릭수"], ["없음"], [], ["날짜", "클릭수"]]) assert.equal(findCol(h, names), oldColIdx(h, names));
});
