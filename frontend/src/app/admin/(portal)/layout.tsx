import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { AdminShell } from "@/components/admin/shell";
import { atLeast, currentStaff } from "@/lib/server-auth";

export const metadata: Metadata = {
  title: { default: "Quản trị", template: "%s · Quản trị CoNexus" },
  robots: { index: false, follow: false },
};

/**
 * Server-side guard for every admin page. Hiding links is not access control: the API checks the role on every
 * admin endpoint as well, and admin-only pages check again (see requireAdmin).
 */
export default async function PortalLayout({ children }: LayoutProps<"/admin">) {
  // A portal session exists only for staff (the API checks the role at sign-in and on every request).
  const me = await currentStaff();
  if (!me || !atLeast(me, "moderator")) {
    const path = (await headers()).get("x-conexus-path");
    redirect(path?.startsWith("/admin/") ? `/admin/login?next=${encodeURIComponent(path)}` : "/admin/login");
  }
  return <AdminShell me={me}>{children}</AdminShell>;
}
