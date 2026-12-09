"use client";

import clsx from "clsx";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useMe } from "@/lib/auth";
import type { Me } from "@/lib/types";
import { LoadFailed } from "./load-failed";
import { ButtonLink, EmptyState, Skeleton } from "./ui";

/** Renders children only for signed-in users; otherwise a clear prompt to sign in (no silent redirects). */
export function RequireLogin({ children, role, tall }: { children: (me: Me) => ReactNode; role?: Me["role"]; tall?: boolean }) {
  const { me, loading, error, mutate } = useMe();
  const pathname = usePathname();
  if (error) {
    // The server could not say who this is: not the same as being signed out.
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <LoadFailed error={error} retry={() => mutate()} />
      </div>
    );
  }
  if (loading || me === undefined) {
    return (
      // A page that is always longer than the screen (`tall`) waits in a box that already pushes the footer below the
      // fold, so the footer does not jump away when the page arrives; a short page keeps the footer where it ends up.
      <div className={clsx("mx-auto max-w-3xl space-y-3 px-4 py-10", tall && "min-h-[calc(100dvh-3.5rem)]")}>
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
