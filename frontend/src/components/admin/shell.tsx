"use client";

import clsx from "clsx";
import {
  Activity, BarChart3, ClipboardCheck, ExternalLink, Flag, Gauge, History, LogOut, Rss, Trophy, Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import useSWR, { useSWRConfig } from "swr";

import { Logo } from "@/components/brand";
import { ButtonLink } from "@/components/ui";
import { apiSend } from "@/lib/api";
import type { Me } from "@/lib/types";

type Dashboard = { review: { open_total: number; reports_open: number; claims_pending: number; critical_conflicts: number } };

const NAV: { href: string; label: string; icon: typeof Gauge; adminOnly?: boolean; count?: (d: Dashboard) => number }[] = [
  { href: "/admin/dashboard", label: "Tổng quan", icon: Gauge },
  { href: "/admin/review", label: "Hàng chờ duyệt", icon: ClipboardCheck, count: (d) => d.review.open_total },
  { href: "/admin/competitions", label: "Cuộc thi", icon: Trophy },
  { href: "/admin/reports", label: "Báo cáo và yêu cầu", icon: Flag, count: (d) => d.review.reports_open + d.review.claims_pending },
  { href: "/admin/sources", label: "Nguồn dữ liệu", icon: Rss },
  { href: "/admin/operations", label: "Vận hành", icon: Activity },
  { href: "/admin/analytics", label: "Phân tích", icon: BarChart3, adminOnly: true },
  { href: "/admin/users", label: "Người dùng", icon: Users, adminOnly: true },
  { href: "/admin/audit", label: "Nhật ký", icon: History, adminOnly: true },
];

export function AdminShell({ me, children }: { me: Me; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const { data } = useSWR<Dashboard>("/api/admin/dashboard", { refreshInterval: 60000 });
  const items = NAV.filter((n) => !n.adminOnly || me.role === "admin");

  async function logout() {
    await apiSend("POST", "/api/auth/logout").catch(() => undefined);
    await mutate(() => true, undefined, { revalidate: false });
    router.replace("/admin/login");
    router.refresh();
  }

  return (
    <div className="flex min-h-dvh flex-1 flex-col lg:flex-row">
      <aside className="border-b border-line bg-surface-2 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-60 lg:shrink-0 lg:flex-col lg:border-b-0 lg:border-r">
        <div className="flex h-14 items-center justify-between gap-3 px-4">
          <Link href="/admin/dashboard" className="flex items-center gap-2" aria-label="Quản trị CoNexus, tổng quan">
            <Logo className="h-5 w-auto" />
            <span className="text-[12px] font-medium uppercase tracking-wide text-ink-3">Quản trị</span>
          </Link>
        </div>
        <nav aria-label="Quản trị" className="overflow-x-auto px-2 pb-2 lg:flex-1 lg:overflow-y-auto lg:pb-4">
          <ul className="flex gap-1 lg:flex-col">
            {items.map(({ href, label, icon: Icon, count }) => {
              const active = pathname === href || pathname.startsWith(`${href}/`);
              const n = data && count ? count(data) : 0;
              return (
                <li key={href} className="shrink-0">
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-[14px]",
                      active ? "bg-surface font-medium text-ink shadow-[inset_0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:bg-surface hover:text-ink",
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden />
                    <span className="flex-1">{label}</span>
                    {n > 0 && <span className="tabular text-[12px] text-ink-3"><span className="sr-only">: </span>{n}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="hidden border-t border-line px-4 py-3 text-[13px] lg:block">
          <p className="font-medium">{me.role === "admin" ? "Quản trị viên" : "Người kiểm duyệt"}</p>
          <p className="truncate text-ink-3" title={me.email}>{me.email}</p>
          <div className="mt-2 flex flex-col gap-1">
            <Link href="/" className="inline-flex items-center gap-1.5 text-ink-2 hover:text-ink"><ExternalLink className="size-3.5" aria-hidden />Trang sinh viên</Link>
            <button type="button" onClick={logout} className="inline-flex items-center gap-1.5 text-left text-ink-2 hover:text-ink"><LogOut className="size-3.5" aria-hidden />Đăng xuất</button>
          </div>
        </div>
      </aside>
      <main id="main" className="min-w-0 flex-1">
        <div className="flex items-center justify-end gap-4 border-b border-line px-4 py-2 text-[13px] lg:hidden">
          <span className="truncate text-ink-3">{me.email}</span>
          <button type="button" onClick={logout} className="text-ink-2 hover:text-ink">Đăng xuất</button>
        </div>
        {children}
      </main>
    </div>
  );
}

export function Forbidden({ email }: { email: string }) {
  return (
    <div className="max-w-md text-center">
      <p className="text-[13px] font-medium text-ink-3">403</p>
      <h1 className="mt-1 text-[22px] font-semibold tracking-tight">Không có quyền truy cập</h1>
      <p className="mt-2 text-[15px] text-ink-2">
        Tài khoản {email} không có quyền vào khu vực quản trị. Nếu bạn cần quyền kiểm duyệt, hãy liên hệ quản trị viên.
      </p>
      <div className="mt-5 flex justify-center gap-2">
        <ButtonLink href="/" variant="secondary">Về trang CoNexus</ButtonLink>
        <ButtonLink href="/admin/login" variant="ghost">Đăng nhập tài khoản khác</ButtonLink>
      </div>
    </div>
  );
}

/** Page heading used by every admin page: title, one line of context, optional actions on the right. */
export function PageHeader({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-4 py-5 sm:px-6">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
        {children && <p className="mt-1 text-[14px] text-ink-2">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function AdminOnly() {
  return (
    <div className="px-4 py-16 sm:px-6">
      <div className="mx-auto max-w-md text-center">
        <h1 className="text-[20px] font-semibold tracking-tight">Chỉ quản trị viên</h1>
        <p className="mt-2 text-[15px] text-ink-2">Trang này dành cho quản trị viên. Người kiểm duyệt dùng hàng chờ duyệt, cuộc thi, nguồn và vận hành.</p>
      </div>
    </div>
  );
}
