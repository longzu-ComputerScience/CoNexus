import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { adminNext, currentStaff } from "@/lib/server-auth";
import { AdminLoginForm } from "./form";

export const metadata: Metadata = { title: "Đăng nhập quản trị", robots: { index: false, follow: false } };

export default async function AdminLogin({ searchParams }: PageProps<"/admin/login">) {
  const next = adminNext((await searchParams).next as string | undefined);
  // Only the portal's own session counts; whoever is signed in to the site in this browser is left alone.
  if (await currentStaff()) redirect(next);
  return (
    <main id="main" className="flex flex-1 items-center justify-center bg-surface-2 px-4 py-12">
      <AdminLoginForm next={next} />
    </main>
  );
}
