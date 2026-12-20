"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React from "react";
import { cn } from "@playos/ui";
import type { UserRole } from "@playos/validators";

export interface DashboardNavItem {
  href: string;
  label: string;
  roles: readonly UserRole[];
  mobilePrimary?: boolean;
}

export const DASHBOARD_NAV_ITEMS: readonly DashboardNavItem[] = [
  {
    href: "/dashboard/grid",
    label: "Live Grid",
    roles: ["venue_staff", "venue_owner", "admin"],
    mobilePrimary: true,
  },
  {
    href: "/dashboard/check-in",
    label: "Check-In",
    roles: ["venue_staff", "venue_owner", "admin"],
    mobilePrimary: true,
  },
  {
    href: "/dashboard/courts",
    label: "Courts",
    roles: ["venue_owner", "admin"],
    mobilePrimary: true,
  },
  {
    href: "/dashboard/pricing",
    label: "Pricing",
    roles: ["venue_owner", "admin"],
    mobilePrimary: true,
  },
  {
    href: "/dashboard/settlements",
    label: "Settlements",
    roles: ["venue_owner", "admin"],
    mobilePrimary: true,
  },
  {
    href: "/dashboard/onboarding",
    label: "Onboarding",
    roles: ["venue_owner", "admin"],
    mobilePrimary: false,
  },
];

export function getVisibleDashboardNavItems(
  role: UserRole,
): DashboardNavItem[] {
  return DASHBOARD_NAV_ITEMS.filter((item) => item.roles.includes(role));
}

export interface DashboardNavProps {
  role: UserRole;
  userPhone?: string;
}

export function DashboardNav({ role, userPhone }: DashboardNavProps) {
  const pathname = usePathname() ?? "";
  const visibleItems = getVisibleDashboardNavItems(role);
  const mobileItems = visibleItems.filter((item) => item.mobilePrimary !== false);

  return (
    <>
      <aside
        aria-label="Venue OS Navigation"
        className="hidden bg-[#0F172A] text-slate-100 md:fixed md:inset-y-0 md:flex md:w-64 md:flex-col"
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800 px-5">
          <div>
            <p className="text-base font-bold tracking-tight text-white">
              PlayOS <span className="text-emerald-400">Venue OS</span>
            </p>
            {userPhone ? (
              <p className="text-xs text-slate-400">{userPhone}</p>
            ) : null}
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4">
          {visibleItems.map((item) => {
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-emerald-600 text-white"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 px-5 py-3 text-xs text-slate-400">
          Role: <span className="font-medium text-slate-200">{role}</span>
        </div>
      </aside>

      <nav
        aria-label="Mobile Venue OS Navigation"
        className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t border-slate-800 bg-[#0F172A] px-2 py-2 text-slate-100 md:hidden"
      >
        {mobileItems.map((item) => {
          const isActive =
            pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                isActive
                  ? "bg-emerald-600 text-white"
                  : "text-slate-300 hover:text-white",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
