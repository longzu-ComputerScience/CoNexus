import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { adminNext, atLeast, currentUser } from "@/lib/server-auth";
import { AdminLoginForm } from "./form";

export const metadata: Metadata = { title: "Đăng nhập quản trị", robots: { index: false, follow: false } };

export default async function AdminLogin({ searchParams }: PageProps<"/admin/login">) {
  const next = adminNext((await searchParams).next as string | undefined);
  const me = await currentUser();
  if (atLeast(me, "moderator")) redirect(next);
  return (
    <main id="main" className="flex flex-1 items-center justify-center bg-surface-2 px-4 py-12">
      <AdminLoginForm next={next} signedInAs={me ? me.email : null} />
    </main>
  );
}
