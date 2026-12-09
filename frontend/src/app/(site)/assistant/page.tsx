import type { Metadata } from "next";

import { Assistant } from "@/components/assistant/assistant";

export const metadata: Metadata = { title: "Trợ lý" };

export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ c?: string; q?: string }> }) {
  const { c, q } = await searchParams;
  const question = typeof q === "string" && q.trim() ? q.trim().slice(0, 300) : undefined;
  const focus = typeof c === "string" && /^[a-z0-9-]{1,200}$/.test(c) ? c : undefined;
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-8 sm:px-6">
      <h1 className="text-[22px] font-semibold tracking-tight text-ink">Trợ lý CoNexus</h1>
      <p className="mt-1 text-sm text-ink-2">
        Tìm cuộc thi, kiểm tra điều kiện, xem đội còn thiếu kỹ năng gì và soạn tin tuyển thành viên. Mọi kết quả lấy từ dữ liệu của CoNexus.
      </p>
      <div className="mt-6">
        <Assistant key={`${focus ?? "all"}:${question ?? ""}`} focusSlug={focus} initialQuestion={question} />
      </div>
    </div>
  );
}
