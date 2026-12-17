import Link from "next/link";

import { Badge } from "@/components/ui";
import { Seats } from "@/components/team/seats";

export type TeamItem = { id: string; slug: string; name: string; idea: string | null; members: number; max_members: number; recruitment_open: boolean; open_roles: { title: string; open: number }[] };

export function TeamRows({ teams }: { teams: TeamItem[] }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
      {teams.map((t) => (
        <li key={t.id} className="relative px-4 py-3.5 transition-colors duration-(--motion-press) hover:bg-surface-2 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-brand">
          <div className="flex items-baseline justify-between gap-3">
            <Link href={`/teams/${t.id}`} className="min-w-0 break-words font-medium outline-none after:absolute after:inset-0">{t.name}</Link>
            <span className="tabular shrink-0 text-[13px] text-ink-3">{t.members}/{t.max_members} thành viên</span>
          </div>
          {t.idea && <p className="mt-1 line-clamp-2 break-words text-sm text-ink-2">{t.idea}</p>}
          <p className="mt-1.5 break-words text-[13px] text-ink-3">
            {!t.recruitment_open
              ? t.members >= t.max_members ? "Đã đủ người" : "Đã đóng tuyển"
              : t.open_roles.length
                ? <>Cần: {t.open_roles.map((r) => (r.open > 1 ? `${r.title} (${r.open})` : r.title)).join(", ")}</>
                : "Đang tuyển thành viên"}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Recruiting teams to compare side by side: the idea first, then the roles still open, with the seats in view. */
export function TeamCards({ teams }: { teams: TeamItem[] }) {
  return (
    <ul className="divide-y divide-line">
      {teams.map((t) => (
        <li key={t.id} className="group relative py-4 first:pt-0 last:pb-0 has-[a:focus-visible]:rounded-md has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-4 has-[a:focus-visible]:outline-brand">
          <div className="flex items-center justify-between gap-3">
            <Link href={`/teams/${t.id}`} className="min-w-0 break-words text-[15px] font-semibold text-ink outline-none after:absolute after:inset-0 group-hover:underline">{t.name}</Link>
            <Seats taken={t.members} of={t.max_members} />
          </div>
          {t.idea && <p className="mt-1 line-clamp-3 break-words leading-relaxed text-ink-2">{t.idea}</p>}
          {t.open_roles.length > 0 && (
            <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[13px] text-ink-3">
              Cần {t.open_roles.map((r) => <Badge key={r.title} tone="brand">{r.open > 1 ? `${r.title} (${r.open})` : r.title}</Badge>)}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
