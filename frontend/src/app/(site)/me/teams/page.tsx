"use client";

import { ChevronRight, Crown, MessageSquare, UserPlus } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";

import { StatusLabel } from "@/components/competition-card";
import { LoadFailed } from "@/components/load-failed";
import { POOL_STATUSES } from "@/components/hub/interest-dialog";
import { TeamRows, type TeamItem } from "@/components/hub/team-rows";
import { Dialog } from "@/components/overlay";
import { RequireLogin } from "@/components/require-login";
import { ApplicationActions } from "@/components/team/application-actions";
import { Badge, Button, ButtonLink, EmptyState, Skeleton } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { formatDeadline, timeAgo } from "@/lib/format";
import { individualOnly, teammatesHref } from "@/lib/registration";
import type { ApplicationView, CompetitionCard, Profile, SkillSummary, TeamView } from "@/lib/types";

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
type Interests = { items: (CompetitionCard & { interest: { status: string; visible_in_pool: boolean } })[] };

const PAST = new Set(["ended", "cancelled"]);
const SHOWN = 2; // the latest answers per group; the rest are one link away, on the matching tab of /me/invitations
const SEEKING_SHOWN = 3; // competitions being searched before "Xem thêm"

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
      <div className="mx-auto max-w-4xl space-y-4 px-4 pb-16 pt-8 sm:px-6">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="mt-6 h-40" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 id="teams-heading" tabIndex={-1} className="text-[26px] font-semibold tracking-tight">Đội của tôi</h1>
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
              <section className="mt-6" aria-labelledby="todo">
                <h2 id="todo" className={H2}>Cần bạn trả lời</h2>
                {invites.length > 0 && (
                  <AnswerGroup id="todo-invites" title="Lời mời vào đội" total={invites.length} all={{ href: "/me/invitations?tab=invites", label: "lời mời" }}>
                    {invites.slice(0, SHOWN).map((a) => (
                      <Pending key={a.id} app={a} kind="invite" onDone={refresh} />
                    ))}
                  </AnswerGroup>
                )}
                {review.length > 0 && (
                  <AnswerGroup id="todo-review" title="Xin vào đội của bạn" total={review.length} all={{ href: "/me/invitations?tab=review", label: "yêu cầu" }}>
                    {review.slice(0, SHOWN).map((a) => (
                      <Pending key={a.id} app={a} kind="review" onDone={refresh} />
                    ))}
                  </AnswerGroup>
                )}
              </section>
            )
          )}

          <section className="mt-8" aria-labelledby="active">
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
            <section className="mt-10" aria-labelledby="sent">
              <h2 id="sent" className={H2}>Đang chờ đội duyệt</h2>
              <p className="mt-1 text-[13px] text-ink-3">Yêu cầu xin vào đội bạn đã gửi. Trưởng nhóm sẽ nhận hoặc từ chối.</p>
              <ul className={ANSWERS}>
                {sent.map((a) => (
                  <li key={a.id} className={ANSWER_ROW}>
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="break-words">
                        <Link href={`/teams/${a.team.id}`} className={NAME}>{a.team.name}</Link>
                        <RoleBadge role={a.role} />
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
            <section className="mt-10" aria-labelledby="seeking">
              <h2 id="seeking" className={H2}>Cuộc thi bạn đang tìm đội</h2>
              <LoadFailed className="mt-3" error={interests.error} retry={() => interests.mutate()} />
            </section>
          ) : (
            seeking.length > 0 && <Seeking items={seeking} />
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

const H2 = "text-[17px] font-semibold tracking-tight";
const NAME = "font-semibold text-ink hover:underline";
const ANSWERS = "mt-2 divide-y divide-line rounded-lg border border-line bg-surface";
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
      <ul className={ANSWERS} aria-labelledby={id}>{children}</ul>
      {total > SHOWN && (
        <p className="mt-2 text-[13px]">
          <Link href={all.href} className="link">Xem tất cả {total} {all.label}</Link>
        </p>
      )}
    </div>
  );
}

function RoleBadge({ role }: { role: string | null }) {
  if (!role) return null;
  return (
    <>
      {" "}
      <Badge tone="brand" className="align-[1px]">
        <span className="sr-only">vai trò </span>
        {role}
      </Badge>
    </>
  );
}

const TRIGGER = "flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 focus-visible:-outline-offset-2";

function Pending({ app, kind, onDone }: { app: ApplicationView; kind: "invite" | "review"; onDone: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const invite = kind === "invite";
  return (
    <li>
      <button type="button" className={TRIGGER} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}>
        <span className="min-w-0 flex-1 break-words text-sm">
          {!invite && <><strong className="font-semibold">{app.user.display_name}</strong> xin vào </>}
          <strong className="font-semibold">{app.team.name}</strong>{invite && " mời bạn vào đội"}
          <span className="mt-0.5 block text-[13px] text-ink-3">
            {app.role && <>{app.role} · </>}<time dateTime={app.created_at}>{timeAgo(app.created_at)}</time>
          </span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
      </button>
      <Dialog drawer open={open} onOpenChange={setOpen} fallbackFocus="teams-heading"
        title={invite ? "Lời mời vào đội" : "Yêu cầu vào đội"}
        footer={<ApplicationActions app={app} kind={kind} onDone={async () => { await onDone(); setOpen(false); }} />}>
        <div className="space-y-5 pb-5 text-sm [overflow-wrap:anywhere]">
          <div>
            <Link className="text-lg font-semibold hover:underline" href={`/teams/${app.team.id}${invite ? "" : "?tab=applications"}`}>{app.team.name}</Link>
            <p className="mt-1 text-ink-2">{app.team.competition.title}</p>
            {app.role && <p className="mt-2 font-medium text-brand-ink">{app.role}</p>}
          </div>
          {open && <DecisionContext app={app} invite={invite} />}
          {app.message && <blockquote className="whitespace-pre-wrap border-l-2 border-line-strong pl-3 leading-relaxed text-ink-2">{app.message}</blockquote>}
        </div>
      </Dialog>
    </li>
  );
}

// An invitation's user is the recipient. Only a join request needs an applicant's public profile.
function DecisionContext({ app, invite }: { app: ApplicationView; invite: boolean }) {
  const team = useSWR<TeamView>(invite || app.role ? `/api/teams/${app.team.id}` : null);
  const user = useSWR<Profile & { skills: SkillSummary[] }>(!invite && app.user.handle ? `/api/users/${app.user.handle}` : null);
  const t = invite ? team.data : undefined;
  const p = user.data;
  const query = invite ? team : user;
  const locked = query.error instanceof ApiError && [403, 404].includes(query.error.status);
  const studies = p && [p.major, p.institution?.short_name ?? p.institution?.name ?? p.institution_other].filter(Boolean).join(" · ");
  const owner = t?.members.find((m) => m.is_owner);
  const role = team.data?.roles.find((r) => r.title === app.role);
  const wanted = new Set(role?.skills.map((s) => s.skill_id));
  const skills = [...(p?.skills ?? [])].sort((a, b) => Number(wanted.has(b.skill.id)) - Number(wanted.has(a.skill.id)));
  return (
    <div className="space-y-2 border-t border-line pt-4">
      {!invite && <p className="font-semibold">{app.user.display_name}</p>}
      {query.error ? locked ? (
        <p className="text-ink-3">{invite ? "Không xem được thông tin đội." : "Không xem được hồ sơ này."}</p>
      ) : <LoadFailed error={query.error} retry={() => query.mutate()} /> : query.isLoading ? (
        <Skeleton className="h-14" />
      ) : t ? (
        <>
          <p className="font-medium">{t.members.length}/{t.max_members} thành viên</p>
          {owner && <p className="text-ink-2">Trưởng nhóm · {owner.display_name}</p>}
          {t.idea && <p>{t.idea}</p>}
          {t.looking_for && <p className="text-ink-2">{t.looking_for}</p>}
          <Link href={`/teams/${t.id}`} className="link inline-block py-1">Xem đội</Link>
        </>
      ) : p && (
        <>
          {studies && <p className="text-ink-2">{studies}</p>}
          {skills.length > 0 && <p>{skills.slice(0, 6).map(({ skill }) => skill.name_vi ?? skill.name).join(" · ")}</p>}
          <Link href={`/u/${p.handle}`} className="link inline-block py-1">Xem hồ sơ</Link>
        </>
      )}
    </div>
  );
}

// Rows that open one place each: the name is the link and stretches over the whole row, so a click anywhere on it,
// Enter on it, Ctrl-click and "open in new tab" all behave as a link. Nothing else in a row is interactive.
const LIST = "mt-3 divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface";
const ROW_BASE =
  "relative px-4 transition-colors duration-(--motion-press) hover:bg-surface-2 " +
  "has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-brand";
const ROW = `${ROW_BASE} py-4`;
const ROW_LINK = "min-w-0 break-words text-[16px] font-semibold text-ink outline-none after:absolute after:inset-0";

function TeamList({ teams, quiet }: { teams: MyTeam[]; quiet?: boolean }) {
  return (
    <ul className={LIST}>
      {teams.map((t) => {
        const solo = t.max_members === 1; // an entry made alone: no team role, no seats to count
        const full = t.status === "complete" || t.members >= t.max_members;
        const label = t.is_owner ? "Trưởng nhóm" : "Thành viên";
        // A role of its own, not the default title the owner gets ("Trưởng nhóm") repeated.
        const role = t.my_role && t.my_role.toLocaleLowerCase("vi") !== label.toLocaleLowerCase("vi") ? t.my_role : null;
        return (
          <li key={t.id} className={ROW}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <Link href={`/teams/${t.id}`} className={ROW_LINK}>{t.name}</Link>
                {solo ? (
                  <Badge>Dự thi cá nhân</Badge>
                ) : (
                  <Badge tone={t.is_owner ? "accent" : "neutral"}>
                    {t.is_owner && <Crown className="size-3" aria-hidden />}
                    {label}
                    {role ? ` · ${role}` : ""}
                  </Badge>
                )}
              </div>
              {!solo && (
                <span className="tabular text-[13px] text-ink-3">
                  {t.members}/{t.max_members} thành viên{full ? " · đủ người" : ""}
                </span>
              )}
            </div>
            <p className="mt-1 break-words text-[13px] text-ink-2">{t.competition.title}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
              <StatusLabel status={t.competition.status} />
              {t.competition.deadline && <span className="tabular text-ink-3">Hạn {formatDeadline(t.competition.deadline)}</span>}
              {/* What waits inside the team; the team page opens on it from its tabs. */}
              {!quiet && t.pending_requests > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-brand-ink">
                  <UserPlus className="size-3.5" aria-hidden /> {t.pending_requests} người xin vào
                </span>
              )}
              {!quiet && t.chat_unread > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-brand-ink">
                  <MessageSquare className="size-3.5" aria-hidden /> {t.chat_unread} tin nhắn mới
                </span>
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Competitions where the person joined the list of people looking for a team: lighter rows than the teams above,
 * the first three, and the rest one press away on the same page (focus moves to the first one it reveals).
 */
function Seeking({ items }: { items: Interests["items"] }) {
  const [all, setAll] = useState(false);
  const firstMore = useRef<HTMLButtonElement>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const selected = items.find((c) => c.slug === slug);
  // Cards omit source conflicts. Check just the selected one before ruling out teams.
  const detail = useSWR<{ conflicts: string[] }>(selected?.team_max === 1 && selected.status !== "closed"
    ? `/api/competitions/${selected.slug}?compact=true` : null);
  const choice = selected && { ...selected, conflicts: detail.data?.conflicts };
  useEffect(() => {
    if (all) firstMore.current?.focus();
  }, [all]);
  const shown = all ? items : items.slice(0, SEEKING_SHOWN);
  const rest = items.length - SEEKING_SHOWN;
  return (
    <section className="mt-10" aria-labelledby="seeking">
      <h2 id="seeking" className={H2}>Cuộc thi bạn đang tìm đội</h2>
      <ul className={LIST}>
        {shown.map((c, i) => {
          const solo = individualOnly(c);
          return (
            <li key={c.id}>
              <button type="button" ref={i === SEEKING_SHOWN ? firstMore : undefined}
                className={TRIGGER} aria-haspopup="dialog" aria-expanded={selected?.id === c.id} onClick={() => setSlug(c.slug)}>
                <span className="min-w-0 flex-1 break-words">
                  <span className="font-semibold">{c.title}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-3">
                    {c.status !== "open" && <StatusLabel status={c.status} />}
                    {c.deadline && <span className="tabular">Hạn {formatDeadline(c.deadline)}</span>}
                    {!solo && c.status !== "closed" && c.teams_recruiting !== null && (
                      c.teams_recruiting > 0 ? <span className="font-medium text-brand-ink">{c.teams_recruiting} đội đang tuyển</span> : "Chưa có đội đang tuyển"
                    )}
                  </span>
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
              </button>
            </li>
          );
        })}
      </ul>
      <Dialog drawer open={Boolean(choice)} onOpenChange={(v) => !v && setSlug(null)} fallbackFocus="teams-heading"
        title={choice && (choice.status === "closed" || individualOnly(choice)) ? "Thông tin dự thi" : "Đội đang tuyển"}
        footer={choice && <ButtonLink variant="secondary" href={teammatesHref(choice).href}>Xem cuộc thi</ButtonLink>}>
        {choice && (detail.error ? <LoadFailed error={detail.error} retry={() => detail.mutate()} />
          : detail.isLoading ? <Skeleton className="h-20" />
          : <Recruiting key={choice.id} competition={choice} />)}
      </Dialog>
      {!all && rest > 0 && (
        <Button variant="secondary" className="mt-3 w-full sm:w-auto" onClick={() => setAll(true)}>
          Xem thêm {rest} cuộc thi
        </Button>
      )}
    </section>
  );
}

function Recruiting({ competition: c }: { competition: Interests["items"][number] & { conflicts?: string[] } }) {
  const over = c.status === "closed" || PAST.has(c.status);
  const solo = individualOnly(c);
  const { data, error, mutate } = useSWR<{ teams: TeamItem[] }>(over || solo ? null : `/api/competitions/${c.slug}/teams`);
  const teams = data?.teams.filter((t) => t.recruitment_open && t.members < t.max_members);
  return (
    <div className="space-y-4 pb-5 text-sm [overflow-wrap:anywhere]">
      <div>
        <p className="text-base font-semibold">{c.title}</p>
        {c.conflicts?.includes("team_size") && <p className="mt-1 text-ink-2">Các nguồn ghi khác nhau về quy mô đội.</p>}
        {!over && !solo && !c.interest.visible_in_pool && <p className="mt-1 text-ink-3">Bạn đang ẩn khỏi danh sách tìm đội.</p>}
      </div>
      {over ? <p>Cuộc thi đã hết hạn đăng ký.</p> : solo ? <p>Cuộc thi dành cho cá nhân.</p>
        : error ? <LoadFailed error={error} retry={() => mutate()} />
        : !teams ? <Skeleton className="h-24" />
        : teams.length ? <TeamRows teams={teams} />
        : <p className="text-ink-2">{data?.teams.length ? "Các đội đã đủ người hoặc đã đóng tuyển." : "Chưa có đội nào đang tuyển."}</p>}
    </div>
  );
}

export default function Page() {
  return <RequireLogin>{() => <MyTeams />}</RequireLogin>;
}
