import type { Metadata } from "next";

import { PageHeader } from "@/components/admin/shell";
import { Sources } from "@/components/admin/sources";
import { isAdmin } from "@/lib/admin-guard";

export const metadata: Metadata = { title: "Nguồn dữ liệu" };

export default async function SourcesPage() {
  return (
    <>
      <PageHeader title="Nguồn dữ liệu">Tình trạng thu thập của từng nguồn. Chỉ quản trị viên được bật hoặc tạm dừng nguồn.</PageHeader>
      <div className="px-4 py-5 sm:px-6"><Sources canEdit={await isAdmin()} /></div>
    </>
  );
}
