"use client";

import clsx from "clsx";
import { Loader2, Search, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useOptimistic, useRef, useState, useTransition } from "react";

import { CATEGORY_LABEL, MODE_LABEL } from "@/lib/format";
import { askable } from "./assistant/ask";
import { Sheet } from "./overlay";
import { Button, Select } from "./ui";

const CATEGORIES = ["hackathon", "ai_data", "programming", "startup", "case_study", "business", "marketing", "finance",
  "design", "research", "engineering", "science", "communication", "social_impact"];

// What each field takes in, for someone unsure which to pick (the assistant says it: components/assistant/ask.ts).
const CATEGORY_ABOUT: Record<string, string> = {
  hackathon: "Làm ra sản phẩm chạy được trong thời gian ngắn, thường 24 đến 72 giờ, theo đội.",
  ai_data: "Mô hình học máy, phân tích dữ liệu, ứng dụng AI.",
  programming: "Thuật toán, lập trình thi đấu và làm phần mềm.",
  startup: "Ý tưởng và mô hình kinh doanh mới, thường có vòng gọi vốn thử.",
  case_study: "Giải một bài toán thật của doanh nghiệp rồi thuyết trình.",
  business: "Quản trị, chiến lược, vận hành.",
  marketing: "Thương hiệu, nội dung, chiến dịch truyền thông.",
  finance: "Đầu tư, ngân hàng, kế toán, phân tích tài chính.",
  design: "Đồ họa, sản phẩm, trải nghiệm người dùng, kiến trúc.",
  research: "Đề tài nghiên cứu, bài báo khoa học.",
  engineering: "Điện tử, cơ khí, vi mạch, xây dựng, robot.",
  science: "Toán, lý, hóa, sinh và các môn khoa học.",
  communication: "Viết, nhiếp ảnh, phim, ngoại ngữ, hùng biện.",
  social_impact: "Dự án vì cộng đồng và môi trường.",
};

const STATUS_OPTIONS: [string, string][] = [
  ["active", "Còn hạn đăng ký"],
  ["closing_soon", "Sắp hết hạn (≤ 7 ngày)"],
  ["upcoming", "Sắp mở đăng ký"],
  ["ended", "Đã kết thúc"],
  ["all", "Tất cả"],
];
const SIZE_OPTIONS: [string, string][] = [["1", "Thi cá nhân"], ["2", "Đội 2 người"], ["3", "Đội 3 người"], ["4", "Đội 4 người"], ["5", "Đội 5 người"], ["unknown", "Chưa công bố"]];

/** What started the update in progress: typing in the search box (its icon spins) or a control (the results say so). */
type Source = "query" | "filter";

// Filter, search and page changes are URL navigations inside one transition, so the page can show they are updating.
const Pending = createContext<{ pending: boolean; source: Source; start: (fn: () => void, source: Source) => void }>({
  pending: false,
  source: "filter",
  start: (fn) => fn(),
});

export function DiscoveryProvider({ children }: { children: ReactNode }) {
  const [pending, startTransition] = useTransition();
  const [source, setSource] = useState<Source>("filter");
  const start = (fn: () => void, from: Source) => {
    setSource(from);
    startTransition(fn);
  };
  return <Pending.Provider value={{ pending, source, start }}>{children}</Pending.Provider>;
}

// While new results load, the current ones stay readable and clickable; they only dim if the wait is noticeable.
export function ResultsRegion({ children }: { children: ReactNode }) {
  const { pending } = useContext(Pending);
  return (
    <div aria-busy={pending} className={clsx("transition-opacity", pending ? "opacity-60 delay-200 duration-200" : "duration-100")}>
      {children}
    </div>
  );
}

/**
 * Beside the results heading: "Đang cập nhật" while a filter, a cleared filter or another page is loading (after the
 * same short delay as the dimming, so a fast answer shows nothing), otherwise the sort order. Typing has its own
 * indicator in the search box, so a search shows only that one.
 */
export function ResultsStatus({ order }: { order: string | null }) {
  const { pending, source } = useContext(Pending);
  if (pending && source === "filter") {
    return (
      <span role="status" className="glance-reveal inline-flex items-center gap-1.5 text-[13px] font-medium text-brand-ink">
        <span className="size-1.5 rounded-full bg-brand" aria-hidden />
        Đang cập nhật kết quả…
      </span>
    );
  }
  return order ? <span className="text-[13px] text-ink-3">{order}</span> : null;
}

function useFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { pending, source, start } = useContext(Pending);
  const committed = params.toString();
  // The controls show what was asked for at once, not what the server has answered so far: a chip turns on when it
  // is pressed, even if the new results take a second. They fall back to the URL when the navigation ends.
  const [shown, show] = useOptimistic(committed);
  // The URL updates only when a navigation lands, so a second change made before that builds on the first one.
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!pending) asked.current = null; // settled: the URL is the base again, whatever navigation set it
  }, [committed, pending]);
  useEffect(() => {
    const forget = () => (asked.current = null); // Back/Forward: the page the browser returns to is the base again
    window.addEventListener("popstate", forget);
    return () => window.removeEventListener("popstate", forget);
  }, []);

  // `replace` keeps one history entry for a run of typing instead of one per pause.
  function update(mutate: (sp: URLSearchParams) => void, history: "push" | "replace" = "push", from: Source = "filter") {
    const sp = new URLSearchParams(asked.current ?? window.location.search);
    mutate(sp);
    sp.delete("page");
    const s = sp.toString();
    asked.current = s;
    start(() => {
      show(s);
      router[history](s ? `${pathname}?${s}` : pathname, { scroll: false });
    }, from);
  }

  const view = new URLSearchParams(shown);
  const cats = view.getAll("category");
  const status = view.get("status") ?? "active";
  const mode = view.get("mode") ?? "";
  const size = view.get("team_size") ?? "";
  const free = Boolean(view.get("free"));
  const recruiting = Boolean(view.get("recruiting"));
  const set = (key: string, value: string | null, history: "push" | "replace" = "push", from: Source = "filter") =>
    update((sp) => (value ? sp.set(key, value) : sp.delete(key)), history, from);
  // Every filter off, the search words kept.
  const clear = () =>
    update((sp) => {
      const words = sp.get("q");
      for (const k of [...sp.keys()]) sp.delete(k);
      if (words) sp.set("q", words);
    });
  const toggleCategory = (c: string) =>
    update((sp) => {
      const now = sp.getAll("category");
      const next = now.includes(c) ? now.filter((x) => x !== c) : [...now, c];
      sp.delete("category");
      next.forEach((x) => sp.append("category", x));
    });

  // Every active filter as a removable chip, in the order the controls appear.
  const active: { key: string; label: string; remove: () => void }[] = [
    ...(status !== "active" ? [{ key: "status", label: STATUS_OPTIONS.find(([v]) => v === status)?.[1] ?? status, remove: () => set("status", null) }] : []),
    ...cats.map((c) => ({ key: `c-${c}`, label: CATEGORY_LABEL[c] ?? c, remove: () => toggleCategory(c) })),
    ...(mode ? [{ key: "mode", label: MODE_LABEL[mode] ?? mode, remove: () => set("mode", null) }] : []),
    ...(size ? [{ key: "size", label: SIZE_OPTIONS.find(([v]) => v === size)?.[1] ?? size, remove: () => set("team_size", null) }] : []),
    ...(free ? [{ key: "free", label: "Miễn phí", remove: () => set("free", null) }] : []),
    ...(recruiting ? [{ key: "rec", label: "Có đội đang tuyển", remove: () => set("recruiting", null) }] : []),
  ];
  const q = params.get("q") ?? "";
  const urlQuery = q;
  const clearHref = q ? `/?q=${encodeURIComponent(q)}` : "/";
  return { update, set, clear, toggleCategory, cats, status, mode, size, free, recruiting, active, clearHref, pending, source, urlQuery };
}

type Filters = ReturnType<typeof useFilters>;

export function DiscoveryControls({
  initialQuery,
  understood,
  categoryCounts,
  total,
}: {
  initialQuery: string;
  understood: { key: string; label: string; soft?: boolean }[];
  categoryCounts: Record<string, number> | null;
  total: number | null;
}) {
  const f = useFilters();
  const [sheet, setSheet] = useState(false);
  const live = useLiveQuery(initialQuery, f);
  const q = live.value;

  return (
    <div className="mt-5">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          live.commit();
        }}
        className="flex gap-2"
      >
        <label htmlFor="q" className="sr-only">Tìm cuộc thi</label>
        <div className="relative flex-1">
          {f.pending && f.source === "query" ? (
            <Loader2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-ink-3" aria-hidden />
          ) : (
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
          )}
          <input
            id="q"
            type="search"
            value={q}
            onChange={(e) => live.change(e.target.value, (e.nativeEvent as InputEvent).isComposing)}
            onCompositionStart={() => live.composing(true)}
            onCompositionEnd={(e) => live.composing(false, e.currentTarget.value)}
            aria-describedby="results-title"
            placeholder="Ví dụ: cuộc thi AI cho sinh viên UIT, online hoặc tại TP.HCM"
            className="h-11 w-full rounded-md border border-line-strong bg-surface pl-9 pr-9 text-[15px] placeholder:text-ink-3 hover:border-ink-3 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25 [&::-webkit-search-cancel-button]:hidden"
            autoComplete="off"
            enterKeyHint="search"
          />
          {q && (
            <button
              type="button"
              aria-label="Xóa từ khóa"
              className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded text-ink-3 hover:text-ink"
              onClick={() => live.clear()}
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          className="px-3.5 sm:hidden"
          aria-haspopup="dialog"
          onClick={() => setSheet(true)}
          aria-label={f.active.length ? `Bộ lọc, đang bật ${f.active.length}` : "Bộ lọc"}
        >
          <SlidersHorizontal className="size-4" />
          {f.active.length > 0 && <span className="tabular grid size-5 place-items-center rounded-full bg-brand-strong text-[11px] text-white">{f.active.length}</span>}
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

      {/* Wide screens: every control in view. */}
      <div className="mt-4 hidden space-y-3 sm:block">
        <CategoryChips f={f} counts={categoryCounts} />
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelects f={f} />
          <Toggle label="Có đội đang tuyển" on={f.recruiting} onChange={(v) => f.set("recruiting", v ? "true" : null)} />
          <Toggle label="Miễn phí" on={f.free} onChange={(v) => f.set("free", v ? "true" : null)} />
          {f.active.length > 0 && (
            <Link href={f.clearHref} data-own-pending onNavigate={(e) => { e.preventDefault(); f.clear(); }} className="ml-1 text-[13px] text-ink-3 underline underline-offset-4 hover:text-ink">Xóa bộ lọc</Link>
          )}
        </div>
      </div>

      {/* Phones: the controls live in a sheet; what is active stays visible and removable here. */}
      {f.active.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 sm:hidden" aria-label="Bộ lọc đang bật">
          {f.active.map((a) => (
            <button
              key={a.key}
              type="button"
              onClick={a.remove}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-brand bg-brand-soft pl-3 pr-2 text-[13px] font-medium text-brand-ink"
              aria-label={`Bỏ lọc: ${a.label}`}
            >
              {a.label}
              <X className="size-3.5" aria-hidden />
            </button>
          ))}
          <Link href={f.clearHref} data-own-pending onNavigate={(e) => { e.preventDefault(); f.clear(); }} className="px-1.5 text-[13px] text-ink-3 underline underline-offset-4">Xóa tất cả</Link>
        </div>
      )}
      <Sheet
        open={sheet}
        onOpenChange={setSheet}
        title="Bộ lọc"
        footer={
          <div className="flex gap-2">
            {f.active.length > 0 && (
              <Link href={f.clearHref} data-own-pending onNavigate={(e) => { e.preventDefault(); f.clear(); }} className="inline-flex h-11 items-center px-3 text-sm text-ink-2 underline underline-offset-4">Xóa tất cả</Link>
            )}
            <Button size="lg" className="flex-1" loading={f.pending} onClick={() => setSheet(false)}>
              {total === null ? "Xem kết quả" : `Xem ${total} cuộc thi`}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          <fieldset>
            <legend className="mb-2 text-[13px] font-medium text-ink-2">Lĩnh vực</legend>
            <CategoryChips f={f} counts={categoryCounts} />
          </fieldset>
          <fieldset className="grid gap-3">
            <legend className="mb-2 text-[13px] font-medium text-ink-2">Thời hạn, hình thức, quy mô</legend>
            <FilterSelects f={f} stacked />
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Toggle label="Có đội đang tuyển" on={f.recruiting} onChange={(v) => f.set("recruiting", v ? "true" : null)} />
            <Toggle label="Miễn phí" on={f.free} onChange={(v) => f.set("free", v ? "true" : null)} />
          </div>
        </div>
      </Sheet>
    </div>
  );
}

const TYPING_PAUSE_MS = 300;
// A Vietnamese or other IME holds a word open while it is being composed; wait longer before searching mid-word.
const COMPOSING_PAUSE_MS = 1000;
// A search that stays on screen this long has been read: the next change starts a new history entry.
const SETTLED_MS = 1500;

/**
 * The search box searches as the person types. Each pause in typing updates the URL (the source of truth for the
 * results), so the server runs the same hybrid search as before; Enter searches at once. The first update of a run
 * of typing adds one history entry, later ones replace it, so Back returns to the previous search in one step; a run
 * ends when its results have stayed on screen for a moment, or on Enter. When
 * the URL changes from elsewhere (Back/Forward, a link), the box shows what the URL says.
 */
function useLiveQuery(initial: string, f: Filters) {
  const [value, setValue] = useState(initial);
  const [seenUrl, setSeenUrl] = useState(f.urlQuery);
  // Queries this box itself sent: a URL change to one of them is our own navigation landing, not an outside change.
  const [sent, setSent] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typing = useRef(false); // a run of typing has already added its history entry
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composingNow = useRef(false);

  if (f.urlQuery !== seenUrl) {
    setSeenUrl(f.urlQuery);
    if (!sent.includes(f.urlQuery)) setValue(f.urlQuery);
    // Our latest query has landed: anything that changes the URL from now on comes from elsewhere.
    else if (f.urlQuery === sent.at(-1)) setSent([]);
  }

  function cancel() {
    if (timer.current) clearTimeout(timer.current);
    if (settle.current) clearTimeout(settle.current);
    timer.current = settle.current = null;
  }
  function send(text: string, endOfRun: boolean) {
    cancel();
    const query = text.trim();
    const current = new URLSearchParams(window.location.search).get("q") ?? "";
    if (query !== current) {
      setSent((list) => [...list.slice(-9), query]);
      f.set("q", query || null, typing.current ? "replace" : "push", "query");
      typing.current = true;
    }
    if (endOfRun) typing.current = false;
    else settle.current = setTimeout(() => (typing.current = false), SETTLED_MS);
  }

  useEffect(() => {
    // Back/Forward: show the query of the page the browser returned to, and start a new run of typing.
    const onPop = () => {
      cancel();
      typing.current = false;
      setValue(new URLSearchParams(window.location.search).get("q") ?? "");
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      cancel();
    };
  }, []);

  return {
    value,
    change(next: string, composing: boolean) {
      setValue(next);
      cancel();
      const wait = composing || composingNow.current ? COMPOSING_PAUSE_MS : TYPING_PAUSE_MS;
      timer.current = setTimeout(() => send(next, false), wait);
    },
    composing(on: boolean, text?: string) {
      composingNow.current = on;
      if (!on && text !== undefined) {
        cancel();
        timer.current = setTimeout(() => send(text, false), TYPING_PAUSE_MS);
      }
    },
    commit: () => send(value, true),
    clear() {
      setValue("");
      send("", true);
    },
  };
}

function CategoryChips({ f, counts }: { f: Filters; counts: Record<string, number> | null }) {
  // While browsing, a category with no competition under the other filters is hidden: it can only lead to an
  // empty page. With a free-text query there are no counts and every category stays available.
  const shown = CATEGORIES.filter((c) => counts === null || (counts[c] ?? 0) > 0 || f.cats.includes(c));
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lĩnh vực">
      {shown.map((c) => {
        const on = f.cats.includes(c);
        const n = counts?.[c];
        return (
          <button
            key={c}
            type="button"
            aria-pressed={on}
            onClick={() => f.toggleCategory(c)}
            {...askable({ kind: "note", title: CATEGORY_LABEL[c], lines: [CATEGORY_ABOUT[c], n === undefined ? "" : on ? `Đang lọc theo lĩnh vực này: ${n} cuộc thi.` : `${n} cuộc thi khớp với các bộ lọc khác đang bật.`].filter(Boolean), question: `Gợi ý cuộc thi ${CATEGORY_LABEL[c]} còn hạn đăng ký` })}
            className={clsx(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors",
              on ? "border-brand bg-brand-soft font-medium text-brand-ink" : "border-line-strong bg-surface text-ink-2 hover:border-ink-3",
            )}
          >
            {CATEGORY_LABEL[c]}
            {n !== undefined && <span className={clsx("tabular text-[12px]", on ? "text-brand-ink" : "text-ink-3")}>{n}</span>}
          </button>
        );
      })}
    </div>
  );
}

function FilterSelects({ f, stacked }: { f: Filters; stacked?: boolean }) {
  const cls = clsx("h-9 text-sm", stacked ? "w-full h-11" : "w-auto");
  const id = (s: string) => `${stacked ? "m" : "d"}-${s}`;
  return (
    <>
      <label className="sr-only" htmlFor={id("status")}>Trạng thái đăng ký</label>
      <Select id={id("status")} value={f.status} className={cls} onChange={(e) => f.set("status", e.target.value === "active" ? null : e.target.value)}>
        {STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select>
      <label className="sr-only" htmlFor={id("mode")}>Hình thức</label>
      <Select id={id("mode")} value={f.mode} className={cls} onChange={(e) => f.set("mode", e.target.value || null)}>
        <option value="">Mọi hình thức</option>
        <option value="online">Trực tuyến</option>
        <option value="offline">Trực tiếp</option>
        <option value="hybrid">Kết hợp</option>
      </Select>
      <label className="sr-only" htmlFor={id("size")}>Quy mô đội</label>
      <Select id={id("size")} value={f.size} className={cls} onChange={(e) => f.set("team_size", e.target.value || null)}>
        <option value="">Mọi quy mô</option>
        {SIZE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select>
    </>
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
  const router = useRouter();
  const { start } = useContext(Pending);
  // Through the results' own update (dimmed list, "Đang cập nhật"), not a bare navigation that shows nothing.
  const go = (to: string) => (e: { preventDefault: () => void }) => {
    e.preventDefault();
    start(() => router.push(to), "filter");
  };
  const pages = Math.ceil(total / pageSize);
  const href = (p: number) => {
    const sp = new URLSearchParams(params.toString());
    if (p === 1) sp.delete("page");
    else sp.set("page", String(p));
    const s = sp.toString();
    return s ? `${pathname}?${s}` : pathname;
  };
  return (
    <nav className="mt-8 flex items-center justify-between border-t border-line pt-4 text-sm" aria-label="Phân trang">
      {page > 1 ? <Link className="link" data-own-pending href={href(page - 1)} onNavigate={go(href(page - 1))}>← Trang trước</Link> : <span />}
      <span className="tabular text-ink-3">Trang {page}/{pages}</span>
      {page < pages ? <Link className="link" data-own-pending href={href(page + 1)} onNavigate={go(href(page + 1))}>Trang sau →</Link> : <span />}
    </nav>
  );
}
