"use client";

import { ChevronDown, Crown, MessageSquare, UserPlus } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import useSWR from "swr";

import { StatusLabel } from "@/components/competition-card";
import { LoadFailed } from "@/components/load-failed";
import { RequireLogin } from "@/components/require-login";
import { ApplicationActions } from "@/components/team/application-actions";
import { Badge, Button, ButtonLink, EmptyState, Skeleton } from "@/components/ui";
import { formatDeadline, timeAgo } from "@/lib/format";
import { individualOnly, teammatesHref } from "@/lib/registration";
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
type Interests = { items: (CompetitionCard & { interest: { status: string } })[] };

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
    (i) => ["seeking_team", "open_to_invites"].includes(i.interest.status) && !inTeam.has(i.slug) && !PAST.has(i.status),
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
        <h1 className="text-[26px] font-semibold tracking-tight">Đội của tôi</h1>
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
                      <Pending key={a.id} app={a} kind="invite" onDone={refresh}>
                        <Link href={`/teams/${a.team.id}`} className={NAME}>{a.team.name}</Link> mời bạn vào đội
                      </Pending>
                    ))}
                  </AnswerGroup>
                )}
                {review.length > 0 && (
                  <AnswerGroup id="todo-review" title="Xin vào đội của bạn" total={review.length} all={{ href: "/me/invitations?tab=review", label: "yêu cầu" }}>
                    {review.slice(0, SHOWN).map((a) => (
                      <Pending key={a.id} app={a} kind="review" onDone={refresh}>
                        <Link href={`/u/${a.user.handle}`} className={NAME}>{a.user.display_name}</Link> xin vào{" "}
                        <Link href={`/teams/${a.team.id}?tab=applications`} className={NAME}>{a.team.name}</Link>
                      </Pending>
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

// "Xem chi tiết" / "Thu gọn", the same on every screen: teal words and an arrow under the row's text, no box. The tap
// area is 40 px tall and reaches 8 px left of the words (into the row's padding), so the words line up with the text
// above; it also reaches 8 px into the padding below, which keeps the folded row short.
const TOGGLE =
  "-mb-2 -ml-2 flex h-10 w-fit select-none items-center gap-1 whitespace-nowrap rounded-md px-2 " +
  "text-[13px] font-medium text-brand-ink underline-offset-2 hover:underline";

/**
 * A row that says who and which team and when, folded by default. "Xem chi tiết" unfolds it in place with the
 * competition, the role, the whole message and the answers; nothing is sent before one of those is pressed.
 */
function Pending({ app, kind, onDone, children }: { app: ApplicationView; kind: "invite" | "review"; onDone: () => unknown; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="px-4 py-3">
      <p id={`${id}-what`} className="break-words text-sm">{children}</p>
      <p className="mt-0.5 text-[13px] text-ink-3">{timeAgo(app.created_at)}</p>
      <button
        type="button"
        className={TOGGLE}
        aria-expanded={open}
        aria-controls={`${id}-detail`}
        aria-describedby={`${id}-what`}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? "Thu gọn" : "Xem chi tiết"}
        <ChevronDown className={`size-4 transition-transform duration-(--motion-press) ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <div id={`${id}-detail`} hidden={!open} className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
        <p className="break-words font-medium text-ink">{app.team.competition.title}</p>
        {app.role && (
          <p className="text-ink-2">
            Vai trò <Badge tone="brand" className="ml-1 align-[1px]">{app.role}</Badge>
          </p>
        )}
        {app.message && <p className="whitespace-pre-line break-words text-ink-2">“{app.message}”</p>}
        <ApplicationActions app={app} kind={kind} onDone={onDone} />
      </div>
    </li>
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
  const firstMore = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (all) firstMore.current?.focus();
  }, [all]);
  const shown = all ? items : items.slice(0, SEEKING_SHOWN);
  const rest = items.length - SEEKING_SHOWN;
  return (
    <section className="mt-10" aria-labelledby="seeking">
      <h2 id="seeking" className={H2}>Cuộc thi bạn đang tìm đội</h2>
      <p className="mt-1 text-[13px] text-ink-3">Đội đang tuyển có thể thấy và mời bạn.</p>
      <ul className={LIST}>
        {shown.map((c, i) => {
          const teamsShown = !individualOnly(c) && c.teams_recruiting !== null;
          return (
            <li key={c.id} className={`${ROW_BASE} py-3`}>
              {/* The row opens the competition's list of recruiting teams (TeammateTabs opens that tab), or the
                  competition page when it is entered alone and has no such list. */}
              <Link
                ref={i === SEEKING_SHOWN ? firstMore : undefined}
                href={teammatesHref(c).href}
                className="min-w-0 break-words text-[15px] font-medium text-ink outline-none after:absolute after:inset-0"
              >
                {c.title}
              </Link>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px]">
                {/* "Đang mở đăng ký" on every row says nothing; any other state is worth the words. */}
                {c.status !== "open" && <StatusLabel status={c.status} />}
                {c.deadline && <span className="tabular text-ink-3">Hạn {formatDeadline(c.deadline)}</span>}
                {teamsShown &&
                  (c.teams_recruiting! > 0 ? (
                    <span className="tabular font-medium text-brand-ink">{c.teams_recruiting} đội đang tuyển</span>
                  ) : (
                    <span className="text-ink-3">Chưa có đội đang tuyển</span>
                  ))}
              </p>
            </li>
          );
        })}
      </ul>
      {!all && rest > 0 && (
        <Button variant="secondary" className="mt-3 w-full sm:w-auto" onClick={() => setAll(true)}>
          Xem thêm {rest} cuộc thi
        </Button>
      )}
    </section>
  );
}

export default function Page() {
  return <RequireLogin>{() => <MyTeams />}</RequireLogin>;
}
