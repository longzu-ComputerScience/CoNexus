"use client";

import { Crown } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";

import { StatusLabel } from "@/components/competition-card";
import { RequireLogin } from "@/components/require-login";
import { ButtonLink, EmptyState, Skeleton } from "@/components/ui";
import { formatDeadline } from "@/lib/format";
import type { CompetitionCard } from "@/lib/types";

type MyTeam = { id: string; slug: string; name: string; status: string; is_owner: boolean; members: number; max_members: number; competition: CompetitionCard };

function MyTeams() {
  const { data } = useSWR<{ teams: MyTeam[] }>("/api/me/teams");
  const { data: interests } = useSWR<{ items: (CompetitionCard & { interest: { status: string } })[] }>("/api/me/interests");
  const seeking = (interests?.items ?? []).filter((i) => ["seeking_team", "open_to_invites"].includes(i.interest.status));
  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[26px] font-semibold tracking-tight">Đội của tôi</h1>
        <Link href="/me/invitations" className="link text-sm">Lời mời và yêu cầu</Link>
      </div>
      {!data ? <Skeleton className="mt-6 h-40" /> : data.teams.length === 0 ? (
        <div className="mt-6">
          <EmptyState title="Bạn chưa tham gia đội nào" action={<ButtonLink href="/">Tìm cuộc thi</ButtonLink>}>
            Chọn một cuộc thi để tạo đội hoặc xin tham gia đội đang tuyển.
          </EmptyState>
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-line rounded-lg border border-line bg-surface">
          {data.teams.map((t) => (
            <li key={t.id} className="relative px-4 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link href={`/teams/${t.id}`} className="text-[16px] font-semibold after:absolute after:inset-0 hover:underline">{t.name}</Link>
                <span className="tabular text-[13px] text-ink-3">{t.members}/{t.max_members} thành viên{t.status === "complete" ? " · đủ người" : ""}</span>
              </div>
              <p className="mt-1 text-[13px] text-ink-2">
                {t.is_owner && <Crown className="mr-1 inline size-3.5 text-accent" aria-label="Trưởng nhóm" />}
                {t.competition.title}
              </p>
              <p className="mt-1 flex flex-wrap gap-x-3 text-[13px]">
                <StatusLabel status={t.competition.status} />
                <span className="tabular text-ink-3">Hạn {formatDeadline(t.competition.deadline)}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
      {seeking.length > 0 && (
        <section className="mt-10">
          <h2 className="text-[17px] font-semibold">Đang tìm đội</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {seeking.map((c) => (
              <li key={c.id}><Link href={`/competitions/${c.slug}`} className="hover:underline">{c.title}</Link> <span className="text-ink-3">· hiển thị trong danh sách tìm đội</span></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function Page() {
  return <RequireLogin>{() => <MyTeams />}</RequireLogin>;
}
