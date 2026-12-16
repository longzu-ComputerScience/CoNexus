"use client";

import { ShieldCheck, UserCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import useSWR from "swr";

import { InterestDialog, inPool, type Interest, poolAudience, PRIVACY_SETTINGS, useProfileVisibility } from "@/components/hub/interest-dialog";
import { failureShown, LoadFailed } from "@/components/load-failed";
import { Tabs, TabPanel } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Avatar, Badge, Button, ButtonLink, EmptyState, SectionTitle, Skeleton } from "@/components/ui";
import { apiSend, isTransient } from "@/lib/api";
import { authHref, useMe, verificationPending } from "@/lib/auth";
import { SUPPORT_LABEL } from "@/lib/format";
import type { CompetitionDetail, Role } from "@/lib/types";

type TeamItem = { id: string; slug: string; name: string; idea: string | null; members: number; max_members: number; recruitment_open: boolean; open_roles: { title: string; open: number }[] };
type Person = { user_id: string; handle: string; display_name: string; major: string | null; study_year: number | null; status: string; note: string | null; desired_roles: string[]; top_skills: { name: string; support: string }[]; student_verified: boolean };
type Rec = { team: { id: string; slug: string; name: string; idea: string | null; members: number; max_members: number }; role: string; reasons: string[] };

export type TeammateTab = "teams" | "people" | "forme";

const OPEN_EVENT = "conexus:open-teammates";
/**
 * `?teammates=people` opens the "Người đang tìm đội" tab; `?teammates=join` also opens the visibility dialog. Both
 * are where a visitor who had to sign in first comes back to; the parameter is removed once read.
 */
const RETURN_PARAM = "teammates";

/** Shows the teammates section on this page with `tab` selected, whatever tab was open before. */
export function openTeammates(tab: TeammateTab = "teams") {
  window.dispatchEvent(new CustomEvent<TeammateTab>(OPEN_EVENT, { detail: tab }));
}

export function TeammateTabs({ competition: c }: { competition: CompetitionDetail }) {
  const { loggedIn, me, loading } = useMe();
  const router = useRouter();
  const section = useRef<HTMLElement>(null);
  const back = useSearchParams().get(RETURN_PARAM);
  const [tab, setTab] = useState<string>(back === "people" || back === "join" ? "people" : "teams");
  // Moves focus to the selected tab after a jump here, once the tab has rendered as selected.
  const [focusTab, setFocusTab] = useState(0);
  const [joinOpen, setJoinOpen] = useState(false);
  // Opened by itself (back from signing in): no button was pressed, so closing it focuses "Tìm đồng đội".
  const [autoOpened, setAutoOpened] = useState(false);
  const joinButton = useRef<HTMLButtonElement>(null);
  const { data: teams, error: teamsError, mutate: reloadTeams } = useSWR<{ teams: TeamItem[] }>(`/api/competitions/${c.slug}/teams`);

  // What the person saved, kept here so the list shows it the moment it is saved. A refreshed page (router.refresh,
  // another tab's change on the next visit) brings the server's copy, which then replaces it.
  const serverInterest = c.me?.interest ?? null;
  const [interest, setInterest] = useState<Interest | null>(serverInterest);
  const [seen, setSeen] = useState(JSON.stringify(serverInterest));
  if (JSON.stringify(serverInterest) !== seen) {
    setSeen(JSON.stringify(serverInterest));
    setInterest(serverInterest);
  }
  const closed = ["closed", "ended", "cancelled"].includes(c.status);
  // Someone with a team for this competition is not looking for one.
  const canJoin = !closed && !c.me?.team;

  function show(next: TeammateTab) {
    setTab(next);
    history.replaceState(history.state, "", `${location.pathname}${location.search}#teammates`);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    setFocusTab((n) => n + 1);
  }

  useEffect(() => {
    if (!focusTab) return;
    section.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus({ preventScroll: true });
  }, [focusTab]);

  useEffect(() => {
    const onOpen = (e: Event) => show((e as CustomEvent<TeammateTab>).detail);
    // Links to #teammates ("n đội đang tuyển", "Tìm đội đang tuyển", My Teams) mean the recruiting teams. Coming from
    // another page this component mounts on that tab; a link on this page would only scroll, leaving another tab open.
    function onClick(e: MouseEvent) {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      const url = new URL(a.href, location.href);
      if (url.hash === "#teammates" && url.pathname === location.pathname) setTab("teams");
    }
    window.addEventListener(OPEN_EVENT, onOpen);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      document.removeEventListener("click", onClick);
    };
  }, []);

  // Back from signing in: the tab the person was on and, if they were about to, the visibility dialog once the session
  // is known to be signed in. A visitor who opens such a link signed out keeps the parameter (the panel's button leads
  // to signing in again); otherwise it is removed from the address once read.
  const [pendingJoin, setPendingJoin] = useState(back === "join");
  if (pendingJoin && !loading && (loggedIn || !canJoin)) {
    setPendingJoin(false);
    if (loggedIn && canJoin) {
      setJoinOpen(true);
      setAutoOpened(true);
    }
  }
  useEffect(() => {
    if (back !== "people" && back !== "join") return;
    if (pendingJoin && !loggedIn) return;
    const params = new URLSearchParams(location.search);
    params.delete(RETURN_PARAM);
    const rest = params.toString();
    history.replaceState(history.state, "", `${location.pathname}${rest ? `?${rest}` : ""}#teammates`);
  }, [back, pendingJoin, loggedIn]);

  // Teams already listed stay through a passing failure; a refusal removes them (and their count).
  const teamsFailed = failureShown(teamsError, Boolean(teams));
  const items = [
    { value: "teams", label: "Đội đang tuyển", count: teamsFailed ? undefined : teams?.teams.filter((t) => t.recruitment_open).length },
    { value: "people", label: "Người đang tìm đội", count: c.pool_size ?? undefined },
    ...(loggedIn && !c.me?.team ? [{ value: "forme", label: "Đội phù hợp với bạn" }] : []),
  ];
  return (
    <section ref={section} aria-labelledby="teammates" className="scroll-mt-20 [&_#teammates]:scroll-mt-20">
      <SectionTitle id="teammates">Tìm đồng đội</SectionTitle>
      <Tabs value={tab} onValueChange={setTab} items={items}>
        <TabPanel value="teams">
          {teamsFailed ? (
            <LoadFailed error={teamsError} retry={() => reloadTeams()} />
          ) : (
            <TeamList teams={teams?.teams} competition={c} />
          )}
        </TabPanel>
        <TabPanel value="people">
          <PeopleList
            competition={c}
            enabled={tab === "people"}
            interest={interest}
            loginAction={!canJoin}
            join={
              canJoin && (
                <JoinPanel
                  ref={joinButton}
                  href={loggedIn ? undefined : authHref(`/competitions/${c.slug}?${RETURN_PARAM}=join#teammates`)}
                  onOpen={() => setJoinOpen(true)}
                />
              )
            }
          />
        </TabPanel>
        <TabPanel value="forme"><ForMe competition={c} enabled={tab === "forme"} /></TabPanel>
      </Tabs>
      {joinOpen && me && (
        <InterestDialog
          slug={c.slug}
          current={interest}
          emailVerified={!verificationPending(me)}
          onClose={() => {
            setJoinOpen(false);
            if (autoOpened) {
              setAutoOpened(false);
              requestAnimationFrame(() => joinButton.current?.focus());
            }
          }}
          onSaved={(saved) => {
            setInterest(saved);
            // The count on the tab and the page's other figures come from the server.
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

/** "Tìm đồng đội": opens the dialog where the person may choose to join this competition's list. */
function JoinPanel({ href, onOpen, ref }: { href?: string; onOpen: () => void; ref?: Ref<HTMLButtonElement> }) {
  const label = (
    <>
      <UserCheck className="size-4 shrink-0" aria-hidden /> Tìm đồng đội
    </>
  );
  return (
    <div className="mb-4 flex flex-col gap-3 rounded-lg border border-line bg-surface-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <p id="join-pool-hint" className="text-sm text-ink-2">Tham gia danh sách tìm đội để các đội đang tuyển có thể thấy và mời bạn.</p>
      {href ? (
        <ButtonLink href={href} aria-describedby="join-pool-hint" className="shrink-0 max-sm:h-11 max-sm:w-full">{label}</ButtonLink>
      ) : (
        <Button ref={ref} aria-describedby="join-pool-hint" className="shrink-0 max-sm:h-11 max-sm:w-full" onClick={onOpen}>{label}</Button>
      )}
    </div>
  );
}

function TeamList({ teams, competition: c }: { teams?: TeamItem[]; competition: CompetitionDetail }) {
  if (!teams) return <Skeleton className="h-28" />;
  const open = teams.filter((t) => t.recruitment_open);
  const closed = teams.filter((t) => !t.recruitment_open);
  const over = ["closed", "ended", "cancelled"].includes(c.status);
  return (
    <div className="space-y-3">
      {open.length > 0 ? (
        <TeamRows teams={open} />
      ) : over ? (
        <EmptyState title="Không có đội nào đang tuyển" />
      ) : (
        <EmptyState
          title={closed.length ? "Chưa có đội nào đang tuyển" : "Chưa có đội nào cho cuộc thi này"}
          action={!c.me?.team && <ButtonLink href={`/teams/new?competition=${c.slug}`} size="sm">{closed.length ? "Tạo đội" : "Tạo đội đầu tiên"}</ButtonLink>}
        >
          Tạo đội, khai báo vai trò còn thiếu và CoNexus sẽ gợi ý người phù hợp trong danh sách tìm đội.
        </EmptyState>
      )}
      {/* Teams not taking members stay findable, apart, so the tab and its count mean the same thing. */}
      {closed.length > 0 && (
        <details>
          <summary className="w-fit cursor-pointer text-[13px] font-medium text-ink-2 hover:text-ink">
            Đã đóng tuyển hoặc đủ người <span className="tabular font-normal text-ink-3">({closed.length})</span>
          </summary>
          <div className="mt-2"><TeamRows teams={closed} /></div>
        </details>
      )}
    </div>
  );
}

function TeamRows({ teams }: { teams: TeamItem[] }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
      {teams.map((t) => (
        <li key={t.id} className="relative px-4 py-3.5 transition-colors duration-(--motion-press) hover:bg-surface-2 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-brand">
          <div className="flex items-baseline justify-between gap-3">
            <Link href={`/teams/${t.id}`} className="min-w-0 font-medium outline-none after:absolute after:inset-0">{t.name}</Link>
            <span className="tabular shrink-0 text-[13px] text-ink-3">{t.members}/{t.max_members} thành viên</span>
          </div>
          {t.idea && <p className="mt-1 line-clamp-2 text-sm text-ink-2">{t.idea}</p>}
          <p className="mt-1.5 text-[13px] text-ink-3">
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

function PeopleList({
  competition: c,
  enabled,
  interest,
  loginAction,
  join,
}: {
  competition: CompetitionDetail;
  enabled: boolean;
  interest: Interest | null;
  /** Offer "Đăng nhập" here: no "Tìm đồng đội" panel above already leads there. */
  loginAction: boolean;
  /** The "Tìm đồng đội" panel, shown above the list unless the server refused the list. */
  join?: ReactNode;
}) {
  const { loggedIn } = useMe();
  const toast = useToast();
  const { data, error, mutate } = useSWR<{ people: Person[] }>(enabled && loggedIn ? `/api/competitions/${c.slug}/pool` : null);
  const [sent, setSent] = useState<Set<string>>(new Set());
  if (!loggedIn)
    return (
      <>
        {join}
        <EmptyState
        title="Đăng nhập để xem người đang tìm đội"
        action={loginAction && <ButtonLink href={authHref(`/competitions/${c.slug}?${RETURN_PARAM}=people#teammates`)} size="sm">Đăng nhập</ButtonLink>}
      >
          Danh sách chỉ gồm sinh viên đã đồng ý hiển thị cho cuộc thi này.
        </EmptyState>
      </>
    );
  // The pool never lists the viewer; their own row comes from what they saved. A refusal (session ended, no
  // permission, competition gone) removes the list, the person's own row and the panel: none of them holds any more.
  if (error && !isTransient(error)) return <LoadFailed error={error} retry={() => mutate()} />;
  const self = inPool(interest) ? <SelfRow interest={interest!} /> : null;
  if (error && !data) return (
    <div className="space-y-3">
      {join}
      {self && <ul className="rounded-lg border border-line bg-surface">{self}</ul>}
      <LoadFailed error={error} retry={() => mutate()} />
    </div>
  );
  if (!data) return <>{join}<Skeleton className="h-28" /></>;
  if (data.people.length === 0 && !self)
    return <>{join}<EmptyState title="Chưa có ai trong danh sách tìm đội">Chọn “Tìm đồng đội” để là người đầu tiên.</EmptyState></>;

  async function connect(userId: string) {
    try {
      await apiSend("POST", "/api/connections", { user_id: userId, competition_slug: c.slug });
      setSent(new Set([...sent, userId]));
      toast("good", "Đã gửi yêu cầu kết nối.");
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }
  return (
    <>
    {join}
    <ul aria-label="Người đang tìm đội" className="divide-y divide-line rounded-lg border border-line bg-surface">
      {self}
      {data.people.map((p) => (
        <li key={p.user_id} className="flex gap-3 px-4 py-3.5">
          <Avatar name={p.display_name} size={36} />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2">
              <Link href={`/u/${p.handle}`} className="font-medium hover:underline">{p.display_name}</Link>
              {p.student_verified && <ShieldCheck className="size-4 text-brand" aria-label="Đã xác minh sinh viên" />}
              <span className="text-[13px] text-ink-3">{[p.major, p.study_year && `năm ${p.study_year}`].filter(Boolean).join(" · ")}</span>
            </p>
            {p.desired_roles.length > 0 && <p className="text-[13px] text-ink-2">Muốn làm: {p.desired_roles.join(", ")}</p>}
            {p.top_skills.length > 0 && (
              <p className="mt-1 flex flex-wrap gap-1.5">
                {p.top_skills.map((s) => (
                  <span key={s.name} className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-[12px] text-ink-2" title={SUPPORT_LABEL[s.support]}>{s.name}</span>
                ))}
              </p>
            )}
            {p.note && <p className="mt-1 text-[13px] italic text-ink-3">“{p.note}”</p>}
          </div>
          <Button size="sm" variant="secondary" disabled={sent.has(p.user_id)} onClick={() => connect(p.user_id)} className="self-start">
            {sent.has(p.user_id) ? "Đã gửi" : "Kết nối"}
          </Button>
        </li>
      ))}
      {data.people.length === 0 && <li className="px-4 py-3 text-[13px] text-ink-3">Chưa có ai khác trong danh sách.</li>}
    </ul>
    </>
  );
}

/** The viewer as others in the list see them: what they saved, marked as theirs, with nothing to press. */
function SelfRow({ interest }: { interest: Interest }) {
  const { me } = useMe();
  const visibility = useProfileVisibility();
  const { data: roleList } = useSWR<{ items: Role[] }>(interest.desired_roles.length ? "/api/roles" : null);
  if (!me) return null;
  const name = me.display_name || me.handle || "Bạn";
  const roles = interest.desired_roles.map((k) => roleList?.items.find((r) => r.key === k)?.name ?? k);
  return (
    <li data-self className="flex gap-3 bg-brand-soft/40 px-4 py-3.5">
      <Avatar name={name} size={36} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2">
          {me.handle ? <Link href={`/u/${me.handle}`} className="font-medium hover:underline">{name}</Link> : <span className="font-medium">{name}</span>}
          <Badge tone="brand">Bạn</Badge>
        </p>
        {roles.length > 0 && <p className="text-[13px] text-ink-2">Muốn làm: {roles.join(", ")}</p>}
        {interest.note && <p className="mt-1 text-[13px] italic text-ink-3">“{interest.note}”</p>}
        {/* What the person chose, and apart from it who can actually see them. */}
        <p className="mt-1 text-[12.5px] text-ink-2">Bạn đã tham gia danh sách này.</p>
        <p className={`text-[12.5px] ${visibility === "hidden" ? "text-accent" : "text-ink-3"}`}>
          {poolAudience(visibility)}
          {visibility === "hidden" && <> <Link href={PRIVACY_SETTINGS} className="link">Đổi quyền xem hồ sơ</Link></>}
        </p>
      </div>
    </li>
  );
}

function ForMe({ competition: c, enabled }: { competition: CompetitionDetail; enabled: boolean }) {
  const { data, error, mutate } = useSWR<{ items: Rec[] }>(enabled ? `/api/competitions/${c.slug}/recommended-teams` : null);
  if (failureShown(error, Boolean(data))) return <LoadFailed error={error} retry={() => mutate()} />;
  if (!data) return <Skeleton className="h-28" />;
  if (data.items.length === 0)
    return <EmptyState title="Chưa có đội phù hợp">Khi có đội tuyển vai trò khớp với kỹ năng của bạn, chúng sẽ xuất hiện ở đây.</EmptyState>;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
      {data.items.map((r) => (
        <li key={r.team.id} className="relative px-4 py-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <Link href={`/teams/${r.team.id}`} className="font-medium after:absolute after:inset-0 hover:underline">{r.team.name}</Link>
            <span className="text-[13px] text-ink-3">Vai trò phù hợp: {r.role}</span>
          </div>
          <ul className="mt-1 text-[13px] text-ink-2">
            {r.reasons.map((x) => <li key={x}>{x}</li>)}
          </ul>
        </li>
      ))}
    </ul>
  );
}
