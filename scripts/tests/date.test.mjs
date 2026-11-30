// npm test. KST 날짜 도우미(src/lib/date.ts)가 예전에 화면·API 마다 직접 쓰던 계산과 같은 값을 내는지 고정한다(2026-12-01 중복 정리).
// 예전 식은 그대로 옮겨 적은 것이다. 같은 입력·같은 「지금」에서 결과가 한 글자도 다르면 안 된다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { KST_OFFSET_MS, kstDate, kstNow, kstIso, kstDayOf, kstDayStartIso, kstMonthDayTime } from "../../src/lib/date.ts";

// KST 자정 앞뒤·UTC 자정 앞뒤·월말·연말·윤일을 고른다
const NOWS = [
  "2026-12-01T00:15:00.000Z", "2026-11-30T14:59:59.999Z", "2026-11-30T15:00:00.000Z", "2026-11-30T23:59:59.999Z",
  "2026-12-31T15:00:00.000Z", "2026-12-31T14:59:59.000Z", "2028-02-28T15:30:00.000Z", "2026-03-01T00:00:00.000Z",
].map((s) => Date.parse(s));

function withNow(ms, fn) {
  const real = Date.now;
  Date.now = () => ms;
  try {
    return fn();
  } finally {
    Date.now = real;
  }
}

test("상수: 예전 매직넘버 32400000·9*3600*1000·9*60*60*1000 과 같다", () => {
  assert.equal(KST_OFFSET_MS, 32400000);
  assert.equal(KST_OFFSET_MS, 9 * 3600 * 1000);
  assert.equal(KST_OFFSET_MS, 9 * 60 * 60 * 1000);
});

test("kstDate·kstNow: watchdog·settings·upload-tab·daily-input-cards·research-board·data-freshness·missing-dates·cron-daily-report 의 예전 식과 같다", () => {
  for (const now of NOWS) {
    withNow(now, () => {
      assert.equal(kstDate(), new Date(Date.now() + 32400000).toISOString().slice(0, 10));
      assert.equal(kstDate(), new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10));
      assert.equal(kstDate(), new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10));
      assert.equal(kstDate(-1), new Date(Date.now() + 32400000 - 86400000).toISOString().slice(0, 10));
      assert.equal(kstDate(-8), new Date(Date.now() + 32400000 - 8 * 86400000).toISOString().slice(0, 10));
      assert.equal(kstNow().getTime(), new Date(Date.now() + 9 * 60 * 60 * 1000).getTime());
      assert.equal(kstNow().getTime(), new Date(Date.now() + 32400000).getTime());
    });
  }
});

const ISOS = [
  "2026-11-30T14:59:59.999Z", "2026-11-30T15:00:00Z", "2026-12-01T09:15:00+09:00", "2026-12-01T00:00:00.000+00:00",
  "2026-12-31T23:30:00Z", "2028-02-29T10:00:00Z", "2026-11-26T07:19:42.123456+00:00",
];

test("kstIso·kstDayOf: 시각 문자열·밀리초·Date 를 받아 예전 식과 같다(sa-changes·sa-change-log·sa-balancelab·inventory·data-freshness·sales-entry·리뷰/CS)", () => {
  for (const iso of ISOS) {
    const t = Date.parse(iso);
    assert.equal(kstDayOf(iso), new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 10));
    assert.equal(kstIso(iso).replace("T", " ").slice(0, 16), new Date(Date.parse(iso) + 9 * 3600_000).toISOString().replace("T", " ").slice(0, 16));
    assert.equal(kstIso(new Date(iso)), new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString());
    assert.equal(kstIso(t).slice(5, 16).replace("T", " "), new Date(t + 9 * 3600 * 1000).toISOString().slice(5, 16).replace("T", " "));
    assert.equal(kstIso(t).slice(0, 19).replace("T", " "), new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " "));
  }
  for (const now of NOWS) {
    withNow(now, () => {
      assert.equal(kstIso(Date.now()).slice(0, 16).replace("T", " "), new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace("T", " "));
    });
  }
});

test("kstIso: 잘못된 시각이면 예전 식처럼 RangeError", () => {
  assert.throws(() => new Date(NaN + 9 * 3600 * 1000).toISOString(), RangeError);
  assert.throws(() => kstIso("not a date"), RangeError);
  assert.throws(() => kstIso(NaN), RangeError);
});

test("kstDayStartIso: 리뷰/CS 의 예전 식(자체 KST_MS)과 같다", () => {
  const KST_MS = 9 * 3600 * 1000;
  const DAY_MS = 24 * 3600 * 1000;
  const old = (nowMs, offsetDays = 0) => {
    const kstMidnight = Math.floor((nowMs + KST_MS) / DAY_MS) * DAY_MS;
    return new Date(kstMidnight - KST_MS + offsetDays * DAY_MS).toISOString();
  };
  for (const now of NOWS) for (const off of [-1, 0, 1, -14]) assert.equal(kstDayStartIso(now, off), old(now, off));
});

test("kstMonthDayTime: review-cs-ask kstShort·sales-entry-card sentAt·sales-match-editor stamp 의 예전 식과 같다(2026-12-01 중복 정리)", () => {
  // 예전 식 그대로(못 읽으면 앞 둘은 "-", stamp 는 "")
  const oldKstShort = (iso) => {
    const t = Date.parse(iso ?? "");
    if (Number.isNaN(t)) return "-";
    return new Date(t + 9 * 3600 * 1000).toISOString().slice(5, 16).replace("T", " ");
  };
  const oldStamp = (iso) => {
    const t = Date.parse(iso ?? "");
    return Number.isNaN(t) ? "" : new Date(t + 9 * 3600 * 1000).toISOString().slice(5, 16).replace("T", " ");
  };
  for (const iso of [...ISOS, null, undefined, "", "not a date", "2026-13-40T00:00:00Z"]) {
    assert.equal(kstMonthDayTime(iso), oldKstShort(iso), String(iso));
    assert.equal(kstMonthDayTime(iso, ""), oldStamp(iso), String(iso));
  }
  assert.equal(kstMonthDayTime("2026-12-01T00:15:00+00:00"), "12-01 09:15");
  assert.equal(kstMonthDayTime(null), "-");
  assert.equal(kstMonthDayTime(null, ""), "");
});

test("date.ts 는 resolve 보조 없이 plain node 로 읽힌다(크론 scripts/lib/ig-shared.mjs·integrity-test·verify-summary-rpc 가 직접 import)", () => {
  // date.ts 에 확장자 없는 import 가 생기면 작업 스케줄러의 공구 수집기·DM 워커가 바로 죽는다. 여기서 먼저 걸린다.
  const url = new URL("../../src/lib/date.ts", import.meta.url).href;
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(url)}); console.log(m.kstDate());`], { encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim(), /^\d{4}-\d{2}-\d{2}$/);
});

test("isRealDate: sales-entry-core·sales-entry-file-core 의 예전 사본과 같다(2026-12-01 중복 정리)", async () => {
  const { isRealDate } = await import("../../src/lib/date.ts");
  const old = (s) => {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  };
  const cases = ["2026-02-28", "2026-02-29", "2028-02-29", "2026-02-31", "2026-13-01", "2026-00-10", "2026-12-31", "2026-2-1",
    "20261201", "2026-12-01T00:00:00Z", "", null, undefined, 20261201, "0050-01-01", "0000-01-01", "9999-12-31"];
  for (const c of cases) assert.equal(isRealDate(c), old(c), String(c));
  // 재고·위킵 쪽 isRealDate(ISO 왕복식)는 0000~0099 년만 답이 다르다. 그래서 합치지 않았다(실제 날짜에선 같음)
  const { isRealDate: invIsRealDate } = await import("../../src/lib/inventory.ts");
  assert.equal(isRealDate("0050-01-01"), false);
  assert.equal(invIsRealDate("0050-01-01"), true);
  for (const c of cases.filter((x) => typeof x !== "string" || !/^00\d\d-/.test(x))) assert.equal(isRealDate(c), invIsRealDate(c), String(c));
});

test("prevPeriod: /api/ads·dashboard·insights·channel-groups 의 예전 직전 기간 계산과 같다", async () => {
  const { prevPeriod } = await import("../../src/lib/date.ts");
  // 예전 식 두 가지(dashboard·insights·channel-groups 형, ads 형)
  const oldA = (from, to) => {
    const f = new Date(from), t = new Date(to);
    const diff = t.getTime() - f.getTime();
    return { prevFrom: new Date(f.getTime() - diff - 86400000).toISOString().slice(0, 10), prevTo: new Date(f.getTime() - 86400000).toISOString().slice(0, 10) };
  };
  const oldAds = (from, to) => {
    const f = new Date(from), t = new Date(to);
    const diffMs = t.getTime() - f.getTime();
    const prevTo = new Date(f.getTime() - 86400000);
    const prevFrom = new Date(prevTo.getTime() - diffMs);
    return { prevFrom: prevFrom.toISOString().slice(0, 10), prevTo: prevTo.toISOString().slice(0, 10) };
  };
  const pairs = [["2026-11-01", "2026-11-30"], ["2026-12-01", "2026-12-01"], ["2026-03-01", "2026-03-31"], ["2028-03-01", "2028-03-07"],
    ["2026-01-01", "2026-12-31"], ["2026-11-30", "2026-11-01"]];
  for (const [f, t] of pairs) {
    assert.deepEqual(prevPeriod(f, t), oldA(f, t), `${f}~${t}`);
    assert.deepEqual(prevPeriod(f, t), oldAds(f, t), `${f}~${t}`);
  }
  assert.deepEqual(prevPeriod("2026-11-01", "2026-11-30"), { prevFrom: "2026-10-02", prevTo: "2026-10-31" });
  assert.throws(() => prevPeriod("", "2026-11-30"), RangeError);
  assert.throws(() => oldA("", "2026-11-30"), RangeError);
});
