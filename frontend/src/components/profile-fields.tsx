"use client";

import clsx from "clsx";
import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import useSWR from "swr";

import { DISCIPLINE_LABEL, DOMAIN_LABEL, GOAL_LABEL } from "@/lib/format";
import type { Institution, Profile, Role, SkillRef } from "@/lib/types";
import { Field, Input, Select, Textarea } from "./ui";

export type ProfileDraft = Partial<Profile> & { institution_id?: string | null };

export function ChipGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  max,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T[];
  onChange: (v: T[]) => void;
  max?: number;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-ink">
        {label}
        {max && <span className="ml-1.5 font-normal text-ink-3">(tối đa {max})</span>}
      </legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o.value);
          const disabled = !on && max !== undefined && value.length >= max;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              disabled={disabled}
              onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}
              className={clsx(
                "h-8 rounded-full border px-3 text-[13px] transition-colors disabled:opacity-40",
                on ? "border-brand bg-brand-soft font-medium text-brand-ink" : "border-line-strong bg-surface text-ink-2 hover:border-ink-3",
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

const DAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const SLOTS = ["Sáng", "Chiều", "Tối"];

export function AvailabilityGrid({ value, onChange }: { value: string | null | undefined; onChange: (v: string) => void }) {
  const bits = (value ?? "0".repeat(21)).split("");
  const toggle = (i: number) => {
    const next = [...bits];
    next[i] = next[i] === "1" ? "0" : "1";
    onChange(next.join(""));
  };
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-ink">Khung giờ thường rảnh trong tuần</legend>
      <div className="inline-grid grid-cols-[auto_repeat(7,minmax(0,2.5rem))] gap-1 text-[12px]">
        <span />
        {DAYS.map((d) => <span key={d} className="text-center text-ink-3">{d}</span>)}
        {SLOTS.map((s, si) => (
          <div key={s} className="contents">
            <span className="pr-2 text-right leading-8 text-ink-3">{s}</span>
            {DAYS.map((d, di) => {
              const i = di * 3 + si;
              const on = bits[i] === "1";
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${s} ${d}`}
                  onClick={() => toggle(i)}
                  className={clsx("h-8 rounded-sm border transition-colors", on ? "border-brand bg-brand text-white" : "border-line bg-surface hover:border-ink-3")}
                />
              );
            })}
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-[13px] text-ink-3">Dùng để gợi ý đồng đội có lịch trùng nhau. Chỉ hiển thị dạng tổng hợp.</p>
    </fieldset>
  );
}

export function StudyFields({ draft, set }: { draft: ProfileDraft; set: (p: ProfileDraft) => void }) {
  const { data } = useSWR<{ items: Institution[] }>("/api/institutions");
  return (
    <div className="space-y-4">
      <Field label="Trường đang theo học" htmlFor="institution">
        <Select
          id="institution"
          value={draft.institution_id ?? draft.institution?.id ?? ""}
          onChange={(e) => set({ institution_id: e.target.value || null })}
        >
          <option value="">Chọn trường</option>
          {data?.items.map((i) => <option key={i.id} value={i.id}>{i.short_name ? `${i.short_name} · ${i.name}` : i.name}</option>)}
        </Select>
      </Field>
      {!(draft.institution_id ?? draft.institution?.id) && (
        <Field label="Trường khác" htmlFor="institution_other" optional hint="Nếu trường của bạn chưa có trong danh sách.">
          <Input id="institution_other" maxLength={200} value={draft.institution_other ?? ""} onChange={(e) => set({ institution_other: e.target.value })} />
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
        <Field label="Chuyên ngành" htmlFor="major">
          <Input id="major" maxLength={120} placeholder="Ví dụ: Marketing, Khoa học máy tính" value={draft.major ?? ""} onChange={(e) => set({ major: e.target.value })} />
        </Field>
        <Field label="Năm học" htmlFor="study_year" optional>
          <Select id="study_year" value={draft.study_year ?? ""} onChange={(e) => set({ study_year: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Chưa chọn</option>
            {[1, 2, 3, 4, 5, 6].map((y) => <option key={y} value={y}>Năm {y}</option>)}
          </Select>
        </Field>
      </div>
      <ChipGroup
        label="Lĩnh vực học tập"
        max={5}
        options={Object.entries(DISCIPLINE_LABEL).map(([value, label]) => ({ value, label }))}
        value={draft.disciplines ?? []}
        onChange={(v) => set({ disciplines: v })}
      />
    </div>
  );
}

export function GoalFields({ draft, set }: { draft: ProfileDraft; set: (p: ProfileDraft) => void }) {
  const { data: roles } = useSWR<{ items: Role[] }>("/api/roles");
  return (
    <div className="space-y-5">
      <ChipGroup
        label="Bạn tham gia cuộc thi để"
        options={Object.entries(GOAL_LABEL).map(([value, label]) => ({ value, label }))}
        value={draft.goals ?? []}
        onChange={(v) => set({ goals: v })}
      />
      <ChipGroup
        label="Vai trò bạn muốn đảm nhận"
        max={4}
        options={(roles?.items ?? []).map((r) => ({ value: r.key, label: r.name }))}
        value={draft.desired_roles ?? []}
        onChange={(v) => set({ desired_roles: v })}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Hình thức làm việc" htmlFor="work_mode">
          <Select id="work_mode" value={draft.work_mode ?? "any"} onChange={(e) => set({ work_mode: e.target.value })}>
            <option value="any">Linh hoạt</option>
            <option value="online">Chủ yếu trực tuyến</option>
            <option value="offline">Gặp trực tiếp</option>
            <option value="hybrid">Kết hợp</option>
          </Select>
        </Field>
        <Field label="Số giờ có thể dành mỗi tuần" htmlFor="weekly_hours" optional>
          <Input id="weekly_hours" type="number" min={0} max={80} inputMode="numeric" value={draft.weekly_hours ?? ""} onChange={(e) => set({ weekly_hours: e.target.value === "" ? null : Number(e.target.value) })} />
        </Field>
      </div>
      <AvailabilityGrid value={draft.availability} onChange={(v) => set({ availability: v })} />
    </div>
  );
}

export function AboutFields({ draft, set }: { draft: ProfileDraft; set: (p: ProfileDraft) => void }) {
  return (
    <div className="space-y-4">
      <Field label="Tên hiển thị" htmlFor="display_name">
        <Input id="display_name" maxLength={80} value={draft.display_name ?? ""} onChange={(e) => set({ display_name: e.target.value })} />
      </Field>
      <Field label="Giới thiệu ngắn" htmlFor="bio" optional hint="Bạn thích làm gì trong một đội thi?">
        <Textarea id="bio" rows={3} maxLength={1500} value={draft.bio ?? ""} onChange={(e) => set({ bio: e.target.value })} />
      </Field>
      <Field label="Thông tin liên hệ" htmlFor="contact_info" optional hint="Chỉ hiển thị với thành viên cùng đội và người đã kết nối với bạn.">
        <Input id="contact_info" maxLength={300} placeholder="Ví dụ: Zalo 09xx…, email, Facebook" value={draft.contact_info ?? ""} onChange={(e) => set({ contact_info: e.target.value })} />
      </Field>
    </div>
  );
}

export function SkillPicker({ onPick, exclude = [], placeholder = "Tìm kỹ năng: Figma, phân tích tài chính, PyTorch…" }: { placeholder?: string; onPick: (s: SkillRef & { path?: string[] }) => void; exclude?: number[] }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 180);
    return () => clearTimeout(t);
  }, [q]);
  const { data } = useSWR<{ items: (SkillRef & { path: string[] })[] }>(debounced.length >= 1 ? `/api/skills?q=${encodeURIComponent(debounced)}&limit=8` : null);
  const items = (data?.items ?? []).filter((s) => !exclude.includes(s.id));
  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  function pick(s: SkillRef & { path?: string[] }) {
    onPick(s);
    setQ("");
    setOpen(false);
  }
  return (
    <div className="relative" ref={box}>
      <label htmlFor={id} className="sr-only">Tìm kỹ năng</label>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <Input
        id={id}
        role="combobox"
        aria-expanded={open && items.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        placeholder={placeholder}
        className="pl-9"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === "Enter" && items[active]) { e.preventDefault(); pick(items[active]); }
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && items.length > 0 && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border border-line bg-surface p-1 shadow-pop">
          {items.map((s, i) => (
            <li
              key={s.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); pick(s); }}
              onMouseEnter={() => setActive(i)}
              className={clsx("cursor-pointer rounded-sm px-2.5 py-2 text-sm", i === active && "bg-surface-2")}
            >
              <span className="font-medium text-ink">{s.name_vi ?? s.name}</span>
              {s.name_vi && s.name_vi !== s.name && <span className="ml-1.5 text-ink-3">{s.name}</span>}
              <span className="block text-[12px] text-ink-3">{[DOMAIN_LABEL[s.domain], ...(s.path ?? [])].filter(Boolean).join(" › ")}</span>
            </li>
          ))}
        </ul>
      )}
      {open && debounced && data && items.length === 0 && (
        <p className="absolute z-20 mt-1 w-full rounded-md border border-line bg-surface px-3 py-2 text-[13px] text-ink-3 shadow-pop">
          Chưa có kỹ năng này trong danh mục. Hãy thử cách gọi khác.
        </p>
      )}
    </div>
  );
}
