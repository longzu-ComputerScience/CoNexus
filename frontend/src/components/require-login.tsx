"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useMe } from "@/lib/auth";
import type { Me } from "@/lib/types";
import { ButtonLink, EmptyState, Skeleton } from "./ui";

/** Renders children only for signed-in users; otherwise a clear prompt to sign in (no silent redirects). */
export function RequireLogin({ children, role }: { children: (me: Me) => ReactNode; role?: Me["role"] }) {
  const { me, loading } = useMe();
  const pathname = usePathname();
  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-3 px-4 py-10">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40" />
      </div>
    );
  }
  if (!me) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <EmptyState
          title="Vui lòng đăng nhập"
          action={<ButtonLink href={`/login?next=${encodeURIComponent(pathname)}`}>Đăng nhập</ButtonLink>}
        >
          Trang này cần tài khoản CoNexus.
        </EmptyState>
      </div>
    );
  }
  const rank = { student: 0, organizer: 1, moderator: 2, admin: 3 } as const;
  if (role && rank[me.role] < rank[role]) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <EmptyState title="Bạn không có quyền truy cập trang này">Liên hệ quản trị viên nếu bạn cho rằng đây là nhầm lẫn.</EmptyState>
      </div>
    );
  }
  return <>{children(me)}</>;
}
