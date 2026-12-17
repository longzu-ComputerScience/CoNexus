"use client";

import clsx from "clsx";
import { ArrowRight, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";

import { CompetitionThumb, StatusLabel } from "@/components/competition-card";
import { TeamCards, type TeamItem } from "@/components/hub/team-rows";
import { LoadFailed } from "@/components/load-failed";
import { Dialog } from "@/components/overlay";
import { Button, ButtonLink, Skeleton } from "@/components/ui";
import { formatDeadline } from "@/lib/format";
import { individualOnly, teammatesHref } from "@/lib/registration";
import { useMedia } from "@/lib/use-media";
import type { CompetitionCard } from "@/lib/types";

export type SeekingItem = CompetitionCard & { interest: { status: string; visible_in_pool: boolean } };

const SHOWN = 4;
const over = (c: SeekingItem) => ["closed", "ended", "cancelled"].includes(c.status);
const open = (c: SeekingItem) => !over(c) && !individualOnly(c);

/**
 * Competitions the person wants a team for, with the teams recruiting in the chosen one beside them: comparing teams
 * across competitions is the task, so nothing covers the list. On a narrow screen the teams open as a dialog.
 */
export function Seeking({ items }: { items: SeekingItem[] }) {
  // The ones with teams to look at first, in the order they came otherwise.
  const list = [...items].sort((a, b) => Number(open(b) && (b.teams_recruiting ?? 0) > 0) - Number(open(a) && (a.teams_recruiting ?? 0) > 0));
  const [all, setAll] = useState(false);
  const [slug, setSlug] = useState<string | null>(null);
  const beside = useMedia("(min-width: 1024px)");
  const firstMore = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (all) firstMore.current?.focus();
  }, [all]);
  const chosen = list.find((c) => c.slug === slug);
  const current = chosen ?? (beside ? list[0] : undefined);
  const shown = all ? list : list.slice(0, SHOWN);
  const rest = list.length - SHOWN;
  return (
    <section className="mt-12" aria-labelledby="seeking">
      <h2 id="seeking" className="text-[20px] font-semibold tracking-tight">Cuộc thi bạn đang tìm đội</h2>
      <div className="mt-4 grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div>
          <ul className="space-y-1.5">
            {shown.map((c, i) => {
              const on = beside && current?.id === c.id;
              const teams = c.teams_recruiting ?? 0;
              return (
                <li key={c.id}>
                  <button type="button" ref={i === SHOWN ? firstMore : undefined} onClick={() => setSlug(c.slug)} aria-haspopup={beside ? undefined : "dialog"} aria-pressed={beside ? on : undefined} aria-controls={beside ? "doi-dang-tuyen" : undefined}
                    className={clsx("group flex w-full items-center gap-3.5 rounded-xl border p-3 text-left transition-colors", on ? "border-brand bg-brand-soft" : "border-line bg-surface hover:border-line-strong")}>
                    <CompetitionThumb c={c} className="size-12" />
                    <span className="min-w-0 flex-1 break-words">
                      <span className="line-clamp-2 text-[15px] font-semibold leading-snug text-ink">{c.title}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-ink-3">
                        {open(c) && teams > 0 ? <span className="font-medium text-brand-ink">{teams} đội đang tuyển</span> : c.status !== "open" ? <StatusLabel status={c.status} /> : null}
                        {c.deadline && <span className="tabular">Hạn {formatDeadline(c.deadline)}</span>}
                      </span>
                    </span>
                    <ChevronRight aria-hidden className={clsx("size-4 shrink-0 transition-transform", on ? "text-brand-ink" : "text-ink-3 group-hover:translate-x-0.5")} />
                  </button>
                </li>
              );
            })}
          </ul>
          {!all && rest > 0 && <Button variant="ghost" className="mt-2" onClick={() => setAll(true)}>Xem thêm {rest} cuộc thi</Button>}
        </div>
        {beside && current && (
          <div id="doi-dang-tuyen" role="region" aria-label={`Đội đang tuyển cho ${current.title}`} aria-live="polite" className="sticky top-20 rounded-xl border border-line bg-surface p-5">
            <div key={current.id} className="animate-in"><Recruiting c={current} /></div>
          </div>
        )}
      </div>
      {!beside && (
        <Dialog scrollBody open={Boolean(chosen)} onOpenChange={(v) => !v && setSlug(null)} fallbackFocus="teams-heading" title={chosen && !open(chosen) ? "Thông tin dự thi" : "Đội đang tuyển"}>
          {chosen && <div className="pb-5"><Recruiting key={chosen.id} c={chosen} /></div>}
        </Dialog>
      )}
    </section>
  );
}

function Recruiting({ c }: { c: SeekingItem }) {
  // Cards omit source conflicts: sources may disagree on the team size of a competition listed as individual only.
  const check = useSWR<{ conflicts: string[] }>(c.team_max === 1 && !over(c) ? `/api/competitions/${c.slug}?compact=true` : null);
  const conflict = check.data?.conflicts?.includes("team_size");
  const known = { ...c, conflicts: check.data?.conflicts };
  const solo = individualOnly(known);
  const href = teammatesHref(known).href;
  const { data, error, mutate } = useSWR<{ teams: TeamItem[] }>(over(c) || solo || check.isLoading ? null : `/api/competitions/${c.slug}/teams`);
  const teams = data?.teams.filter((t) => t.recruitment_open && t.members < t.max_members);
  return (
    <div className="text-sm [overflow-wrap:anywhere]">
      <div className="flex items-start justify-between gap-4">
        <p className="min-w-0 text-[17px] font-semibold leading-snug tracking-tight text-ink">{c.title}</p>
        <Link href={href} className="mt-0.5 inline-flex shrink-0 items-center gap-1 font-medium text-brand-ink hover:underline">Xem cuộc thi <ArrowRight aria-hidden className="size-4" /></Link>
      </div>
      {conflict && <p className="mt-1.5 text-ink-2">Các nguồn ghi khác nhau về quy mô đội.</p>}
      {open(c) && !c.interest.visible_in_pool && <p className="mt-1.5 text-ink-3">Bạn đang ẩn khỏi danh sách tìm đội nên các đội chưa thể mời bạn.</p>}
      <div className="mt-4">
        {over(c) ? <p className="text-ink-2">Cuộc thi đã hết hạn đăng ký.</p>
          : check.error ? <LoadFailed error={check.error} retry={() => check.mutate()} />
          : check.isLoading ? <Skeleton className="h-24 rounded-xl" />
          : solo ? <p className="text-ink-2">Cuộc thi dành cho cá nhân.</p>
          : error ? <LoadFailed error={error} retry={() => mutate()} />
          : !teams ? <div className="space-y-2"><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /></div>
          : teams.length ? <TeamCards teams={teams} at={c} />
          : (
            <div className="rounded-xl bg-surface-2 px-5 py-7 text-center">
              <p className="font-medium text-ink">{data?.teams.length ? "Các đội đã đủ người hoặc đã đóng tuyển" : "Chưa có đội nào đang tuyển"}</p>
              <p className="mt-1 text-ink-3">Bạn có thể lập đội trước rồi mời người khác vào.</p>
              <ButtonLink variant="secondary" className="mt-4" href={href}>Lập đội</ButtonLink>
            </div>
          )}
      </div>
    </div>
  );
}
