"use client";

import clsx from "clsx";
import { Crown, MessageSquare, UserPlus } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";

import { CompetitionThumb, StatusLabel } from "@/components/competition-card";
import { POOL_STATUSES } from "@/components/hub/interest-dialog";
import { LoadFailed } from "@/components/load-failed";
import { RequireLogin } from "@/components/require-login";
import { ApplicationActions } from "@/components/team/application-actions";
import { Decision } from "@/components/team/decision";
import { Seats } from "@/components/team/seats";
import { Seeking, type SeekingItem } from "@/components/team/seeking";
import { ButtonLink, EmptyState, Skeleton } from "@/components/ui";
import { formatDeadline, timeAgo } from "@/lib/format";
import type { ApplicationView, CompetitionCard } from "@/lib/types";

type MyTeam = {
  id: string;
  slug: string;
  name: string;
  status: string;
  is_owner: boolean;
  my_role: string | null;
  members: number;
  max_members: number;
  pending_requests: number;
  chat_unread: number;
  competition: CompetitionCard;
};
type Apps = { invitations: ApplicationView[]; requests: ApplicationView[]; to_review: ApplicationView[] };
type Interests = { items: SeekingItem[] };

const PAST = new Set(["ended", "cancelled"]);
const SHOWN = 2; // the latest answers per group; the rest are one link away, on the matching tab of /me/invitations

/**
 * The person's competition work in one place, in the order it asks something of them: answers they owe (invitations
 * to a team, requests to join a team they lead), the teams they are in, their own requests still waiting for a team,
 * the competitions where they are in the list of people looking for a team, and teams of competitions that are over.
 * Each part loads and fails on its own, so one failed read never hides the others or reads as "nothing here".
 */
function MyTeams() {
  const teams = useSWR<{ teams: MyTeam[] }>("/api/me/teams");
  const apps = useSWR<Apps>("/api/me/applications");
  const interests = useSWR<Interests>("/api/me/interests");

  const list = teams.data?.teams ?? [];
  const active = list.filter((t) => !PAST.has(t.competition.status));
  const past = list.filter((t) => PAST.has(t.competition.status));
  const invites = latestFirst((apps.data?.invitations ?? []).filter((a) => a.status === "pending"));
  const review = latestFirst(apps.data?.to_review ?? []);
  const sent = (apps.data?.requests ?? []).filter((a) => a.status === "pending");
  const inTeam = new Set(list.map((t) => t.competition.slug));
  const seeking = (interests.data?.items ?? []).filter(
    (i) => POOL_STATUSES.includes(i.interest.status) && !inTeam.has(i.slug) && !PAST.has(i.status),
  );
  const refresh = () => Promise.all([teams.mutate(), apps.mutate(), interests.mutate()]);
  const settled = teams.data && apps.data && interests.data;
  const nothing =
    settled && list.length === 0 && invites.length === 0 && review.length === 0 && sent.length === 0 && seeking.length === 0;
  // What needs an answer sits above the teams: draw both together so it cannot appear later and push the list down.
  if ((!teams.data && !teams.error) || (!apps.data && !apps.error)) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 px-4 pb-16 pt-8 sm:px-6">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="mt-6 h-40" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 id="teams-heading" tabIndex={-1} className="text-[28px] font-semibold tracking-tight">Đội của tôi</h1>
        <Link href="/me/invitations" className="link text-sm">Lời mời và kết nối</Link>
      </div>

      {nothing ? (
        <div className="mt-6">
          <EmptyState title="Bạn chưa tham gia đội nào" action={<ButtonLink href="/">Tìm cuộc thi</ButtonLink>}>
            Chọn một cuộc thi để tạo đội, xin vào đội đang tuyển hoặc tham gia danh sách tìm đội.
          </EmptyState>
        </div>
      ) : (
        <>
          {apps.error && !apps.data ? (
            <LoadFailed className="mt-6" error={apps.error} retry={() => apps.mutate()} />
          ) : (
            (invites.length > 0 || review.length > 0) && (
              <section className="mt-7" aria-labelledby="todo">
                <h2 id="todo" className={H2}>Cần bạn trả lời</h2>
                {invites.length > 0 && (
                  <AnswerGroup id="todo-invites" title="Lời mời vào đội" total={invites.length} all={{ href: "/me/invitations?tab=invites", label: "lời mời" }}>
                    {invites.slice(0, SHOWN).map((a) => (
                      <Decision key={a.id} app={a} kind="invite" onDone={refresh} />
                    ))}
                  </AnswerGroup>
                )}
                {review.length > 0 && (
                  <AnswerGroup id="todo-review" title="Xin vào đội của bạn" total={review.length} all={{ href: "/me/invitations?tab=review", label: "yêu cầu" }}>
                    {review.slice(0, SHOWN).map((a) => (
                      <Decision key={a.id} app={a} kind="review" onDone={refresh} />
                    ))}
                  </AnswerGroup>
                )}
              </section>
            )
          )}

          <section className="mt-12" aria-labelledby="active">
            <h2 id="active" className={H2}>Đội đang tham gia</h2>
            {teams.error && !teams.data ? (
              <LoadFailed className="mt-3" error={teams.error} retry={() => teams.mutate()} />
            ) : !teams.data ? (
              <Skeleton className="mt-3 h-28" />
            ) : active.length === 0 ? (
              <p className="mt-2 text-sm text-ink-3">Chưa có đội nào cho cuộc thi đang diễn ra.</p>
            ) : (
              <TeamList teams={active} />
            )}
          </section>

          {sent.length > 0 && (
            <section className="mt-12" aria-labelledby="sent">
              <h2 id="sent" className={H2}>Đang chờ đội duyệt</h2>
              <p className="mt-1 text-[13px] text-ink-3">Yêu cầu xin vào đội bạn đã gửi. Trưởng nhóm sẽ nhận hoặc từ chối.</p>
              <ul className={ANSWERS}>
                {sent.map((a) => (
                  <li key={a.id} className={ANSWER_ROW}>
                    <CompetitionThumb c={a.team.competition} className="size-12 max-sm:hidden" />
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="break-words">
                        <Link href={`/teams/${a.team.id}`} className={NAME}>{a.team.name}</Link>{a.role && <span className="text-ink-2">, vai trò {a.role}</span>}
                      </p>
                      <p className="mt-0.5 break-words text-[13px] text-ink-3">
                        {a.team.competition.title} <span className="whitespace-nowrap">· gửi {timeAgo(a.created_at)}</span>
                      </p>
                    </div>
                    <ApplicationActions app={a} kind="request" onDone={refresh} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {interests.error && !interests.data ? (
            <section className="mt-12" aria-labelledby="seeking">
              <h2 id="seeking" className={H2}>Cuộc thi bạn đang tìm đội</h2>
              <LoadFailed className="mt-3" error={interests.error} retry={() => interests.mutate()} />
            </section>
          ) : (
            seeking.length > 0 && <Seeking items={seeking} />
          )}

          {past.length > 0 && (
            <details className="group mt-12">
              <summary className="cursor-pointer text-[15px] font-semibold text-ink-2 hover:text-ink">
                Cuộc thi đã kết thúc <span className="tabular font-normal text-ink-3">({past.length})</span>
              </summary>
              <TeamList teams={past} quiet />
            </details>
          )}
        </>
      )}
    </div>
  );
}

const H2 = "text-[20px] font-semibold tracking-tight";
const NAME = "font-semibold text-ink hover:underline";
const ANSWERS = "mt-4 divide-y divide-line rounded-xl border border-line bg-surface";
const ANSWER_ROW = "flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4";

/** Newest first, by when it was sent (the API orders invitations but not the requests to review). */
function latestFirst(apps: ApplicationView[]): ApplicationView[] {
  return [...apps].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/**
 * One kind of answer, named and counted (the count is every pending one, not only the rows shown), so an invitation
 * for you never reads like a request to your team. "Xem tất cả" opens the tab of /me/invitations that holds the rest.
 */
function AnswerGroup({ id, title, total, all, children }: { id: string; title: string; total: number; all: { href: string; label: string }; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <h3 id={id} className="text-sm font-semibold text-ink-2">
        {title} <span className="tabular font-normal text-ink-3">({total})</span>
      </h3>
      <ul className="mt-2.5 grid gap-3 md:grid-cols-2" aria-labelledby={id}>{children}</ul>
      {total > SHOWN && (
        <p className="mt-2 text-[13px]">
          <Link href={all.href} className="link">Xem tất cả {total} {all.label}</Link>
        </p>
      )}
    </div>
  );
}

/**
 * The teams themselves, each a card that opens one place: the name is the link and stretches over the whole card.
 * What is waiting inside (requests, unread chat) is the line that stands out; a quiet list is for past competitions.
 */
function TeamList({ teams, quiet }: { teams: MyTeam[]; quiet?: boolean }) {
  return (
    <ul className="mt-4 grid gap-3 lg:grid-cols-2">
      {teams.map((t) => {
        const solo = t.max_members === 1; // an entry made alone: no team role, no seats to count
        const label = t.is_owner ? "Trưởng nhóm" : "Thành viên";
        // A role of its own, not the default title the owner gets ("Trưởng nhóm") repeated.
        const role = t.my_role && t.my_role.toLocaleLowerCase("vi") !== label.toLocaleLowerCase("vi") ? t.my_role : null;
        return (
          <li key={t.id} className={clsx("group relative flex gap-4 rounded-xl border border-line bg-surface p-4 transition-[border-color,box-shadow,translate] duration-(--motion-reveal) hover:-translate-y-px hover:border-line-strong hover:shadow-pop",
            "has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-brand", teams.length === 1 && "lg:col-span-2")}>
            <CompetitionThumb c={t.competition} className={quiet ? "size-14" : "size-20"} />
            <div className="min-w-0 flex-1 break-words">
              <div className="flex items-start justify-between gap-3">
                <Link href={`/teams/${t.id}`} className="min-w-0 text-[17px] font-semibold leading-snug tracking-tight text-ink outline-none after:absolute after:inset-0">{t.name}</Link>
                {!solo && <Seats taken={t.members} of={t.max_members} />}
              </div>
              <p className="mt-0.5 line-clamp-1 text-sm text-ink-2">{t.competition.title}</p>
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-3">
                <span className="inline-flex items-center gap-1 text-ink-2">
                  {!solo && t.is_owner && <Crown className="size-3.5 text-accent" aria-hidden />}
                  {solo ? "Dự thi cá nhân" : <>{label}{role && ` · ${role}`}</>}
                </span>
                <StatusLabel status={t.competition.status} />
                {t.competition.deadline && <span className="tabular">Hạn {formatDeadline(t.competition.deadline)}</span>}
              </p>
              {/* What waits inside the team; the team page opens on it from its tabs. */}
              {!quiet && (t.pending_requests > 0 || t.chat_unread > 0) && (
                <p className="mt-2.5 flex flex-wrap gap-2 text-[13px] font-medium">
                  {t.pending_requests > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-1 text-accent-ink"><UserPlus className="size-3.5" aria-hidden /> {t.pending_requests} người xin vào</span>
                  )}
                  {t.chat_unread > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-2.5 py-1 text-brand-ink"><MessageSquare className="size-3.5" aria-hidden /> {t.chat_unread} tin nhắn mới</span>
                  )}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function Page() {
  return <RequireLogin>{() => <MyTeams />}</RequireLogin>;
}
