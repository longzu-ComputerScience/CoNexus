import type { Metadata } from "next";

import { Claims, Reports } from "@/components/admin/moderation";
import { PageHeader } from "@/components/admin/shell";

export const metadata: Metadata = { title: "Báo cáo và yêu cầu" };

export default function ReportsPage() {
  return (
    <>
      <PageHeader title="Báo cáo và yêu cầu">Báo cáo từ người dùng và yêu cầu quản lý trang từ ban tổ chức.</PageHeader>
      <div className="space-y-8 px-4 py-5 sm:px-6">
        <section aria-labelledby="reports"><h2 id="reports" className="mb-2 text-[15px] font-semibold">Báo cáo đang mở</h2><Reports /></section>
        <section aria-labelledby="claims"><h2 id="claims" className="mb-2 text-[15px] font-semibold">Yêu cầu từ ban tổ chức</h2><Claims /></section>
      </div>
    </>
  );
}
