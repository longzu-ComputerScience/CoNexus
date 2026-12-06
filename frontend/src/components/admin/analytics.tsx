"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";

import { Button, EmptyState, Input, Skeleton } from "@/components/ui";
import { CATEGORY_LABEL } from "@/lib/format";

type Summary = {
  range: { start: string; end: string; timezone: string };
  series: { day: string; views: number; registration_clicks: number }[];
  top_competitions: { slug: string; title: string; views: number; registration_clicks: number }[];
  categories: { category: string; views: number }[];
  search: { total: number; empty: number };
  funnel: Record<string, number>;
  review: { created: number; resolved: number };
  events_stored: number;
};

/** What each number means; shown next to it so nobody reads a click as a registration. */
const FUNNEL: { key: string; label: string; note: string }[] = [
  { key: "competition_views", label: "Lượt xem trang cuộc thi", note: "Mỗi tab hoặc tài khoản tính một lần cho một cuộc thi mỗi ngày." },
  { key: "registration_clicks", label: "Lượt bấm link đăng ký của ban tổ chức", note: "Không phải số đăng ký thành công: việc đăng ký diễn ra trên trang của ban tổ chức." },
  { key: "rules_clicks", label: "Lượt mở thể lệ", note: "" },
  { key: "watches_added", label: "Lượt theo dõi mới", note: "" },
  { key: "teams_created", label: "Đội được tạo", note: "Không tính đội do tài khoản quản trị tạo." },
  { key: "invitations_sent", label: "Lời mời vào đội đã gửi", note: "" },
  { key: "invitations_accepted", label: "Lời mời được chấp nhận", note: "Tính theo ngày gửi lời mời." },
  { key: "members_joined", label: "Thành viên gia nhập đội", note: "Không tính người tạo đội." },
];

function shift(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function AnalyticsView() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const start = params.get("start") ?? "";
  const end = params.get("end") ?? "";
  const qs = new URLSearchParams({ ...(start ? { start } : {}), ...(end ? { end } : {}) });
  const { data, error } = useSWR<Summary>(`/api/admin/analytics${qs.size ? `?${qs}` : ""}`);
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(end);
  const go = (s: string, e: string) => router.replace(`${pathname}?${new URLSearchParams({ start: s, end: e })}`, { scroll: false });
  const today = data?.range.end ?? new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-8 px-4 py-6 sm:px-6">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => { e.preventDefault(); if (from && to) go(from, to); }}
        aria-label="Khoảng thời gian"
      >
        {[7, 30, 90].map((n) => (
          <Button key={n} type="button" size="sm" variant="secondary" onClick={() => { const s = shift(today, -(n - 1)); setFrom(s); setTo(today); go(s, today); }}>{n} ngày</Button>
        ))}
        <label className="text-[13px] text-ink-3">Từ<Input type="date" className="mt-1 h-8 w-auto text-[13px]" value={from || data?.range.start || ""} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-[13px] text-ink-3">Đến<Input type="date" className="mt-1 h-8 w-auto text-[13px]" value={to || data?.range.end || ""} onChange={(e) => setTo(e.target.value)} /></label>
        <Button type="submit" size="sm">Xem</Button>
        {data && <p className="w-full text-[12px] text-ink-3">Từ {data.range.start} đến {data.range.end}, theo giờ Việt Nam. Không tính bot, tải trước và tài khoản quản trị.</p>}
      </form>

      {error ? <p className="text-ink-2">{(error as Error).message}</p> : !data ? <Skeleton className="h-64" /> : (
        <>
          <section aria-labelledby="funnel">
            <h2 id="funnel" className="text-[15px] font-semibold">Từ xem đến lập đội</h2>
            <dl className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
              {FUNNEL.map((f) => (
                <div key={f.key} className="flex gap-4 px-4 py-2.5">
                  <dd className="tabular w-14 shrink-0 text-right text-[17px] font-semibold">{data.funnel[f.key] ?? 0}</dd>
                  <dt className="min-w-0 text-[14px]">{f.label}{f.note && <span className="block text-[12px] text-ink-3">{f.note}</span>}</dt>
                </div>
              ))}
            </dl>
          </section>

          <section aria-labelledby="daily">
            <h2 id="daily" className="text-[15px] font-semibold">Lượt xem trang cuộc thi theo ngày</h2>
            {data.funnel.competition_views === 0 ? (
              <EmptyState title="Chưa có lượt xem nào trong khoảng này">
                Lượt xem được tính một lần cho mỗi cuộc thi trong ngày theo tài khoản hoặc tab trình duyệt. Hiện có {data.events_stored} sự kiện được lưu.
              </EmptyState>
            ) : <DailyChart series={data.series} />}
          </section>

          <div className="grid gap-8 lg:grid-cols-2">
            <section aria-labelledby="top">
              <h2 id="top" className="text-[15px] font-semibold">Cuộc thi được xem nhiều</h2>
              {data.top_competitions.length === 0 ? <p className="mt-2 text-[14px] text-ink-3">Chưa có dữ liệu.</p> : (
                <table className="mt-2 w-full text-left text-[13px]">
                  <thead className="text-[12px] text-ink-3"><tr><th className="py-1.5 font-medium">Cuộc thi</th><th className="py-1.5 text-right font-medium">Lượt xem</th><th className="py-1.5 text-right font-medium">Bấm đăng ký</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {data.top_competitions.map((t) => (
                      <tr key={t.slug}><td className="py-1.5 pr-2"><a className="hover:underline" href={`/competitions/${t.slug}`}>{t.title}</a></td><td className="tabular py-1.5 text-right">{t.views}</td><td className="tabular py-1.5 text-right">{t.registration_clicks}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <section aria-labelledby="cats">
              <h2 id="cats" className="text-[15px] font-semibold">Lĩnh vực được quan tâm</h2>
              {data.categories.length === 0 ? <p className="mt-2 text-[14px] text-ink-3">Chưa có dữ liệu.</p> : (
                <table className="mt-2 w-full text-left text-[13px]">
                  <thead className="text-[12px] text-ink-3"><tr><th className="py-1.5 font-medium">Lĩnh vực</th><th className="py-1.5 text-right font-medium">Lượt xem</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {data.categories.map((c) => <tr key={c.category}><td className="py-1.5">{CATEGORY_LABEL[c.category] ?? c.category}</td><td className="tabular py-1.5 text-right">{c.views}</td></tr>)}
                  </tbody>
                </table>
              )}
              <p className="mt-2 text-[12px] text-ink-3">Một cuộc thi thuộc nhiều lĩnh vực được tính cho từng lĩnh vực.</p>
            </section>
          </div>

          <div className="grid gap-8 lg:grid-cols-2">
            <section aria-labelledby="search">
              <h2 id="search" className="text-[15px] font-semibold">Tìm kiếm</h2>
              <p className="mt-1 text-[14px]">
                {data.search.total === 0 ? "Chưa có lượt tìm kiếm nào được ghi." : <>{data.search.total} lượt tìm, trong đó <strong>{data.search.empty}</strong> lượt không có kết quả ({Math.round((100 * data.search.empty) / data.search.total)}%).</>}
              </p>
              <p className="text-[12px] text-ink-3">Không lưu nội dung từ khóa, chỉ lưu có kết quả hay không và bộ lọc lĩnh vực.</p>
            </section>
            <section aria-labelledby="moderation">
              <h2 id="moderation" className="text-[15px] font-semibold">Khối lượng kiểm duyệt</h2>
              <p className="mt-1 text-[14px]">{data.review.created} mục mới vào hàng chờ, {data.review.resolved} mục đã xử lý trong khoảng này.</p>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

/** One series, so no legend; each column has a tooltip and the numbers are also in a table. */
function DailyChart({ series }: { series: Summary["series"] }) {
  const max = Math.max(1, ...series.map((s) => s.views));
  const W = 720, H = 160, pad = 24, gap = 2;
  const bw = Math.max(2, (W - pad) / series.length - gap);
  const label = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return (
    <figure className="mt-2">
      <svg viewBox={`0 0 ${W} ${H + 20}`} className="h-auto w-full" role="img" aria-label={`Lượt xem theo ngày, cao nhất ${max} lượt`}>
        <line x1={pad} x2={W} y1={H} y2={H} stroke="var(--color-line)" />
        <text x={pad - 4} y={10} textAnchor="end" className="fill-ink-3 text-[10px]">{max}</text>
        {series.map((s, i) => {
          const x = pad + i * (bw + gap);
          const h = (s.views / max) * (H - 12);
          return (
            <g key={s.day}>
              <title>{`${label(s.day)}: ${s.views} lượt xem, ${s.registration_clicks} lượt bấm đăng ký`}</title>
              <rect x={x} y={0} width={bw + gap} height={H} fill="transparent" />
              {s.views > 0 && <rect x={x} y={H - h} width={bw} height={h} rx={Math.min(4, bw / 2)} fill="var(--color-brand)" />}
              {(i === 0 || i === series.length - 1 || (series.length > 14 && i % 7 === 0)) && (
                <text x={x + bw / 2} y={H + 14} textAnchor="middle" className="fill-ink-3 text-[10px]">{label(s.day)}</text>
              )}
            </g>
          );
        })}
      </svg>
      <details className="mt-1 text-[13px]">
        <summary className="cursor-pointer text-ink-2">Xem dạng bảng</summary>
        <table className="mt-2 w-full max-w-md text-left">
          <thead className="text-[12px] text-ink-3"><tr><th className="py-1 font-medium">Ngày</th><th className="py-1 text-right font-medium">Lượt xem</th><th className="py-1 text-right font-medium">Bấm đăng ký</th></tr></thead>
          <tbody className="divide-y divide-line">
            {series.map((s) => <tr key={s.day}><td className="py-1">{label(s.day)}</td><td className="tabular py-1 text-right">{s.views}</td><td className="tabular py-1 text-right">{s.registration_clicks}</td></tr>)}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
