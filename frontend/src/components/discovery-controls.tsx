"use client";

import clsx from "clsx";
import { Search, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

import { CATEGORY_LABEL } from "@/lib/format";
import { Button, Select } from "./ui";

const CATEGORIES = ["hackathon", "ai_data", "programming", "startup", "case_study", "business", "marketing", "finance",
  "design", "research", "engineering", "science", "communication", "social_impact"];

export function DiscoveryControls({
  initialQuery,
  understood,
}: {
  initialQuery: string;
  understood: { key: string; label: string; soft?: boolean }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(initialQuery);
  const [pending, start] = useTransition();
  const [showFilters, setShowFilters] = useState(false);

  function update(mutate: (sp: URLSearchParams) => void) {
    const sp = new URLSearchParams(params.toString());
    mutate(sp);
    sp.delete("page");
    const s = sp.toString();
    start(() => router.push(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  }

  const cats = params.getAll("category");
  const status = params.get("status") ?? "active";
  const mode = params.get("mode") ?? "";
  const activeCount = cats.length + (mode ? 1 : 0) + (status !== "active" ? 1 : 0) +
    (params.get("free") ? 1 : 0) + (params.get("recruiting") ? 1 : 0) + (params.get("team_size") ? 1 : 0);

  return (
    <div className="mt-5" aria-busy={pending}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          update((sp) => (q.trim() ? sp.set("q", q.trim()) : sp.delete("q")));
        }}
        className="flex gap-2"
      >
        <label htmlFor="q" className="sr-only">Tìm cuộc thi</label>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <input
            id="q"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Ví dụ: cuộc thi AI cho sinh viên UIT, online hoặc tại TP.HCM"
            className="h-11 w-full rounded-md border border-line-strong bg-surface pl-9 pr-9 text-[15px] placeholder:text-ink-3 hover:border-ink-3 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25"
            autoComplete="off"
            enterKeyHint="search"
          />
          {q && (
            <button
              type="button"
              aria-label="Xóa từ khóa"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-3 hover:text-ink"
              onClick={() => {
                setQ("");
                update((sp) => sp.delete("q"));
              }}
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        <Button type="submit" size="lg" loading={pending} className="hidden sm:inline-flex">Tìm</Button>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          className="sm:hidden"
          aria-expanded={showFilters}
          aria-controls="filters"
          onClick={() => setShowFilters((s) => !s)}
          aria-label="Bộ lọc"
        >
          <SlidersHorizontal className="size-4" />
          {activeCount > 0 && <span className="tabular text-[12px]">{activeCount}</span>}
        </Button>
      </form>

      {understood.length > 0 && (
        <p className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[13px] text-ink-3">
          <span>Đã hiểu:</span>
          {understood.map((u) => (
            <span key={u.key + u.label} className="rounded-sm border border-line bg-surface px-1.5 py-0.5 text-ink-2">
              {u.key === "topic" ? u.label.split(", ").map((c) => CATEGORY_LABEL[c] ?? c).join(", ") : u.label}
              {u.soft && <span className="text-ink-3"> (ưu tiên)</span>}
            </span>
          ))}
        </p>
      )}

      <div id="filters" className={clsx("mt-4 space-y-3", !showFilters && "hidden sm:block")}>
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <div className="flex gap-1.5 sm:flex-wrap" role="group" aria-label="Lĩnh vực">
            {CATEGORIES.map((c) => {
              const on = cats.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    update((sp) => {
                      const next = on ? cats.filter((x) => x !== c) : [...cats, c];
                      sp.delete("category");
                      next.forEach((x) => sp.append("category", x));
                    })
                  }
                  className={clsx(
                    "h-8 shrink-0 rounded-full border px-3 text-[13px] transition-colors",
                    on ? "border-brand bg-brand-soft font-medium text-brand-ink" : "border-line-strong bg-surface text-ink-2 hover:border-ink-3",
                  )}
                >
                  {CATEGORY_LABEL[c]}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="f-status">Trạng thái</label>
          <Select id="f-status" value={status} className="h-9 w-auto text-sm" onChange={(e) => update((sp) => (e.target.value === "active" ? sp.delete("status") : sp.set("status", e.target.value)))}>
            <option value="active">Còn hạn đăng ký</option>
            <option value="closing_soon">Sắp hết hạn (≤ 7 ngày)</option>
            <option value="upcoming">Sắp mở đăng ký</option>
            <option value="ended">Đã kết thúc</option>
            <option value="all">Tất cả</option>
          </Select>
          <label className="sr-only" htmlFor="f-mode">Hình thức</label>
          <Select id="f-mode" value={mode} className="h-9 w-auto text-sm" onChange={(e) => update((sp) => (e.target.value ? sp.set("mode", e.target.value) : sp.delete("mode")))}>
            <option value="">Mọi hình thức</option>
            <option value="online">Trực tuyến</option>
            <option value="offline">Trực tiếp</option>
            <option value="hybrid">Kết hợp</option>
          </Select>
          <label className="sr-only" htmlFor="f-size">Quy mô đội</label>
          <Select id="f-size" value={params.get("team_size") ?? ""} className="h-9 w-auto text-sm" onChange={(e) => update((sp) => (e.target.value ? sp.set("team_size", e.target.value) : sp.delete("team_size")))}>
            <option value="">Mọi quy mô</option>
            <option value="1">Thi cá nhân</option>
            <option value="2">Đội 2 người</option>
            <option value="3">Đội 3 người</option>
            <option value="4">Đội 4 người</option>
            <option value="5">Đội 5 người</option>
          </Select>
          <Toggle label="Có đội đang tuyển" on={Boolean(params.get("recruiting"))} onChange={(v) => update((sp) => (v ? sp.set("recruiting", "true") : sp.delete("recruiting")))} />
          <Toggle label="Miễn phí" on={Boolean(params.get("free"))} onChange={(v) => update((sp) => (v ? sp.set("free", "true") : sp.delete("free")))} />
          {activeCount > 0 && (
            <Link href={q ? `/?q=${encodeURIComponent(q)}` : "/"} className="ml-1 text-[13px] text-ink-3 underline underline-offset-4 hover:text-ink">
              Xóa bộ lọc
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={clsx(
        "h-9 rounded-md border px-3 text-sm transition-colors",
        on ? "border-brand bg-brand-soft font-medium text-brand-ink" : "border-line-strong bg-surface text-ink-2 hover:border-ink-3",
      )}
    >
      {label}
    </button>
  );
}

export function Pagination({ page, pageSize, total }: { page: number; pageSize: number; total: number }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const pages = Math.ceil(total / pageSize);
  const href = (p: number) => {
    const sp = new URLSearchParams(params.toString());
    if (p === 1) sp.delete("page");
    else sp.set("page", String(p));
    const s = sp.toString();
    return s ? `${pathname}?${s}` : pathname;
  };
  return (
    <nav className="mt-6 flex items-center justify-between border-t border-line pt-4 text-sm" aria-label="Phân trang">
      {page > 1 ? <Link className="link" href={href(page - 1)}>← Trang trước</Link> : <span />}
      <span className="tabular text-ink-3">Trang {page}/{pages}</span>
      {page < pages ? <Link className="link" href={href(page + 1)}>Trang sau →</Link> : <span />}
    </nav>
  );
}
