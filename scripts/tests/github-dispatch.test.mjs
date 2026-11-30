// npm test. watchdog triggerWorkflow·triggerSheetSync 가 같이 쓰는 dispatchWorkflow(2026-12-01 중복 정리)가 예전과 같은 요청을 만드는지.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatchWorkflow, triggerSheetSync } from "../../src/lib/github-dispatch.ts";

const URL_OF = (wf) => `https://api.github.com/repos/kimho12302-ui/marketing-dashboard/actions/workflows/${wf}/dispatches`;
const HEADERS = (token) => ({
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "Content-Type": "application/json",
});

async function capture(fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(null, { status: 204 }); };
  try { await fn(); } finally { globalThis.fetch = real; }
  return calls;
}

test("dispatchWorkflow: 예전 watchdog triggerWorkflow 요청과 같다(inputs 있음·없음)", async () => {
  const calls = await capture(async () => {
    await dispatchWorkflow("tok", "daily-sync.yml", { start_date: "2026-11-29", end_date: "2026-11-29" });
    await dispatchWorkflow("tok", "daily-sync.yml");
  });
  assert.equal(calls[0].url, URL_OF("daily-sync.yml"));
  assert.deepEqual(calls[0].init, { method: "POST", headers: HEADERS("tok"), body: JSON.stringify({ ref: "master", inputs: { start_date: "2026-11-29", end_date: "2026-11-29" } }) });
  assert.deepEqual(calls[1].init, { method: "POST", headers: HEADERS("tok"), body: JSON.stringify({ ref: "master" }) });
});

test("triggerSheetSync: 예전 요청(sheet-sync.yml, end_date 기본 = start_date, 5초 제한)과 같다", async () => {
  const prev = process.env.GH_DISPATCH_TOKEN;
  process.env.GH_DISPATCH_TOKEN = "tok";
  try {
    let ok;
    const calls = await capture(async () => { ok = await triggerSheetSync("2026-11-29"); });
    assert.equal(ok, true);
    assert.equal(calls[0].url, URL_OF("sheet-sync.yml"));
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(calls[0].init.headers, HEADERS("tok"));
    assert.equal(calls[0].init.body, JSON.stringify({ ref: "master", inputs: { start_date: "2026-11-29", end_date: "2026-11-29" } }));
    assert.ok(calls[0].init.signal instanceof AbortSignal);
  } finally {
    if (prev === undefined) delete process.env.GH_DISPATCH_TOKEN; else process.env.GH_DISPATCH_TOKEN = prev;
  }
});
