import type { Metadata } from "next";

import { DashboardView } from "@/components/admin/dashboard";
import { PageHeader } from "@/components/admin/shell";

export const metadata: Metadata = { title: "Tổng quan" };

export default function DashboardPage() {
  return (
    <>
      <PageHeader title="Tổng quan">Việc cần xử lý trước, sau đó là tình trạng hệ thống.</PageHeader>
      <DashboardView />
    </>
  );
}
