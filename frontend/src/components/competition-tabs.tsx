import clsx from "clsx";
import Link from "next/link";

const TABS = [
  { href: "/", label: "Khám phá" },
  { href: "/watching", label: "Đang theo dõi" },
] as const;

/** The two views of the competitions area. They are pages (each has its own address), so links, not ARIA tabs. */
export function CompetitionTabs({ current }: { current: "/" | "/watching" }) {
  return (
    <nav aria-label="Danh sách cuộc thi" className="mt-3 flex gap-1 border-b border-line">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === current ? "page" : undefined}
          className={clsx(
            "-mb-px border-b-2 px-3 py-2 text-[14.5px] transition-colors duration-150",
            t.href === current ? "border-brand font-medium text-ink" : "border-transparent text-ink-2 hover:text-ink",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
