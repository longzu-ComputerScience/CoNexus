"use client";

import clsx from "clsx";
import { ArrowUpRight, Check } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";

import { CompetitionThumb } from "@/components/competition-card";
import { LoadFailed } from "@/components/load-failed";
import { Dialog } from "@/components/overlay";
import { ApplicationActions } from "@/components/team/application-actions";
import { Avatar, Skeleton } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import type { ApplicationView, Profile, SkillSummary, TeamView } from "@/lib/types";

type Applicant = Profile & { skills: SkillSummary[]; projects?: { id: string; title: string; user_role: string | null }[] };

/**
 * One answer the person owes: who it is about and when, opening a card in the middle of the screen with what the
 * decision needs. An invitation shows the team; a request shows the person. The card is as tall as what it holds.
 */
export function Decision({ app, kind, onDone }: { app: ApplicationView; kind: "invite" | "review"; onDone: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const invite = kind === "invite";
  return (
    <li className="min-w-0">
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}
        className="group flex h-full w-full items-center gap-3.5 rounded-xl border border-line bg-surface p-3.5 text-left transition-[border-color,box-shadow,translate] duration-(--motion-reveal) hover:-translate-y-px hover:border-line-strong hover:shadow-pop">
        {invite ? <CompetitionThumb c={app.team.competition} className="size-13" /> : <Avatar name={app.user.display_name} size={52} />}
        <span className="min-w-0 flex-1 break-words text-sm text-ink-2">
          {invite ? <><strong className="font-semibold text-ink">{app.team.name}</strong> mời bạn vào đội</> : <><strong className="font-semibold text-ink">{app.user.display_name}</strong> xin vào {app.team.name}</>}
          <span className="mt-0.5 block text-[13px] text-ink-3">
            {app.role && <>{app.role} · </>}<time dateTime={app.created_at}>{timeAgo(app.created_at)}</time>
          </span>
        </span>
        <span aria-hidden className="shrink-0 rounded-md bg-brand-soft px-3 py-1.5 text-[13px] font-medium text-brand-ink transition-colors group-hover:bg-brand-strong group-hover:text-white">Xem</span>
      </button>
      <Dialog scrollBody open={open} onOpenChange={setOpen} fallbackFocus="teams-heading"
        title={invite ? "Lời mời vào đội" : "Xin vào đội của bạn"}
        footer={<ApplicationActions app={app} kind={kind} wide onDone={async () => { await onDone(); setOpen(false); }} />}>
        <div className="space-y-5 pb-5 text-sm [overflow-wrap:anywhere]">
          {invite ? <Invitation app={app} /> : <Request app={app} />}
        </div>
      </Dialog>
    </li>
  );
}

const locked = (e: unknown) => e instanceof ApiError && [403, 404].includes(e.status);

/** What someone wrote, said by them: their face beside a speech bubble. */
function Message({ from, text }: { from?: string; text: string }) {
  return (
    <figure className="flex items-start gap-2.5">
      {from && <Avatar name={from} size={32} />}
      <blockquote className="min-w-0 flex-1 whitespace-pre-wrap rounded-xl rounded-tl-sm bg-surface-2 px-3.5 py-2.5 leading-relaxed text-ink">{text}</blockquote>
      {from && <figcaption className="sr-only">Lời nhắn của {from}</figcaption>}
    </figure>
  );
}

function Invitation({ app }: { app: ApplicationView }) {
  const { data: t, error, isLoading, mutate } = useSWR<TeamView>(`/api/teams/${app.team.id}`);
  const owner = t?.members.find((m) => m.is_owner);
  const c = app.team.competition;
  return (
    <>
      <div className="flex items-center gap-4">
        <CompetitionThumb c={c} className="size-20" />
        <div className="min-w-0">
          <Link href={`/teams/${app.team.id}`} className="text-[20px] font-semibold leading-tight tracking-tight text-ink hover:underline">{app.team.name}</Link>
          <Link href={`/competitions/${c.slug}`} className="mt-1 block text-ink-2 hover:underline">{c.title}</Link>
          {app.role && <p className="mt-1 text-ink-2">Vai trò mời bạn: <span className="font-semibold text-ink">{app.role}</span></p>}
        </div>
      </div>
      {app.message && <Message from={owner?.display_name} text={app.message} />}
      {error ? (locked(error) ? <p className="text-ink-3">Không xem được thông tin đội.</p> : <LoadFailed error={error} retry={() => mutate()} />) : isLoading || !t ? <Skeleton className="h-16 rounded-xl" /> : (
        <>
          {(t.idea || t.looking_for) && (
            <div className="space-y-1.5 leading-relaxed">
              {t.idea && <p className="text-ink">{t.idea}</p>}
              {t.looking_for && <p className="text-ink-2">{t.looking_for}</p>}
            </div>
          )}
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-ink-2"><span className="font-semibold text-ink">{t.members.length}/{t.max_members}</span> thành viên</p>
              <Link href={`/teams/${t.id}`} className="inline-flex items-center gap-1 font-medium text-brand-ink hover:underline">Xem đội <ArrowUpRight aria-hidden className="size-4" /></Link>
            </div>
            <ul className="mt-2.5 space-y-2">
              {t.members.slice(0, 4).map((m) => (
                <li key={m.user_id} className="flex items-center gap-2.5">
                  <Avatar name={m.display_name} size={32} />
                  <span className="min-w-0 flex-1 text-ink">{m.display_name}</span>
                  <span className="text-[13px] text-ink-3">{m.role_title ?? (m.is_owner ? "Trưởng nhóm" : "Thành viên")}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </>
  );
}

const SKILLS = 10;

function Request({ app }: { app: ApplicationView }) {
  const { data: p, error, isLoading, mutate } = useSWR<Applicant>(app.user.handle ? `/api/users/${app.user.handle}` : null);
  const team = useSWR<TeamView>(app.role ? `/api/teams/${app.team.id}` : null);
  const studies = p && [p.major, p.institution?.short_name ?? p.institution?.name ?? p.institution_other, p.study_year && `năm ${p.study_year}`].filter(Boolean).join(" · ");
  const role = team.data?.roles.find((r) => r.title === app.role);
  const wanted = new Set(role?.skills.map((s) => s.skill_id));
  const skills = [...(p?.skills ?? [])].sort((a, b) => Number(wanted.has(b.skill.id)) - Number(wanted.has(a.skill.id)));
  const fits = skills.filter((s) => wanted.has(s.skill.id)).length;
  return (
    <>
      <div className="flex items-center gap-4">
        <Avatar name={app.user.display_name} size={64} />
        <div className="min-w-0 flex-1">
          <p className="text-[20px] font-semibold leading-tight tracking-tight text-ink">{app.user.display_name}</p>
          {studies && <p className="mt-1 text-ink-2">{studies}</p>}
          {p && <Link href={`/u/${p.handle}`} className="mt-1 inline-flex items-center gap-1 font-medium text-brand-ink hover:underline">Xem hồ sơ <ArrowUpRight aria-hidden className="size-4" /></Link>}
        </div>
      </div>
      <div className="flex items-center gap-3 rounded-xl border border-line p-3">
        <CompetitionThumb c={app.team.competition} className="size-11" />
        <div className="min-w-0 flex-1">
          <p className="text-ink">Muốn vào <Link href={`/teams/${app.team.id}?tab=applications`} className="font-semibold hover:underline">{app.team.name}</Link>{app.role && <> với vai trò <span className="font-semibold">{app.role}</span></>}</p>
          <p className="text-[13px] text-ink-3">{app.team.competition.title}</p>
        </div>
      </div>
      {app.message && <Message from={app.user.display_name} text={app.message} />}
      {error ? (locked(error) ? <p className="text-ink-3">Không xem được hồ sơ này.</p> : <LoadFailed error={error} retry={() => mutate()} />) : isLoading ? <Skeleton className="h-16 rounded-xl" /> : p && (
        <>
          {skills.length > 0 ? (
            <div>
              <p className="mb-2 font-medium text-ink">Kỹ năng{fits > 0 && <span className="font-normal text-ink-3">, {fits} khớp với vai trò</span>}</p>
              <ul className="flex flex-wrap gap-1.5">
                {skills.slice(0, SKILLS).map(({ skill }) => {
                  const fit = wanted.has(skill.id);
                  return (
                    <li key={skill.id} className={clsx("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px]", fit ? "bg-brand-soft font-medium text-brand-ink" : "bg-surface-2 text-ink-2")}>
                      {fit && <Check aria-label="khớp vai trò" className="size-3.5" />}{skill.name_vi ?? skill.name}
                    </li>
                  );
                })}
                {skills.length > SKILLS && <li className="px-1 py-1 text-[13px] text-ink-3">và {skills.length - SKILLS} kỹ năng khác</li>}
              </ul>
            </div>
          ) : <p className="text-ink-3">Chưa thêm kỹ năng vào hồ sơ.</p>}
          {Boolean(p.projects?.length) && (
            <div>
              <p className="mb-1.5 font-medium text-ink">Dự án đã làm</p>
              <ul className="space-y-1.5">
                {p.projects!.slice(0, 3).map((x) => <li key={x.id} className="text-ink">{x.title}{x.user_role && <span className="text-ink-3">, {x.user_role}</span>}</li>)}
              </ul>
            </div>
          )}
        </>
      )}
    </>
  );
}
