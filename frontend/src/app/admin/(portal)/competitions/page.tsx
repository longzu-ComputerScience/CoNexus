import type { Metadata } from "next";
import { Suspense } from "react";

import { Competitions } from "@/components/admin/competitions";
import { PageHeader } from "@/components/admin/shell";

export const metadata: Metadata = { title: "Cuộc thi" };

export default function CompetitionsPage() {
  return (
    <>
      <PageHeader title="Cuộc thi">Đăng, sửa, gộp, tách và xét quyền dùng ảnh. Mọi thay đổi được ghi vào nhật ký.</PageHeader>
      <div className="px-4 py-5 sm:px-6"><Suspense><Competitions /></Suspense></div>
    </>
  );
}
