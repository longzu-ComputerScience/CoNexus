import type { Metadata } from "next";
import { Suspense } from "react";

import { Jobs } from "@/components/admin/jobs";
import { OperationsHealth } from "@/components/admin/operations";
import { PageHeader } from "@/components/admin/shell";

export const metadata: Metadata = { title: "Vận hành" };

export default function OperationsPage() {
  return (
    <>
      <PageHeader title="Vận hành">Worker, hàng đợi và từng tác vụ. Tình trạng worker lấy từ tín hiệu worker gửi định kỳ.</PageHeader>
      <div className="space-y-6 px-4 py-5 sm:px-6">
        <OperationsHealth />
        <section aria-labelledby="jobs"><h2 id="jobs" className="mb-3 scroll-mt-6 text-[17px] font-semibold tracking-tight">Tác vụ</h2><Suspense><Jobs /></Suspense></section>
      </div>
    </>
  );
}
