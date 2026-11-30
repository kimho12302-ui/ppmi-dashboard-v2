// npm test. use-data-status·use-dashboard-health 의 모듈 캐시 코드를 src/hooks/shared-fetch.ts 로 모은 것(2026-12-01)이
// 예전과 같은 요청을 내는지 fetch 를 가로채 고정한다. (훅 useSharedFetch 는 React 렌더가 필요해 여기서 시험하지 않는다)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSharedFetch } from "../../src/hooks/shared-fetch.ts";

function stubFetch(responses) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    const r = responses.shift() ?? { status: 200, body: { n: calls.length } };
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status });
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test("캐시: 한 번 받으면 다시 부르지 않고, force 면 새로 받는다(data-status 는 옵션 없이)", async () => {
  const s = stubFetch([{ status: 200, body: { v: 1 } }, { status: 200, body: { v: 2 } }]);
  try {
    const store = createSharedFetch("/api/data-status");
    assert.equal(store.peek(), null);
    assert.deepEqual(await store.load(), { v: 1 });
    assert.deepEqual(await store.load(), { v: 1 });
    assert.equal(s.calls.length, 1);
    assert.deepEqual(await store.load(true), { v: 2 });
    assert.equal(s.calls.length, 2);
    assert.deepEqual(s.calls.map((c) => [c.url, c.init]), [["/api/data-status", undefined], ["/api/data-status", undefined]]);
    assert.deepEqual(store.peek(), { v: 2 });
  } finally { s.restore(); }
});

test("동시 요청은 하나로 합친다", async () => {
  const s = stubFetch([{ status: 200, body: { v: 1 } }]);
  try {
    const store = createSharedFetch("/api/x");
    const [a, b] = await Promise.all([store.load(), store.load()]);
    assert.deepEqual(a, { v: 1 });
    assert.deepEqual(b, { v: 1 });
    assert.equal(s.calls.length, 1);
  } finally { s.restore(); }
});

test("dashboard-health: 새로 받을 때만 x-cache-bypass 를 붙인다", async () => {
  const s = stubFetch([]);
  try {
    const init = { headers: { "x-cache-bypass": "1" } };
    const store = createSharedFetch("/api/dashboard-health", init);
    await store.load();
    await store.load(true);
    assert.equal(s.calls[0].init, undefined);
    assert.deepEqual(s.calls[1].init, init);
  } finally { s.restore(); }
});

test("실패는 삼키지 않고, 실패 뒤 다시 부르면 새로 요청한다. 성공하면 구독자에게 알린다", async () => {
  const s = stubFetch([{ status: 500 }, { status: 200, body: { ok: true } }]);
  try {
    const store = createSharedFetch("/api/y");
    let notified = 0;
    const off = store.subscribe(() => { notified += 1; });
    await assert.rejects(store.load(), /HTTP 500/);
    assert.equal(store.peek(), null);
    assert.equal(notified, 0);
    assert.deepEqual(await store.load(), { ok: true });
    assert.equal(s.calls.length, 2);
    assert.equal(notified, 1);
    off();
    await store.load(true);
    assert.equal(notified, 1);
  } finally { s.restore(); }
});
