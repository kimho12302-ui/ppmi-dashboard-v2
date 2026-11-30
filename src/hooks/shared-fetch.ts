"use client";

import { useCallback, useEffect, useState } from "react";

// 화면 여러 곳이 같이 쓰는 GET 하나를 모듈 단위로 한 번만 받는 저장소 + 훅 (2026-12-01 중복 정리).
// use-data-status.ts(/api/data-status)·use-dashboard-health.ts(/api/dashboard-health)가 같은 캐시·동시요청 합치기·구독 코드를
// 각자 갖고 있던 것을 모았다. 실패는 삼키지 않는다(못 읽음 ≠ 이상 없음).

export interface SharedFetchStore<T> {
  /** force=false 면 캐시·진행 중 요청을 그대로 돌려준다. force=true 면 새로 받는다 */
  load(force?: boolean): Promise<T>;
  peek(): T | null;
  subscribe(fn: () => void): () => void;
}

/** forceInit: 새로 받을 때(force=true)만 붙일 fetch 옵션(예: 서버 캐시 우회 머리글) */
export function createSharedFetch<T>(url: string, forceInit?: RequestInit): SharedFetchStore<T> {
  let cache: T | null = null;
  let inflight: Promise<T> | null = null;
  const listeners = new Set<() => void>();

  async function load(force = false): Promise<T> {
    if (!force && cache) return cache;
    if (!force && inflight) return inflight;
    inflight = fetch(url, force ? forceInit : undefined)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: T) => {
        cache = d;
        inflight = null;
        listeners.forEach((fn) => fn());
        return d;
      })
      .catch((e) => {
        inflight = null;
        throw e;
      });
    return inflight;
  }

  return {
    load,
    peek: () => cache,
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

export function useSharedFetch<T>(store: SharedFetchStore<T>) {
  const [data, setData] = useState<T | null>(store.peek());
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setFailed(false);
    setLoading(true);
    try {
      setData(await store.load(true));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [store]);

  useEffect(() => {
    let alive = true;
    const unsubscribe = store.subscribe(() => { if (alive) setData(store.peek()); });
    store.load()
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; unsubscribe(); };
  }, [store]);

  return { data, failed, loading, refresh };
}
