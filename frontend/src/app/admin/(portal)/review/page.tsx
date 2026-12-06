import type { Metadata } from "next";
import { Suspense } from "react";

import { ReviewQueue } from "@/components/admin/review";
import { PageHeader } from "@/components/admin/shell";

export const metadata: Metadata = { title: "Hàng chờ duyệt" };

export default function ReviewPage() {
  return (
    <>
      <PageHeader title="Hàng chờ duyệt">Những trường hợp hệ thống không tự quyết được: thông tin mâu thuẫn, có thể trùng, trang chưa chắc là cuộc thi.</PageHeader>
      <div className="px-4 py-5 sm:px-6"><Suspense><ReviewQueue /></Suspense></div>
    </>
  );
}
