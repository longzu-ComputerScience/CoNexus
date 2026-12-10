"use client";

import { useEffect, useId, useState } from "react";

import { Input, Select } from "@/components/ui";
import type { RolePlan, Topic, TopicList, TopicOptions } from "@/lib/types";

/** What a person picked: a topic by key or their own wording. null: they have not picked, the default applies. */
export type TopicChoice = { key: string } | { custom: string } | null;

export const OTHER = "__other";

export function choiceOf(topic: Topic | null | undefined): TopicChoice {
  if (!topic) return null;
  return topic.source === "custom" ? { custom: topic.name } : { key: topic.key };
}

/** The choice in effect: the person's own, else the default topic. Only explicit choices are stored, so a refetch of
 * the competition can never replace what someone picked. */
export function effectiveChoice(value: TopicChoice, options: TopicOptions | null | undefined): TopicChoice {
  return value ?? (options?.default ? { key: options.default } : null);
}

/** Query string for /role-plan and the team creation link. */
export function choiceQuery(c: TopicChoice): string {
  if (!c) return "";
  return "key" in c ? `topic=${encodeURIComponent(c.key)}` : c.custom.trim() ? `custom=${encodeURIComponent(c.custom.trim())}` : "";
}

/** Whether `plan` answers `c`. With keepPreviousData a request for a new topic still holds the last topic's plan. */
export function planMatches(plan: RolePlan | undefined, c: TopicChoice): plan is RolePlan {
  if (!plan) return false;
  if (c && "key" in c) return plan.topic?.key === c.key;
  const name = c ? c.custom.trim().replace(/\s+/g, " ") : "";
  return name ? plan.topic?.source === "custom" && plan.topic.name === name : plan.topic === null;
}

/** "Gợi ý 3 vai trò, 4 vị trí, 1 chỗ linh hoạt": role types, then seats when a role has several, then free seats. */
export function planSummary(plan: RolePlan): string {
  const seats = plan.roles.reduce((n, r) => n + r.slots, 0);
  return [`Gợi ý ${plan.roles.length} vai trò`, seats > plan.roles.length && `${seats} vị trí`, plan.open_seats && `${plan.open_seats} chỗ linh hoạt`]
    .filter(Boolean)
    .join(", ");
}

function noteFor(selected: Topic | undefined, options: TopicOptions | null | undefined): string | null {
  if (!selected) return null;
  const fits = options?.basis === "profile" && selected.key === options.default;
  if (selected.source === "conexus") return fits ? "CoNexus gợi ý, hợp với hồ sơ của bạn" : "CoNexus gợi ý từ nội dung cuộc thi";
  return fits ? "Hợp với hồ sơ của bạn" : null;
}

/**
 * Pick the topic a team works on. Opens on the default (TopicOptions), the other topics follow, and the team's own
 * wording is always last. Picking a topic is the team's note, never a registration for the organizer's track.
 */
export function TopicPicker({ topics, options, current, value, onChange, disabled, stacked }: {
  topics: TopicList | null | undefined; options: TopicOptions | null | undefined; current?: Topic | null;
  value: TopicChoice; onChange: (c: TopicChoice) => void; disabled?: boolean; stacked?: boolean;
}) {
  const id = useId();
  const [custom, setCustom] = useState(value && "custom" in value ? value.custom : "");
  const effective = effectiveChoice(value, options);
  const selected = !effective ? "" : "key" in effective ? effective.key : OTHER;
  const list = [...(options?.options ?? [])];
  // A team keeps its topic when the competition's options change.
  if (current && current.source !== "custom" && !list.some((o) => o.key === current.key)) list.push(current);
  const note = noteFor(list.find((o) => o.key === selected), options);
  const label = topics?.kind === "suggested" ? "Hướng nội dung" : "Lĩnh vực";

  // Typing does not fetch per keystroke: the custom topic is applied after a short pause.
  useEffect(() => {
    if (selected !== OTHER) return;
    const t = setTimeout(() => onChange({ custom }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onChange identity changes every render
  }, [custom, selected]);

  return (
    <div className={stacked ? "space-y-1.5" : "flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"}>
      <label htmlFor={id} className={stacked ? "block text-sm font-medium text-ink" : "shrink-0 text-[13px] font-medium text-ink-3"}>{label}</label>
      <Select id={id} className="sm:max-w-xs" value={selected} disabled={disabled} aria-describedby={note ? `${id}-note` : undefined}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === "" ? null : v === OTHER ? { custom } : { key: v });
        }}>
        {list.length === 0 && <option value="">Theo thể lệ chung</option>}
        {list.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
        <option value={OTHER}>Tự nhập lĩnh vực…</option>
      </Select>
      {selected === OTHER && (
        <Input aria-label="Tên lĩnh vực của đội" placeholder="Ví dụ: Du lịch cộng đồng" maxLength={80} className="sm:max-w-xs" value={custom} disabled={disabled} onChange={(e) => setCustom(e.target.value)} />
      )}
      {note && selected !== OTHER && <span id={`${id}-note`} className="text-[12.5px] text-ink-3">{note}</span>}
    </div>
  );
}
