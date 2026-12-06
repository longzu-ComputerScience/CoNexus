import type { Metadata } from "next";

import { Jobs } from "@/components/admin/jobs";
import { OperationsHealth } from "@/components/admin/operations";
import { PageHeader } from "@/components/admin/shell";

export const metadata: Metadata = { title: "Vận hành" };

export default function OperationsPage() {
  return (
    <>
      <PageHeader title="Vận hành">Worker, hàng đợi và từng tác vụ. Tình trạng worker lấy từ tín hiệu worker gửi định kỳ.</PageHeader>
      <div className="space-y-8 px-4 py-5 sm:px-6">
        <OperationsHealth />
        <section aria-labelledby="jobs"><h2 id="jobs" className="mb-2 text-[15px] font-semibold">Tác vụ</h2><Jobs /></section>
      </div>
    </>
  );
}
