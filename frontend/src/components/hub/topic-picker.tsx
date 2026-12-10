"use client";

import { useEffect, useId, useState } from "react";

import { Input, Select } from "@/components/ui";
import type { Topic, TopicList } from "@/lib/types";

/** What a person picked: a listed topic by key, their own wording, or nothing (the general plan). */
export type TopicChoice = { key: string } | { custom: string } | null;

export const OTHER = "__other";

export function choiceOf(topic: Topic | null | undefined): TopicChoice {
  if (!topic) return null;
  return topic.source === "custom" ? { custom: topic.name } : { key: topic.key };
}

/** Query string for /role-plan and the team creation link. */
export function choiceQuery(c: TopicChoice): string {
  if (!c) return "";
  return "key" in c ? `topic=${encodeURIComponent(c.key)}` : c.custom.trim() ? `custom=${encodeURIComponent(c.custom.trim())}` : "";
}

/**
 * Pick the topic a team works on. The general option comes first and is the default whenever the page lists several
 * equal topics; picking one is the team's own note, never a registration for the organizer's track.
 */
export function TopicPicker({ topics, value, onChange, disabled, stacked }: { topics: TopicList | null | undefined; value: TopicChoice; onChange: (c: TopicChoice) => void; disabled?: boolean; stacked?: boolean }) {
  const id = useId();
  const [custom, setCustom] = useState(value && "custom" in value ? value.custom : "");
  const selected = !value ? "" : "key" in value ? value.key : OTHER;
  const listed = topics?.items ?? [];
  const label = topics?.kind === "suggested" ? "Hướng nội dung" : "Lĩnh vực";

  // Typing does not fetch per keystroke: the custom topic is applied after a short pause.
  useEffect(() => {
    if (selected !== OTHER) return;
    const t = setTimeout(() => onChange({ custom }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onChange identity changes every render
  }, [custom, selected]);

  return (
    <div className={stacked ? "space-y-1.5" : "flex flex-col gap-2 sm:flex-row sm:items-center"}>
      <label htmlFor={id} className={stacked ? "block text-sm font-medium text-ink" : "shrink-0 text-[13px] font-medium text-ink-3"}>
        {label}
        {stacked && <span className="ml-1.5 font-normal text-ink-3">(không bắt buộc)</span>}
      </label>
      <Select id={id} className="sm:max-w-xs" value={selected} disabled={disabled}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === "" ? null : v === OTHER ? { custom } : { key: v });
        }}>
        <option value="">Chung, chưa chọn</option>
        {listed.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
        <option value={OTHER}>{listed.length ? "Lĩnh vực khác…" : "Tự nhập lĩnh vực…"}</option>
      </Select>
      {selected === OTHER && (
        <Input aria-label="Tên lĩnh vực của đội" placeholder="Ví dụ: Du lịch cộng đồng" maxLength={80} className="sm:max-w-xs" value={custom} disabled={disabled} onChange={(e) => setCustom(e.target.value)} />
      )}
    </div>
  );
}
