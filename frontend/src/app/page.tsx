import { Suspense } from "react";

import { CompetitionRow } from "@/components/competition-row";
import { DiscoveryControls, Pagination } from "@/components/discovery-controls";
import { Recommendations } from "@/components/recommendations";
import { EmptyState, Note } from "@/components/ui";
import { serverGet } from "@/lib/server-api";
import type { CompetitionCard } from "@/lib/types";

type ListResponse = {
  items: CompetitionCard[];
  total: number;
  page: number;
  page_size: number;
  understood: { key: string; label: string; soft?: boolean }[];
};

const KEYS = ["q", "category", "mode", "city", "status", "free", "recruiting", "team_size", "page"] as const;

function toQuery(sp: Record<string, string | string[] | undefined>): string {
  const out = new URLSearchParams();
  for (const k of KEYS) {
    const v = sp[k];
    if (Array.isArray(v)) v.forEach((x) => out.append(k, x));
    else if (v) out.set(k, v);
  }
  return out.toString();
}

export default async function DiscoveryPage(props: PageProps<"/">) {
  const sp = await props.searchParams;
  const query = toQuery(sp);
  let data: ListResponse | null = null;
  let failed = false;
  try {
    data = await serverGet<ListResponse>(`/api/competitions${query ? `?${query}` : ""}`);
  } catch {
    failed = true;
  }
  const q = typeof sp.q === "string" ? sp.q : "";
  const filtered = query.replace(/(^|&)page=\d+/, "") !== "";

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6 sm:pt-8">
      <div className="max-w-3xl">
        <h1 className="text-[26px] font-semibold tracking-tight text-ink sm:text-[28px]">Cuộc thi cho sinh viên</h1>
        <p className="mt-1 text-[15px] text-ink-2">
          Tổng hợp từ website trường, CLB, ban tổ chức và nền tảng cuộc thi — kèm nguồn và thời điểm kiểm tra.
        </p>
      </div>
      <DiscoveryControls initialQuery={q} understood={data?.understood ?? []} />
      {!filtered && (
        <Suspense fallback={null}>
          <Recommendations />
        </Suspense>
      )}
      <section aria-labelledby="results-title" className="mt-6">
        <div className="flex items-baseline justify-between border-b border-line pb-2">
          <h2 id="results-title" className="text-sm font-medium text-ink-2">
            {data ? (
              <span className="tabular">{data.total} cuộc thi{filtered ? " phù hợp" : ""}</span>
            ) : (
              "Kết quả"
            )}
          </h2>
          {!filtered && <span className="text-[13px] text-ink-3">Còn hạn đăng ký, hạn gần nhất trước</span>}
        </div>
        {failed && (
          <Note tone="bad" title="Không tải được danh sách cuộc thi" className="mt-4">
            Máy chủ dữ liệu đang tạm thời không phản hồi. Vui lòng tải lại trang sau ít phút.
          </Note>
        )}
        {data && data.items.length === 0 && (
          <div className="mt-6">
            <EmptyState title="Không có cuộc thi phù hợp">
              Thử bỏ bớt bộ lọc, dùng từ khóa ngắn hơn hoặc chọn “Tất cả” để xem cả cuộc thi đã kết thúc. Nếu bạn biết
              một cuộc thi chưa có ở đây, hãy <a className="link" href="/submit">gửi thông tin cho chúng tôi</a>.
            </EmptyState>
          </div>
        )}
        {data && data.items.length > 0 && (
          <div className="divide-y divide-line">
            {data.items.map((c) => (
              <CompetitionRow key={c.id} c={c} />
            ))}
          </div>
        )}
        {data && data.total > data.page_size && (
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} />
        )}
      </section>
    </div>
  );
}
