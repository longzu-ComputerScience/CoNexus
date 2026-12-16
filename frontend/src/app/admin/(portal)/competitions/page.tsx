import type { Metadata } from "next";
import { Suspense } from "react";

import { Competitions } from "@/components/admin/competitions";
import { PageHeader } from "@/components/admin/shell";
import { currentStaff } from "@/lib/server-auth";

export const metadata: Metadata = { title: "Cuộc thi" };

export default async function CompetitionsPage() {
  // Pinning is admin-only; the API checks the role too, this only decides whether the control is shown.
  const canPin = (await currentStaff())?.role === "admin";
  return (
    <>
      <PageHeader title="Cuộc thi">Đăng, sửa, gộp, tách và xét quyền dùng ảnh. Mọi thay đổi được ghi vào nhật ký.</PageHeader>
      <div className="px-4 py-5 sm:px-6"><Suspense><Competitions canPin={canPin} /></Suspense></div>
    </>
  );
}
