"use client";

import { useState } from "react";
import useSWR from "swr";

import { choiceOf, choiceQuery, effectiveChoice, TopicPicker, type TopicChoice } from "@/components/hub/topic-picker";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
import { ApiError, apiSend } from "@/lib/api";
import type { CompetitionDetail, PlannedRole, RolePlan, TeamView } from "@/lib/types";

type TeamPlan = RolePlan & { missing: PlannedRole[]; free_seats: number; roles_version: string };

const SOURCE = { custom: " (đội tự đặt)", suggested: " (hướng gợi ý)", conexus: " (CoNexus gợi ý)", official: "" };
const label = (t: TeamView["topic"]) => (t ? `${t.name}${SOURCE[t.source]}` : "Chưa chọn");

/**
 * The team's topic: shared team data that every member sees and only the owner changes. A team without one shows
 * the owner the competition's default, saved only when they press save. A new topic never rewrites the roles; the
 * roles its plan adds are offered, and only the ones the owner picks are added.
 */
export function TeamTopic({ team, onChanged }: { team: TeamView; onChanged: () => unknown }) {
  const toast = useToast();
  const { is_owner, is_member } = team.viewer;
  const { data: comp } = useSWR<CompetitionDetail>(is_owner ? `/api/competitions/${team.competition.slug}?compact=true` : null);
  const { data: plan, mutate: refreshPlan } = useSWR<TeamPlan>(is_member ? `/api/teams/${team.id}/role-plan` : null);
  const [draft, setDraft] = useState<TopicChoice>(choiceOf(team.topic));
  const [busy, setBusy] = useState(false);
  const shown = effectiveChoice(draft, comp?.topic_options);
  const changed = choiceQuery(shown) !== choiceQuery(choiceOf(team.topic));
  if (team.competition.team_max === 1) return null;

  async function save() {
    setBusy(true);
    try {
      await apiSend("PUT", `/api/teams/${team.id}/topic`, shown && "key" in shown ? { key: shown.key } : { custom: shown?.custom ?? null });
      await onChanged();
      await refreshPlan();
      toast("good", "Đã lưu lĩnh vực của đội.");
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function addMissing() {
    if (!plan) return;
    setBusy(true);
    try {
      await apiSend("POST", `/api/teams/${team.id}/roles/planned`, { keys: plan.missing.map((r) => r.key), version: plan.roles_version });
      await onChanged();
      await refreshPlan();
      toast("good", "Đã thêm vai trò. Vai trò và người đảm nhận hiện có giữ nguyên.");
    } catch (e) {
      if (e instanceof ApiError && e.code === "roles_changed") await Promise.all([onChanged(), refreshPlan()]);
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 space-y-2">
      {is_owner && comp ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <TopicPicker topics={comp.topics} options={comp.topic_options} current={team.topic} value={draft} onChange={setDraft} disabled={busy} />
          {changed && <Button size="sm" variant="secondary" loading={busy} onClick={save}>Lưu lĩnh vực</Button>}
        </div>
      ) : (
        <p className="text-sm"><span className="text-ink-3">Lĩnh vực: </span>{label(team.topic)}</p>
      )}
      {is_owner && team.topic && plan && plan.missing.length > 0 && !changed && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
          Lĩnh vực này cần thêm: {plan.missing.map((r) => r.title).join(", ")}.
          <Button size="sm" variant="ghost" loading={busy} onClick={addMissing}>Thêm vào đội</Button>
        </p>
      )}
    </div>
  );
}
