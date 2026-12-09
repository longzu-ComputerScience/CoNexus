import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { AdminShell, Forbidden } from "@/components/admin/shell";
import { atLeast, currentUser } from "@/lib/server-auth";

export const metadata: Metadata = {
  title: { default: "Quản trị", template: "%s · Quản trị CoNexus" },
  robots: { index: false, follow: false },
};

/**
 * Server-side guard for every admin page. Hiding links is not access control: the API checks the role on every
 * admin endpoint as well, and admin-only pages check again (see requireAdmin).
 */
export default async function PortalLayout({ children }: LayoutProps<"/admin">) {
  const me = await currentUser();
  if (!me) {
    const path = (await headers()).get("x-conexus-path");
    redirect(path?.startsWith("/admin/") ? `/admin/login?next=${encodeURIComponent(path)}` : "/admin/login");
  }
  if (!atLeast(me, "moderator")) {
    return (
      <main id="main" className="flex flex-1 items-center justify-center px-4 py-16">
        <Forbidden email={me!.email} />
      </main>
    );
  }
  return <AdminShell me={me!}>{children}</AdminShell>;
}
