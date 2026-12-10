"use client";

import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import useSWR from "swr";

import { Tabs, TabPanel } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Avatar, Button, ButtonLink, EmptyState, SectionTitle, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { SUPPORT_LABEL } from "@/lib/format";
import type { CompetitionDetail } from "@/lib/types";

type TeamItem = { id: string; slug: string; name: string; idea: string | null; members: number; max_members: number; recruitment_open: boolean; open_roles: { title: string; open: number }[] };
type Person = { user_id: string; handle: string; display_name: string; major: string | null; study_year: number | null; status: string; note: string | null; desired_roles: string[]; top_skills: { name: string; support: string }[]; student_verified: boolean };
type Rec = { team: { id: string; slug: string; name: string; idea: string | null; members: number; max_members: number }; role: string; reasons: string[] };

export function TeammateTabs({ competition: c }: { competition: CompetitionDetail }) {
  const { loggedIn } = useMe();
  const [tab, setTab] = useState("teams");
  const { data: teams, error: teamsError } = useSWR<{ teams: TeamItem[] }>(`/api/competitions/${c.slug}/teams`);
  // Links to #teammates ("n đội đang tuyển", "Tìm đội đang tuyển", My Teams) mean the recruiting teams. Coming from
  // another page this component mounts on that tab; a link on this page would only scroll, leaving another tab open.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      const url = new URL(a.href, location.href);
      if (url.hash === "#teammates" && url.pathname === location.pathname) setTab("teams");
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  const items = [
    { value: "teams", label: "Đội đang tuyển", count: teams?.teams.filter((t) => t.recruitment_open).length },
    { value: "people", label: "Người đang tìm đội", count: c.pool_size ?? undefined },
    ...(loggedIn && !c.me?.team ? [{ value: "forme", label: "Đội phù hợp với bạn" }] : []),
  ];
  return (
    <section aria-labelledby="teammates">
      <SectionTitle id="teammates">Tìm đồng đội</SectionTitle>
      <Tabs value={tab} onValueChange={setTab} items={items}>
        <TabPanel value="teams">
          {teamsError ? (
            <p className="text-sm text-bad">Không tải được danh sách đội. Vui lòng tải lại trang.</p>
          ) : (
            <TeamList teams={teams?.teams} competition={c} />
          )}
        </TabPanel>
        <TabPanel value="people"><PeopleList competition={c} enabled={tab === "people"} /></TabPanel>
        <TabPanel value="forme"><ForMe competition={c} enabled={tab === "forme"} /></TabPanel>
      </Tabs>
    </section>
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

function PeopleList({ competition: c, enabled }: { competition: CompetitionDetail; enabled: boolean }) {
  const { loggedIn } = useMe();
  const toast = useToast();
  const { data, error } = useSWR<{ people: Person[] }>(enabled && loggedIn ? `/api/competitions/${c.slug}/pool` : null);
  const [sent, setSent] = useState<Set<string>>(new Set());
  if (!loggedIn)
    return (
      <EmptyState title="Đăng nhập để xem người đang tìm đội" action={<ButtonLink href={`/login?next=/competitions/${c.slug}`} size="sm">Đăng nhập</ButtonLink>}>
        Danh sách chỉ gồm sinh viên đã đồng ý hiển thị cho cuộc thi này.
      </EmptyState>
    );
  if (error) return <p className="text-sm text-bad">{(error as Error).message}</p>;
  if (!data) return <Skeleton className="h-28" />;
  if (data.people.length === 0)
    return <EmptyState title="Chưa có ai trong danh sách tìm đội">Chọn “Tìm đồng đội” ở đầu trang để là người đầu tiên.</EmptyState>;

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
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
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
    </ul>
  );
}

function ForMe({ competition: c, enabled }: { competition: CompetitionDetail; enabled: boolean }) {
  const { data } = useSWR<{ items: Rec[] }>(enabled ? `/api/competitions/${c.slug}/recommended-teams` : null);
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
