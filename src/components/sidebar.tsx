"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "./theme-toggle";
import { useDashboardHealth } from "@/hooks/use-dashboard-health";

/** 「P」 마크. 고장이 있으면 오른쪽 위에 빨간 점. */
function LogoMark({ broken, small }: { broken: number; small?: boolean }) {
  const box = small ? "w-6 h-6 rounded-md" : "w-8 h-8 rounded-lg";
  return (
    <span className={cn("relative bg-primary flex items-center justify-center flex-shrink-0", box)}>
      <span className={cn("text-primary-foreground font-bold", small ? "text-xs" : "text-sm")}>P</span>
      {broken > 0 && (
        <span
          className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full ring-2 ring-[var(--sidebar-bg)]"
          style={{ backgroundColor: "var(--sig-danger)" }}
          title={`고장 ${broken}건`}
          aria-label={`고장 ${broken}건`}
        />
      )}
    </span>
  );
}

interface NavItem {
  href: string;
  label: string;
  icon: string;
  separator?: boolean;
  emoji?: string;   // emoji 가 있으면 svg 대신 emoji 아이콘 렌더
  section?: string; // separator 위에 표시할 섹션 라벨
}

const NAV_ITEMS: NavItem[] = [
  // ── 현황: "지금 어떤가" — 열자마자 보는 것 ──
  { href: "/", label: "Overview", icon: "M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" },
  { href: "/insights", label: "인사이트", icon: "M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" },

  // ── 성과: "왜 그런가" — 축별 분석 ──
  // ★ 용어 규칙(2026-09 IA 정리): 돈이 들어오는 곳 = **판매처**(스마트스토어·자사몰·쿠팡),
  //   돈이 나가는 곳 = **매체**(메타·네이버·구글·GFA). "채널"이 두 뜻으로 쓰여
  //   조인 불가능한 두 축을 같은 이름으로 부르고 있었다. 라벨에서 "채널"을 없앤다.
  { href: "/sales", label: "매출 분석", icon: "M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z", separator: true, section: "성과" },
  { href: "/ads", label: "광고 분석", icon: "M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z M20.488 9H15V3.512A9.025 9.025 0 0120.488 9z" },
  { href: "/channel", label: "판매처 성과", icon: "M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" },
  { href: "/funnel", label: "퍼널", icon: "M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" },
  { href: "/content", label: "콘텐츠/SNS", icon: "M7 4V2a1 1 0 011-1h8a1 1 0 011 1v2m-5 6v4m-2-2h4M5 8h14a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2v-8a2 2 0 012-2z" },
  { href: "/keywords", label: "키워드", icon: "M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" },

  // ── 브랜드: 브랜드 하나를 깊게 (판매처·라인업·제품·광고비 종합) ──
  { href: "/brand/pet", label: "펫 통합", icon: "", emoji: "🐾", separator: true, section: "브랜드" },
  { href: "/brand/nutty", label: "너티", icon: "", emoji: "🐶" },
  { href: "/brand/ironpet", label: "아이언펫", icon: "", emoji: "🦴" },
  { href: "/brand/saip", label: "사입", icon: "", emoji: "📦" },
  { href: "/brand/balancelab", label: "밸런스랩", icon: "", emoji: "🧬" },
  // 와이에스환경 B2B 두 사업의 문의·광고비 (2026-12-31)
  { href: "/b2b", label: "시험분석·펫세이프", icon: "", emoji: "🧪" },

  // ── 계획·기록 ──
  { href: "/budget", label: "예산 페이싱", icon: "M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z", separator: true, section: "계획·기록" },
  { href: "/media-budget", label: "매체별 집행", icon: "M3 6h18M3 12h18M3 18h18 M7 4v4 M13 10v4 M17 16v4" },
  // 재고 (2026-11-10). 위킵 재고 기준 품절·발주 필요·과재고·예상 소진일
  { href: "/inventory", label: "재고", icon: "M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" },
  { href: "/monthly", label: "월별 요약", icon: "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" },
  { href: "/raw", label: "Raw Data", icon: "M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4" },

  // ── 모집: 공구 진행자 찾기 (2026-10-14). 팀 비밀번호 화면 ──
  { href: "/influencers", label: "공구 셀러 발굴", icon: "", emoji: "🤝", separator: true, section: "모집" },

  // ── 입력·설정: 매일 하는 일을 '설정' 뒤에 숨기지 않는다 ──
  { href: "/daily", label: "일일 입력", icon: "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z", separator: true, section: "입력·설정" },
  { href: "/settings", label: "설정", icon: "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z" },
];

/** 모바일 하단 탭 (4개 + 더보기). 매일 쓰는 것 위주. */
const MOBILE_HREFS = ["/", "/daily", "/sales", "/ads"];
const MOBILE_NAV_ITEMS = NAV_ITEMS.filter((item) => MOBILE_HREFS.includes(item.href));
const MORE_NAV_ITEMS = NAV_ITEMS.filter((item) => !MOBILE_HREFS.includes(item.href));

import { useState, useCallback } from "react";

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();

  // 브랜드 링크: 현재 보던 기간(preset/from/to)을 유지한 채 브랜드 페이지로 이동.
  // 정적 href 로만 이동하면 기간이 기본값(이번 달)으로 리셋돼 "데이터가 사라진 것처럼" 보였음 (2026-08 버그).
  const goBrand = useCallback((e: React.MouseEvent, href: string) => {
    if (!href.startsWith("/brand/")) return; // 일반 링크는 Link 기본 동작
    e.preventDefault();
    const params = new URLSearchParams(window.location.search);
    params.delete("brand"); // 브랜드는 경로로 고정 — 쿼리 잔재 제거
    const qs = params.toString();
    router.push(qs ? `${href}?${qs}` : href);
  }, [router]);
  const [moreOpen, setMoreOpen] = useState(false);
  // 고장이 있으면 로고에 작은 빨간 점. 주의·의도 중단은 점을 띄우지 않는다(판정은 @/lib/dashboard-health).
  const { data: health } = useDashboardHealth();
  const brokenCount = health?.counts.broken ?? 0;

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 border-r"
        style={{ backgroundColor: "var(--sidebar-bg)", borderColor: "var(--sidebar-border)" }}
      >
        {/* Logo = 대시보드 상태 화면 입구 (2026-11-06). 메뉴 항목은 늘리지 않고 로고로만 들어간다. */}
        <Link
          href="/status"
          data-tour="sidebar-logo"
          title="대시보드 상태 보기"
          aria-label="대시보드 상태 보기"
          className={cn(
            "flex items-center gap-2 px-6 h-16 border-b transition-colors hover:bg-[var(--sidebar-hover)]",
            pathname.startsWith("/status") && "bg-[var(--sidebar-active)]"
          )}
          style={{ borderColor: "var(--sidebar-border)" }}
        >
          <LogoMark broken={brokenCount} />
          <span className="font-semibold text-lg">PPMI</span>
        </Link>

        {/* Nav */}
        <nav data-tour="sidebar-nav" className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const isActive =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <div key={item.href}>
                {item.separator && (
                  <div className="my-3 border-t" style={{ borderColor: "var(--sidebar-border)" }} />
                )}
                {item.section && (
                  <p className="px-3 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">{item.section}</p>
                )}
                <Link
                  href={item.href}
                  onClick={(e) => goBrand(e, item.href)}
                  className={cn(
                    "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
                    isActive
                      ? "text-[var(--sidebar-active-text)]"
                      : "text-[var(--muted-foreground)] hover:text-foreground hover:bg-[var(--sidebar-hover)]"
                  )}
                  style={isActive ? { backgroundColor: "var(--sidebar-active)" } : undefined}
                >
                  {item.emoji ? (
                    <span className="w-5 h-5 flex-shrink-0 flex items-center justify-center text-base leading-none">{item.emoji}</span>
                  ) : (
                    <svg
                      className="w-5 h-5 flex-shrink-0"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={1.5}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d={item.icon} />
                    </svg>
                  )}
                  {item.label}
                </Link>
              </div>
            );
          })}
        </nav>

        {/* Footer */}
        <div
          className="px-4 py-3 border-t flex items-center justify-between"
          style={{ borderColor: "var(--sidebar-border)" }}
        >
          <span className="text-xs text-muted-foreground">v3.0</span>
          <ThemeToggle />
        </div>
      </aside>

      {/* Mobile Bottom Nav */}
      <nav
        data-tour="sidebar-nav"
        className="lg:hidden fixed bottom-0 inset-x-0 z-50 border-t flex items-center justify-around h-16 px-2"
        style={{ backgroundColor: "var(--sidebar-bg)", borderColor: "var(--sidebar-border)" }}
      >
        {MOBILE_NAV_ITEMS.map((item) => {
          const isActive =
            item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-col items-center gap-1 py-1 px-2 rounded-lg text-xs transition-colors",
                isActive
                  ? "text-[var(--sidebar-active-text)]"
                  : "text-[var(--muted-foreground)]"
              )}
              onClick={() => setMoreOpen(false)}
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d={item.icon} />
              </svg>
              {item.label}
            </Link>
          );
        })}
        {/* 더보기 */}
        <button
          onClick={() => setMoreOpen(!moreOpen)}
          className={cn(
            "flex flex-col items-center gap-1 py-1 px-2 rounded-lg text-xs transition-colors",
            moreOpen || MORE_NAV_ITEMS.some((i) => pathname.startsWith(i.href))
              ? "text-[var(--sidebar-active-text)]"
              : "text-[var(--muted-foreground)]"
          )}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
          더보기
        </button>
      </nav>

      {/* 더보기 패널 */}
      {moreOpen && (
        <div
          className="lg:hidden fixed bottom-16 inset-x-0 z-50 border-t p-3 grid grid-cols-3 gap-2"
          style={{ backgroundColor: "var(--sidebar-bg)", borderColor: "var(--sidebar-border)" }}
        >
          {MORE_NAV_ITEMS.map((item) => {
            const isActive = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={(e) => { goBrand(e, item.href); setMoreOpen(false); }}
                className={cn(
                  "flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-lg text-xs transition-colors",
                  isActive
                    ? "text-[var(--sidebar-active-text)] bg-[var(--sidebar-active)]"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--sidebar-hover)]"
                )}
              >
                {item.emoji ? (
                  <span className="w-5 h-5 flex items-center justify-center text-base leading-none">{item.emoji}</span>
                ) : (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d={item.icon} />
                  </svg>
                )}
                {item.label}
              </Link>
            );
          })}
          {/* 모바일은 상단 로고가 없어 상태 화면 입구를 여기 둔다(메뉴 칸은 늘리지 않는다). */}
          <div className="col-span-3 flex items-center justify-between pt-1">
            <Link
              href="/status"
              onClick={() => setMoreOpen(false)}
              className="flex items-center gap-2 px-2 py-1 rounded-lg text-xs text-[var(--muted-foreground)] hover:bg-[var(--sidebar-hover)]"
              aria-label="대시보드 상태 보기"
            >
              <LogoMark broken={brokenCount} small />
              대시보드 상태
            </Link>
            <ThemeToggle />
          </div>
        </div>
      )}
    </>
  );
}
