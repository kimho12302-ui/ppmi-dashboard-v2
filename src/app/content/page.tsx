"use client";

import { Suspense, useEffect, useState } from "react";
import { PageShell } from "@/components/page-shell";
import { Card, CardContent } from "@/components/ui/card";
import { OpsStatusPanel } from "@/components/ops-status-panel";
import { ThreadsCandidates } from "@/components/threads-candidates";
import { TopicProgress } from "@/components/topic-progress";
import { NaverProgressBoard } from "@/components/naver-board";
import { ResearchFreshness } from "@/components/research-board";
import { MagazineBoard } from "@/components/magazine-board";
import { PhotoSearch } from "@/components/photo-search";
import { useFilterParams, useFetch } from "@/hooks/use-dashboard-data";
import { formatNumber, formatCurrency, cn } from "@/lib/utils";
import { bucketAxis } from "@/lib/bucket";
import { FALLBACK_COLOR } from "@/lib/types";
import {
  BarChart, Bar, LineChart, Line,
  XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend,
} from "recharts";
import { xAxisProps, yAxisProps, gridProps, legendProps, tooltipProps, barProps, activeDotProps, lineDot, endLabel, useEnterAnim, BAR_RADIUS, useSeriesToggle, legendToggleProps, totalTooltipProps } from "@/components/charts/chart-style";
import { topVisibleKey } from "@/lib/chart-math";

/** 「유형별 CTR & 인게이지먼트」 막대 두 개(비율이라 더하지 않는다) */
const RATE_KEYS = ["ctr", "engagement"];

interface ContentByType {
  content_type: string;
  posts: number;
  impressions: number;
  clicks: number;
  ctr: number;
  engagement: number;
}

interface PostsTrend {
  date: string;
  [key: string]: string | number;
}

interface FollowerTrend {
  date: string;
  followers: number;
}

interface ContentData {
  byType: ContentByType[];
  postsTrend: PostsTrend[];
  followerTrend: FollowerTrend[];
}

const TYPE_COLORS: Record<string, string> = {
  reel: "#8b5cf6",
  carousel: "#3b82f6",
  image: "#10b981",
  story: "#f59e0b",
  video: "#ef4444",
  naver_blog: "#03c75a",
  magazine: "#0ea5e9",
};

const TYPE_LABELS: Record<string, string> = {
  reel: "릴스",
  carousel: "캐러셀",
  image: "이미지",
  story: "스토리",
  video: "비디오",
  naver_blog: "네이버블로그",
  magazine: "매거진",
};

const PAGE_TITLE = "콘텐츠/SNS";
const PAGE_DESC = "콘텐츠 유형별 성과 · 팔로워 추이 · 게시 트렌드 · Pexels 사진 찾기";

/**
 * 화면 전환. 김호 2026-09-30: "그냥 컨텐츠탭 브랜드 옆에 탭을 하나 분리해서 만들어줘라"
 *
 * PageShell 이 필터 독을 그리고 바로 children 을 놓으므로, 이걸 children 의 첫 요소로 두면
 * 브랜드 칩 바로 아래에 붙어 칩 옆에 있는 것처럼 읽힌다.
 *
 * 세 군데(로딩·데이터 없음·정상) 모두에 같은 줄이 있어야 한다. 정상 화면에만 두면
 * 데이터가 없는 브랜드에서는 사진 찾기로 넘어갈 길이 사라진다.
 */
type View = "work" | "photos";

function ViewSwitch({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg bg-muted p-1 w-fit" data-tour="content-view-switch">
      {([
        { key: "work", label: "성과·진행" },
        { key: "photos", label: "사진 찾기" },
      ] as const).map((t) => (
        <button
          key={t.key}
          onClick={() => onChange(t.key)}
          className={cn(
            "px-3 py-1.5 text-xs font-semibold rounded-md transition-colors",
            view === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export default function ContentPage() {
  return (
    <Suspense fallback={<div className="p-8 text-muted-foreground">로딩 중...</div>}>
      <ContentInner />
    </Suspense>
  );
}

function ContentInner() {
  const { brand: rawBrand, from, to, setBrand } = useFilterParams();
  // 김호 2026-09-22: "콘텐츠/sns에서 전체 탭을 그냥 없애줘. 이건 같이 볼 필요가 없을 거 같음"
  // 보드마다 주인이 다르고 섞어 놓으면 어느 브랜드 얘기인지 매번 헷갈린다. 기본은 펫.
  const brand = rawBrand === "all" ? "pet" : rawBrand;
  useEffect(() => { if (rawBrand === "all") setBrand("pet"); }, [rawBrand, setBrand]);
  const { data, loading } = useFetch<ContentData>(
    `/api/content-v2?from=${from}&to=${to}&brand=${brand}`
  );
  const [tab, setTab] = useState<"overview" | "trend">("overview");
  const enterAnim = useEnterAnim();
  const [view, setView] = useState<View>("work");

  const byType = data?.byType || [];
  const rawPostsTrend = data?.postsTrend || [];
  const followerTrend = data?.followerTrend || [];

  const totalPosts = byType.reduce((s, r) => s + r.posts, 0);
  const totalImpressions = byType.reduce((s, r) => s + r.impressions, 0);
  const totalClicks = byType.reduce((s, r) => s + r.clicks, 0);
  const avgCtr = totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0;
  const latestFollowers = followerTrend.length > 0 ? followerTrend[followerTrend.length - 1].followers : 0;

  // 트렌드 스택바 시리즈 = postsTrend에 실제 등장한 유형까지 합집합으로.
  // byType만 쓰면 특정 주 트렌드에만 있는 유형이 막대에서 누락되어 게시량이 과소표시됨.
  const contentTypes = Array.from(
    new Set([
      ...byType.map((r) => r.content_type),
      ...rawPostsTrend.flatMap((row) => Object.keys(row).filter((k) => k !== "date")),
    ])
  );

  // 주간 게시 추이 축 = 선택 기간 전체의 주(월요일 시작, 오늘까지). 게시가 없는 주도 0 으로 남긴다(2026-10-28).
  // 마지막 수집 주 이후는 0 이 아니라 아직 안 들어온 구간이라 비운다(null).
  const lastPostWeek = rawPostsTrend.reduce((mx, r) => (r.date > mx ? r.date : mx), "");
  const postsTrendByWeek = new Map(rawPostsTrend.map((r) => [r.date, r]));
  const postsTrend = rawPostsTrend.length === 0 ? [] : Array.from(new Set([...bucketAxis(from, to, "week"), ...postsTrendByWeek.keys()]))
    .sort()
    .map((wk) => {
      const r = postsTrendByWeek.get(wk);
      const row: Record<string, string | number | null> = { date: wk };
      for (const ct of contentTypes) row[ct] = wk > lastPostWeek ? null : Number(r?.[ct] || 0);
      return row;
    });
  // 범례로 골라 보기. 게시 트렌드는 유형별 게시 수(더하면 그 주 전체 게시 수), CTR·인게이지먼트는 비율이라 합계 없음
  const postsToggle = useSeriesToggle(contentTypes);
  const rateToggle = useSeriesToggle(RATE_KEYS);
  const postsTop = topVisibleKey(contentTypes, postsToggle.hidden);

  // 사진 찾기는 기간·브랜드와 무관하므로 성과 데이터를 기다리지 않는다.
  // 로딩 분기보다 앞에 둬야 데이터가 느린 날에도 바로 쓸 수 있다.
  if (view === "photos") {
    return (
      <PageShell hideAllBrand title={PAGE_TITLE} description={PAGE_DESC}>
        <ViewSwitch view={view} onChange={setView} />
        <PhotoSearch />
      </PageShell>
    );
  }

  if (loading) {
    return (
      <PageShell hideAllBrand title={PAGE_TITLE} description={PAGE_DESC}>
        <ViewSwitch view={view} onChange={setView} />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i} className="animate-pulse"><CardContent className="p-4"><div className="h-8 bg-muted rounded" /></CardContent></Card>
          ))}
        </div>
      </PageShell>
    );
  }

  if (byType.length === 0) {
    return (
      <PageShell hideAllBrand title={PAGE_TITLE} description={PAGE_DESC}>
        <ViewSwitch view={view} onChange={setView} />
        <div data-tour="content-ops">
          <OpsStatusPanel section="content" title="✍️ 콘텐츠 진행" brand={brand}
            hint="작성부터 발행까지 어디서 막혔는지. 발행 대기(Staged)가 오래 쌓이면 뒤 공정이 멈춘 것입니다." />
        </div>
        <BrandBoards brand={brand} />
        <Card>
          <CardContent className="p-8 text-center text-muted-foreground">
            선택한 기간에 콘텐츠 데이터가 없습니다.
          </CardContent>
        </Card>
      </PageShell>
    );
  }

  return (
    <PageShell hideAllBrand title={PAGE_TITLE} description={PAGE_DESC}>
      <ViewSwitch view={view} onChange={setView} />
      <div data-tour="content-ops">
        <OpsStatusPanel section="content" title="✍️ 콘텐츠 진행" brand={brand}
          hint="작성부터 발행까지 어디서 막혔는지. 발행 대기(Staged)가 오래 쌓이면 뒤 공정이 멈춘 것입니다." />
      </div>
      <BrandBoards brand={brand} />
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3" data-tour="content-kpis">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">총 게시물</p>
            <p className="text-xl font-bold">{formatNumber(totalPosts)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">총 노출</p>
            <p className="text-xl font-bold">{formatNumber(totalImpressions)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">클릭</p>
            <p className="text-xl font-bold">{formatNumber(totalClicks)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">평균 CTR</p>
            <p className="text-xl font-bold">{avgCtr.toFixed(2)}%</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">팔로워</p>
            <p className="text-xl font-bold">{formatNumber(latestFollowers)}</p>
          </CardContent>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-0.5 rounded-lg bg-muted p-1 w-fit" data-tour="content-tabs">
        {([
          { key: "overview", label: "유형별 성과" },
          { key: "trend", label: "트렌드" },
        ] as const).map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "px-3 py-1.5 text-xs font-medium rounded-md transition-colors",
              tab === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <>
          {/* Content type performance bar chart */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" data-tour="content-type-charts">
            <Card>
              <CardContent className="p-4">
                <h3 className="font-semibold text-sm mb-3">콘텐츠 유형별 게시 수</h3>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={byType}>
                    <CartesianGrid {...gridProps} />
                    <XAxis
                      {...xAxisProps}
                      dataKey="content_type"
                      tickFormatter={(v) => TYPE_LABELS[v] || v}
                    />
                    <YAxis {...yAxisProps} />
                    <Tooltip
                      {...tooltipProps({ kind: "bar", tickFormatter: (v: never) => TYPE_LABELS[v] || v })}
                      labelFormatter={(v) => TYPE_LABELS[v] || v}
                    />
                    <Bar {...barProps} {...enterAnim} dataKey="posts" name="게시 수" fill="#3b82f6" radius={BAR_RADIUS} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <h3 className="font-semibold text-sm mb-3">유형별 CTR & 인게이지먼트</h3>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={byType}>
                    <CartesianGrid {...gridProps} />
                    <XAxis
                      {...xAxisProps}
                      dataKey="content_type"
                      tickFormatter={(v) => TYPE_LABELS[v] || v}
                    />
                    <YAxis {...yAxisProps} tickFormatter={(v) => `${v}%`} />
                    <Tooltip
                      {...tooltipProps({ kind: "bar", tickFormatter: (v: never) => TYPE_LABELS[v] || v })}
                      labelFormatter={(v) => TYPE_LABELS[v] || v}
                      formatter={(val) => `${Number(val).toFixed(2)}%`}
                    />
                    <Legend {...legendProps} {...legendToggleProps(rateToggle)} />
                    <Bar {...barProps} {...enterAnim} dataKey="ctr" name="CTR" fill="#10b981" radius={BAR_RADIUS} hide={rateToggle.isHidden("ctr")} />
                    <Bar {...barProps} {...enterAnim} dataKey="engagement" name="인게이지먼트" fill="#8b5cf6" radius={BAR_RADIUS} hide={rateToggle.isHidden("engagement")} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          {/* Content type table */}
          <Card data-tour="content-type-table">
            <CardContent className="p-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left border-b text-muted-foreground">
                    <th className="pb-2 pr-4">콘텐츠 유형</th>
                    <th className="pb-2 pr-4 text-right">게시 수</th>
                    <th className="pb-2 pr-4 text-right">노출</th>
                    <th className="pb-2 pr-4 text-right">클릭</th>
                    <th className="pb-2 pr-4 text-right">CTR</th>
                    <th className="pb-2 text-right">인게이지먼트</th>
                  </tr>
                </thead>
                <tbody>
                  {byType.map((r) => (
                    <tr key={r.content_type} className="border-b border-border/50 hover:bg-muted/50">
                      <td className="py-2 pr-4 font-medium">
                        <span className="inline-block w-2 h-2 rounded-full mr-2" style={{ backgroundColor: TYPE_COLORS[r.content_type] || FALLBACK_COLOR }} />
                        {TYPE_LABELS[r.content_type] || r.content_type}
                      </td>
                      <td className="py-2 pr-4 text-right">{formatNumber(r.posts)}</td>
                      <td className="py-2 pr-4 text-right">{formatNumber(r.impressions)}</td>
                      <td className="py-2 pr-4 text-right">{formatNumber(r.clicks)}</td>
                      <td className="py-2 pr-4 text-right">{r.ctr.toFixed(2)}%</td>
                      <td className="py-2 text-right">{r.engagement.toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      {tab === "trend" && (
        <>
          {/* Posts trend by content type */}
          <Card data-tour="content-posts-trend">
            <CardContent className="p-4">
              <h3 className="font-semibold text-sm mb-3">주간별 게시 트렌드</h3>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={postsTrend}>
                  <CartesianGrid {...gridProps} />
                  <XAxis {...xAxisProps} dataKey="date" />
                  <YAxis {...yAxisProps} />
                  <Tooltip {...tooltipProps({ kind: "bar" })}
                    {...totalTooltipProps({ sumKeys: contentTypes, hiddenKeys: postsToggle.hidden, formatTotal: (v) => v.toLocaleString("ko-KR") })} />
                  <Legend {...legendProps} {...legendToggleProps(postsToggle)} />
                  {contentTypes.map((ct) => (
                    <Bar
                      {...barProps}
                      {...enterAnim}
                      hide={postsToggle.isHidden(ct)}
                      radius={ct === postsTop ? BAR_RADIUS : undefined}
                      key={ct}
                      dataKey={ct}
                      name={TYPE_LABELS[ct] || ct}
                      stackId="posts"
                      fill={TYPE_COLORS[ct] || FALLBACK_COLOR}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Follower trend */}
          {followerTrend.length > 0 && (
            <Card data-tour="content-followers">
              <CardContent className="p-4">
                <h3 className="font-semibold text-sm mb-3">팔로워 추이</h3>
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={followerTrend} margin={{ top: 8, right: 92, left: 0, bottom: 0 }}>
                    <CartesianGrid {...gridProps} />
                    <XAxis {...xAxisProps} dataKey="date" />
                    <YAxis {...yAxisProps} tickFormatter={(v) => formatNumber(v)} />
                    <Tooltip
                      {...tooltipProps({ kind: "line" })}
                      formatter={(val) => formatNumber(Number(val))}
                    />
                    {/* 선이 하나라 범례 대신 오른쪽 끝에 이름·마지막 값 */}
                    <Line {...enterAnim} {...activeDotProps} type="monotone" dataKey="followers" name="팔로워" stroke="#8b5cf6" strokeWidth={2} dot={lineDot(followerTrend.length)}>
                      {endLabel({ rows: followerTrend, dataKey: "followers", name: "팔로워", format: (v) => formatNumber(v) })}
                    </Line>
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          {/* 콘텐츠 → 유입 → 전환. utm_analytics 는 수집되고 있었으나 어느 화면에도
              배선돼 있지 않아 "내 콘텐츠가 매출로 이어졌나"에 답할 수 없었다(2026-08 리뷰). */}
          <UtmSection from={from} to={to} />
        </>
      )}
    </PageShell>
  );
}

// 보드는 브랜드마다 주인이 다르다.
//   네이버 진행판 = 밸런스랩(04-초안 · ysiet_qhair)   자사몰 매거진 = 펫(아이언펫·너티 Cafe24)
//   자료조사·쓰레드 = 두 축 다 있고 axis 로 갈린다
// 위 브랜드 칩(전체/펫/밸런스랩)을 그대로 쓴다. 칩과 따로 노는 탭을 또 만들면 둘이 어긋난다.
function BrandBoards({ brand }: { brand: string }) {
  const showBl = brand === "all" || brand === "balancelab";
  const showPet = brand === "all" || brand === "pet";
  return (
    <>
      {showBl && (
        <section className="space-y-3" data-tour="content-boards">
          {brand === "all" && <h2 className="text-sm font-semibold">밸런스랩</h2>}
          <ResearchFreshness only="balancelab" />
          <ThreadsCandidates only="balancelab" />
          <TopicProgress only="balancelab" />
          <NaverProgressBoard />
        </section>
      )}
      {showPet && (
        <section className="space-y-3" data-tour="content-boards">
          {brand === "all" && <h2 className="text-sm font-semibold">너티 · 아이언펫</h2>}
          <ResearchFreshness only="pet" />
          <ThreadsCandidates only="pet" />
          <TopicProgress only="pet" />
          <MagazineBoard />
        </section>
      )}
    </>
  );
}

interface UtmCampaign {
  source: string; medium: string; campaign: string;
  sessions: number; conversions: number; revenue: number; bounce_rate: number; avg_duration: number;
}

function UtmSection({ from, to }: { from: string; to: string }) {
  const { data, loading } = useFetch<{ data: { source: string; medium: string; sessions: number }[]; campaigns: UtmCampaign[]; scopeNote?: string }>(
    `/api/utm?from=${from}&to=${to}`
  );
  const sources = (data?.data || []).slice(0, 8);
  const campaigns = data?.campaigns || [];
  if (loading) return null;
  if (sources.length === 0 && campaigns.length === 0) return null;

  return (
    <Card data-tour="content-utm">
      <CardContent className="p-4 space-y-4">
        <div className="flex items-baseline justify-between flex-wrap gap-2">
          <h3 className="font-semibold text-sm">유입 경로 · 캠페인 성과 (UTM)</h3>
          {data?.scopeNote && <span className="text-xs text-muted-foreground">{data.scopeNote}</span>}
        </div>

        <div>
          <p className="text-xs text-muted-foreground mb-2">소스/매체별 세션</p>
          <div className="space-y-1.5">
            {sources.map((s) => {
              const max = Math.max(...sources.map((x) => x.sessions));
              return (
                <div key={`${s.source}/${s.medium}`} className="flex items-center gap-3 text-sm">
                  <span className="w-40 shrink-0 truncate" title={`${s.source} / ${s.medium}`}>{s.source} <span className="text-muted-foreground">/ {s.medium}</span></span>
                  <div className="flex-1 h-3.5 bg-muted rounded-full overflow-hidden">
                    <div className="h-full rounded-full bg-indigo-500" style={{ width: `${max > 0 ? (s.sessions / max) * 100 : 0}%` }} />
                  </div>
                  <span className="w-16 text-right text-xs font-medium">{formatNumber(s.sessions)}</span>
                </div>
              );
            })}
          </div>
        </div>

        {campaigns.length > 0 && (
          <div className="overflow-x-auto">
            <p className="text-xs text-muted-foreground mb-2">캠페인별 (utm_campaign 이 붙은 유입만)</p>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground border-b">
                  <th className="text-left py-2 font-medium">캠페인</th>
                  <th className="text-left py-2 font-medium">소스/매체</th>
                  <th className="text-right py-2 font-medium">세션</th>
                  <th className="text-right py-2 font-medium">전환</th>
                  <th className="text-right py-2 font-medium">매출</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.slice(0, 12).map((c) => (
                  <tr key={`${c.source}/${c.medium}/${c.campaign}`} className="border-b last:border-0">
                    <td className="py-2 truncate max-w-[220px]" title={c.campaign}>{c.campaign}</td>
                    <td className="py-2 text-muted-foreground text-xs">{c.source}/{c.medium}</td>
                    <td className="py-2 text-right">{formatNumber(c.sessions)}</td>
                    <td className="py-2 text-right">{formatNumber(c.conversions)}</td>
                    <td className="py-2 text-right font-medium">{formatCurrency(c.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
