import type { Metadata } from "next";

import { Users } from "@/components/admin/people";
import { AdminOnly, PageHeader } from "@/components/admin/shell";
import { isAdmin } from "@/lib/admin-guard";

export const metadata: Metadata = { title: "Người dùng" };

export default async function UsersPage() {
  if (!(await isAdmin())) return <AdminOnly />;
  return (
    <>
      <PageHeader title="Người dùng">Đổi vai trò được ghi vào nhật ký. Không ai tự đổi được vai trò của chính mình.</PageHeader>
      <div className="px-4 py-5 sm:px-6"><Users /></div>
    </>
  );
}
