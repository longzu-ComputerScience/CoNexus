import type { Metadata } from "next";

import { Audit } from "@/components/admin/people";
import { AdminOnly, PageHeader } from "@/components/admin/shell";
import { isAdmin } from "@/lib/admin-guard";

export const metadata: Metadata = { title: "Nhật ký" };

export default async function AuditPage() {
  if (!(await isAdmin())) return <AdminOnly />;
  return (
    <>
      <PageHeader title="Nhật ký">Các thao tác quản trị gần đây.</PageHeader>
      <div className="px-4 py-5 sm:px-6"><Audit /></div>
    </>
  );
}
