import type { Metadata } from "next";
import { Suspense } from "react";

import { AnalyticsView } from "@/components/admin/analytics";
import { AdminOnly, PageHeader } from "@/components/admin/shell";
import { isAdmin } from "@/lib/admin-guard";

export const metadata: Metadata = { title: "Phân tích" };

export default async function AnalyticsPage() {
  if (!(await isAdmin())) return <AdminOnly />;
  return (
    <>
      <PageHeader title="Phân tích">Số liệu sử dụng thật, không có dữ liệu mẫu. Không lưu danh tính, địa chỉ IP hay nội dung tìm kiếm.</PageHeader>
      <Suspense><AnalyticsView /></Suspense>
    </>
  );
}
