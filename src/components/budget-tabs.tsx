"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/budget", label: "예산 페이싱" },
  { href: "/media-budget", label: "매체별 집행" },
];

/** 예산 두 화면을 오가는 탭 (2026-12-31 메뉴 정리). 주소는 예전 그대로라 즐겨찾기가 깨지지 않는다 */
export function BudgetTabs() {
  const pathname = usePathname();
  return (
    <nav data-tour="budget-tabs" aria-label="예산 화면" className="flex w-fit items-center gap-1 rounded-lg bg-muted p-1">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={pathname === t.href ? "page" : undefined}
          className={cn("px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap",
            pathname === t.href ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
