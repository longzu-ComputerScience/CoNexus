"use client";

import { Crown, MessageSquare, UserPlus } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";

import { StatusLabel } from "@/components/competition-card";
import { LoadFailed } from "@/components/load-failed";
import { RequireLogin } from "@/components/require-login";
import { ApplicationActions } from "@/components/team/application-actions";
import { ButtonLink, EmptyState, Skeleton } from "@/components/ui";
import { formatDeadline } from "@/lib/format";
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
  recruitment_open: boolean;
  open_roles: string[];
  pending_requests: number;
  chat_unread: number;
  competition: CompetitionCard;
};
type Apps = { invitations: ApplicationView[]; requests: ApplicationView[]; to_review: ApplicationView[] };
type Interests = { items: (CompetitionCard & { interest: { status: string } })[] };

const PAST = new Set(["ended", "cancelled"]);
const SHOWN = 4;

/**
 * The person's competition work in one place: what is waiting for their answer, the teams they are in (with what
 * each needs from them), competitions where they are still looking for a team, and teams of competitions that are
 * over. Each part loads and fails on its own, so one failed read never hides the others or reads as "nothing here".
 */
function MyTeams() {
  const teams = useSWR<{ teams: MyTeam[] }>("/api/me/teams");
  const apps = useSWR<Apps>("/api/me/applications");
  const interests = useSWR<Interests>("/api/me/interests");

  const list = teams.data?.teams ?? [];
  const active = list.filter((t) => !PAST.has(t.competition.status));
  const past = list.filter((t) => PAST.has(t.competition.status));
  const invites = (apps.data?.invitations ?? []).filter((a) => a.status === "pending");
  const review = apps.data?.to_review ?? [];
  const inTeam = new Set(list.map((t) => t.competition.slug));
  const seeking = (interests.data?.items ?? []).filter(
    (i) => ["seeking_team", "open_to_invites"].includes(i.interest.status) && !inTeam.has(i.slug) && !PAST.has(i.status),
  );
  const refresh = () => Promise.all([teams.mutate(), apps.mutate(), interests.mutate()]);
  const settled = teams.data && apps.data && interests.data;
  const nothing = settled && list.length === 0 && invites.length === 0 && review.length === 0 && seeking.length === 0;
  // What needs an answer sits above the teams: draw both together so it cannot appear later and push the list down.
  if ((!teams.data && !teams.error) || (!apps.data && !apps.error)) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 px-4 pb-16 pt-8 sm:px-6">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="mt-6 h-40" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[26px] font-semibold tracking-tight">Đội của tôi</h1>
        <Link href="/me/invitations" className="link text-sm">Tất cả lời mời và yêu cầu</Link>
      </div>

      {nothing ? (
        <div className="mt-6">
          <EmptyState title="Bạn chưa tham gia đội nào" action={<ButtonLink href="/">Tìm cuộc thi</ButtonLink>}>
            Chọn một cuộc thi để tạo đội, xin vào đội đang tuyển hoặc bật hiển thị trong danh sách tìm đội.
          </EmptyState>
        </div>
      ) : (
        <>
          {apps.error && !apps.data ? (
            <LoadFailed className="mt-6" error={apps.error} retry={() => apps.mutate()} />
          ) : (
            (invites.length > 0 || review.length > 0) && (
              <section className="mt-6" aria-labelledby="todo">
                <h2 id="todo" className="text-[17px] font-semibold tracking-tight">Cần bạn trả lời</h2>
                <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface">
                  {invites.slice(0, SHOWN).map((a) => (
                    <Pending key={a.id} app={a} kind="invite" onDone={refresh}>
                      <Link href={`/teams/${a.team.id}`} className="font-medium hover:underline">{a.team.name}</Link> mời bạn vào đội
                      {a.role ? <> với vai trò {a.role}</> : null}
                    </Pending>
                  ))}
                  {review.slice(0, SHOWN).map((a) => (
                    <Pending key={a.id} app={a} kind="review" onDone={refresh}>
                      <Link href={`/u/${a.user.handle}`} className="font-medium hover:underline">{a.user.display_name}</Link> xin vào{" "}
                      <Link href={`/teams/${a.team.id}?tab=applications`} className="font-medium hover:underline">{a.team.name}</Link>
                      {a.role ? <> ({a.role})</> : null}
                    </Pending>
                  ))}
                </ul>
                {(invites.length > SHOWN || review.length > SHOWN) && (
                  <p className="mt-2 text-[13px]"><Link href="/me/invitations" className="link">Xem tất cả</Link></p>
                )}
              </section>
            )
          )}

          <section className="mt-8" aria-labelledby="active">
            <h2 id="active" className="text-[17px] font-semibold tracking-tight">Đội đang tham gia</h2>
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

          {interests.error && !interests.data ? (
            <section className="mt-10" aria-labelledby="seeking">
              <h2 id="seeking" className="text-[17px] font-semibold tracking-tight">Đang tìm đội</h2>
              <LoadFailed className="mt-3" error={interests.error} retry={() => interests.mutate()} />
            </section>
          ) : (
            seeking.length > 0 && (
              <section className="mt-10" aria-labelledby="seeking">
                <h2 id="seeking" className="text-[17px] font-semibold tracking-tight">Đang tìm đội</h2>
                <p className="mt-1 text-[13px] text-ink-3">Bạn đang hiển thị trong danh sách tìm đội của các cuộc thi này.</p>
                <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface">
                  {seeking.map((c) => (
                    <li key={c.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                      <div className="min-w-0 flex-1">
                        <Link href={`/competitions/${c.slug}`} className="text-[15px] font-medium hover:underline">{c.title}</Link>
                        <p className="mt-0.5 flex flex-wrap gap-x-3 text-[13px]">
                          <StatusLabel status={c.status} />
                          {c.deadline && <span className="tabular text-ink-3">Hạn {formatDeadline(c.deadline)}</span>}
                        </p>
                      </div>
                      <Link href={`/competitions/${c.slug}#teammates`} className="link shrink-0 text-sm">Xem đội đang tuyển</Link>
                    </li>
                  ))}
                </ul>
              </section>
            )
          )}

          {past.length > 0 && (
            <details className="group mt-10">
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

function Pending({ app, kind, onDone, children }: { app: ApplicationView; kind: "invite" | "review"; onDone: () => unknown; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1 text-sm">
        <p>{children}</p>
        <p className="mt-0.5 text-[13px] text-ink-3">{app.team.competition.title}</p>
        {app.message && <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-2">“{app.message}”</p>}
      </div>
      <ApplicationActions app={app} kind={kind} onDone={onDone} />
    </li>
  );
}

function TeamList({ teams, quiet }: { teams: MyTeam[]; quiet?: boolean }) {
  return (
    <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface">
      {teams.map((t) => {
        const full = t.status === "complete" || t.members >= t.max_members;
        return (
          <li key={t.id} className="px-4 py-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <Link href={`/teams/${t.id}`} className="text-[16px] font-semibold hover:underline">{t.name}</Link>
              <span className="inline-flex items-center gap-1 text-[13px] text-ink-2">
                {t.is_owner ? <><Crown className="size-3.5 text-accent" aria-hidden /> Trưởng nhóm</> : t.my_role ?? "Thành viên"}
              </span>
            </div>
            <p className="mt-1 text-[13px] text-ink-2">
              <Link href={`/competitions/${t.competition.slug}`} className="hover:underline">{t.competition.title}</Link>
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
              <StatusLabel status={t.competition.status} />
              {!quiet && t.competition.deadline && <span className="tabular text-ink-3">Hạn {formatDeadline(t.competition.deadline)}</span>}
              <span className="tabular text-ink-3">{t.members}/{t.max_members} thành viên</span>
              {!quiet && (
                <span className="text-ink-3">
                  {full ? "Đủ người" : !t.recruitment_open ? "Đóng tuyển" : t.open_roles.length > 0 ? `Đang tuyển: ${t.open_roles.join(", ")}` : "Đang tuyển"}
                </span>
              )}
            </p>
            {!quiet && (t.pending_requests > 0 || t.chat_unread > 0) && (
              <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                {t.pending_requests > 0 && (
                  <Link href={`/teams/${t.id}?tab=applications`} className="inline-flex items-center gap-1.5 font-medium text-brand-ink hover:underline">
                    <UserPlus className="size-3.5" aria-hidden /> {t.pending_requests} người xin vào đội
                  </Link>
                )}
                {t.chat_unread > 0 && (
                  <Link href={`/teams/${t.id}?tab=chat`} className="inline-flex items-center gap-1.5 font-medium text-brand-ink hover:underline">
                    <MessageSquare className="size-3.5" aria-hidden /> {t.chat_unread} tin nhắn mới
                  </Link>
                )}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function Page() {
  return <RequireLogin>{() => <MyTeams />}</RequireLogin>;
}
