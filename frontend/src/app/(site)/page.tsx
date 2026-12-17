import Link from "next/link";

import { CompetitionCard } from "@/components/competition-card";
import { CompetitionTabs } from "@/components/competition-tabs";
import { DiscoveryControls, DiscoveryProvider, Pagination, ResultsRegion, ResultsStatus } from "@/components/discovery-controls";
import { FeaturedCompetitions } from "@/components/featured-competitions";
import { ServerLoadFailed } from "@/components/load-failed";
import { Recommendations } from "@/components/recommendations";
import { TrackSearch } from "@/components/track";
import { ButtonLink, EmptyState } from "@/components/ui";
import { serverGet } from "@/lib/server-api";
import type { CompetitionCard as Card } from "@/lib/types";

type ListResponse = {
  items: Card[];
  total: number;
  page: number;
  page_size: number;
  understood: { key: string; label: string; soft?: boolean }[];
  category_counts: Record<string, number> | null;
  /** Suggestions shown above the list (signed in, browsing); the list leaves them out. */
  suggestions: { items: Card[] } | null;
  /** Pinned competitions shown above everything (default view); the list and suggestions leave them out. `listed`
   * counts those the list would otherwise have held. */
  featured: { items: Card[]; listed: number } | null;
  /** Only for an empty search over open competitions: how many match in any status. */
  inactive_total?: number | null;
};

const KEYS = ["q", "category", "mode", "city", "status", "free", "recruiting", "team_size", "page"] as const;
const PAGE_SIZE = 24; // divisible by the 1, 2 and 3 column layouts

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
  const filtered = query.replace(/(^|&)page=\d+/, "") !== "";
  let data: ListResponse | null = null;
  let failed = false;
  try {
    // One request: the pinned competitions, the suggestions and the list are decided together, so the list can leave
    // the others out.
    data = await serverGet<ListResponse>(
      `/api/competitions?page_size=${PAGE_SIZE}${filtered ? "" : "&suggest=true&featured=true"}${query ? `&${query}` : ""}`,
    );
  } catch {
    failed = true;
  }
  const q = typeof sp.q === "string" ? sp.q : "";
  const suggested = data?.suggestions?.items ?? [];
  const featured = data?.featured?.items ?? [];
  // Pinned competitions show on the first page only; later pages still leave them out of the list.
  const firstPage = !sp.page || sp.page === "1";
  const aboveList = suggested.length + (data?.featured?.listed ?? 0);
  // Open competitions already on screen above the list (the pinned row shows on the first page only): an empty list
  // under them means "nothing else", not "nothing open".
  const openAbove = suggested.length + (firstPage ? (data?.featured?.listed ?? 0) : 0);
  const pastMatches = data?.inactive_total ?? 0;
  const allStatuses = (() => {
    const p = new URLSearchParams(query);
    p.delete("page");
    p.set("status", "all");
    return p.toString();
  })();
  const order = q
    ? "Phù hợp nhất trước"
    : sp.status && sp.status !== "active"
      ? "Hạn gần nhất trước"
      : "Sắp hết hạn trước, rồi cuộc thi mới đăng";

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6 sm:pt-8">
      <div className="max-w-3xl">
        <h1 className="text-[26px] font-semibold tracking-tight text-ink sm:text-[28px]">Cuộc thi cho sinh viên</h1>
      </div>
      <CompetitionTabs current="/" />
      <DiscoveryProvider>
        <DiscoveryControls
          initialQuery={q}
          understood={data?.understood ?? []}
          categoryCounts={data?.category_counts ?? null}
          total={data ? data.total + aboveList : null}
        />
        {featured.length > 0 && firstPage && (
          <ResultsRegion>
            <FeaturedCompetitions items={featured} />
          </ResultsRegion>
        )}
        {/* Suggestions belong to the same answer as the list: they dim with it while a change loads. */}
        {data?.suggestions && (
          <ResultsRegion>
            <Recommendations items={suggested} />
          </ResultsRegion>
        )}
        {data && filtered && (
          <TrackSearch
            signature={query.replace(/(^|&)page=\d+/, "")}
            empty={data.total === 0}
            hasQuery={Boolean(q)}
            category={typeof sp.category === "string" ? sp.category : undefined}
          />
        )}
        <section aria-labelledby="results-title" className="mt-7">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="results-title" className="text-[15px] font-semibold text-ink">
              {data ? (
                <span className="tabular">
                  {data.total} cuộc thi{filtered ? " phù hợp" : suggested.length > 0 || featured.length > 0 ? " khác" : ""}
                </span>
              ) : (
                "Kết quả"
              )}
            </h2>
            <ResultsStatus order={data && data.total > 0 ? order : null} />
          </div>
          <ResultsRegion>
            {failed && (
              <ServerLoadFailed title="Không tải được danh sách cuộc thi">
                Máy chủ dữ liệu đang tạm thời không phản hồi. Bấm “Thử lại” để tải lại với tìm kiếm và bộ lọc hiện tại.
              </ServerLoadFailed>
            )}
            {data && data.items.length === 0 && pastMatches > 0 && (
              // Nothing open matches, but past competitions do: an honest "not now", not "nothing like this".
              <EmptyState
                title="Không có cuộc thi còn hạn đăng ký phù hợp"
                action={
                  <>
                    <ButtonLink href={`/?${allStatuses}`} variant="secondary" size="sm">Xem {pastMatches} cuộc thi đã đóng đăng ký</ButtonLink>
                    <ButtonLink href="/" variant="ghost" size="sm">Xóa tìm kiếm và bộ lọc</ButtonLink>
                  </>
                }
              >
                Có {pastMatches} cuộc thi đã đóng đăng ký hoặc đã kết thúc khớp với tìm kiếm này.
              </EmptyState>
            )}
            {data && data.items.length === 0 && pastMatches === 0 && openAbove > 0 && (
              <EmptyState
                title="Không còn cuộc thi nào khác còn hạn đăng ký"
                action={<ButtonLink href="/?status=all" variant="secondary" size="sm">Xem cả cuộc thi đã kết thúc</ButtonLink>}
              >
                Các cuộc thi còn hạn đăng ký đều đang hiển thị ở trên. Nếu bạn biết một cuộc thi chưa có ở đây, hãy{" "}
                <Link className="link" href="/submit">gửi thông tin cho chúng tôi</Link>.
              </EmptyState>
            )}
            {data && data.items.length === 0 && pastMatches === 0 && openAbove === 0 && (
              <EmptyState
                title={filtered ? "Không có cuộc thi phù hợp" : "Chưa có cuộc thi nào còn hạn đăng ký"}
                action={
                  filtered ? (
                    <ButtonLink href="/" variant="secondary" size="sm">Xóa tìm kiếm và bộ lọc</ButtonLink>
                  ) : (
                    <ButtonLink href="/?status=all" variant="secondary" size="sm">Xem cả cuộc thi đã kết thúc</ButtonLink>
                  )
                }
              >
                {filtered ? "Thử bỏ bớt bộ lọc hoặc dùng từ khóa ngắn hơn. " : ""}
                Nếu bạn biết một cuộc thi chưa có ở đây, hãy <Link className="link" href="/submit">gửi thông tin cho chúng tôi</Link>.
              </EmptyState>
            )}
            {data && data.items.length > 0 && (
              <ul className="card-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {data.items.map((c, i) => (
                  <li key={c.id} className="min-w-0">
                    <CompetitionCard c={c} priority={i < 3} morph frame />
                  </li>
                ))}
              </ul>
            )}
            {data && data.total > data.page_size && <Pagination page={data.page} pageSize={data.page_size} total={data.total} />}
          </ResultsRegion>
        </section>
      </DiscoveryProvider>
    </div>
  );
}
