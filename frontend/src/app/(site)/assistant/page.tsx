import type { Metadata } from "next";

import { Buddy } from "@/components/assistant/buddy";
import { AssistantFullPage } from "@/components/assistant/full-page";

export const metadata: Metadata = { title: "Trợ lý" };

export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ c?: string; q?: string }> }) {
  const { c, q } = await searchParams;
  const question = typeof q === "string" && q.trim() ? q.trim().slice(0, 300) : undefined;
  const focus = typeof c === "string" && /^[a-z0-9-]{1,200}$/.test(c) ? c : undefined;
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-8 sm:px-6">
      <div className="flex items-center gap-4">
        <Buddy className="size-16 shrink-0" />
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-ink">Trợ lý CoNexus</h1>
          <p className="mt-1 text-sm text-ink-2">
        Tìm cuộc thi, kiểm tra điều kiện, xem đội còn thiếu kỹ năng gì và soạn tin tuyển thành viên. Mọi kết quả lấy từ dữ liệu của CoNexus.
          </p>
        </div>
      </div>
      <div className="mt-6">
        <AssistantFullPage focusSlug={focus} question={question} />
      </div>
    </div>
  );
}
