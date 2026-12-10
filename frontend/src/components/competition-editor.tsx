"use client";

import { useState } from "react";

import { CATEGORY_LABEL } from "@/lib/format";
import type { CompetitionDetail } from "@/lib/types";
import { ChipGroup } from "./profile-fields";
import { Button, Checkbox, Field, Input, Select, Textarea } from "./ui";

type Round = CompetitionDetail["rounds"][number];
type Form = {
  rounds: Round[];
  entry_forms: CompetitionDetail["entry_forms"];
  deliverables: string;
  judging_criteria: string;
  overview: string; title: string; organizer_name: string; categories: string[]; target_participants: string; participation_mode: string;
  venue_city: string; venue_detail: string; team_min: string; team_max: string; solo: boolean; deadline_date: string; deadline_time: string;
  registration_opens_on: string; event_ends_on: string; cross_university: string; fee_vnd: string; prize_text: string;
  prize_total_vnd: string; registration_url: string; rules_url: string; official_url: string;
};

function initial(c?: Partial<CompetitionDetail>): Form {
  return {
    rounds: c?.rounds ?? [], entry_forms: c?.entry_forms ?? [],
    deliverables: c?.deliverables ?? "", judging_criteria: c?.judging_criteria ?? "",
    overview: c?.overview ?? "", title: c?.title ?? "", organizer_name: c?.organizer ?? "", categories: c?.categories ?? [], target_participants: c?.target_participants ?? "",
    participation_mode: c?.participation_mode ?? "unknown", venue_city: c?.venue_city ?? "", venue_detail: c?.venue_detail ?? "",
    team_min: c?.team_min?.toString() ?? "", team_max: c?.team_max?.toString() ?? "", solo: Boolean(c?.solo_allowed), deadline_date: c?.deadline?.date ?? "",
    deadline_time: c?.deadline?.time ?? "", registration_opens_on: c?.opens_on ?? "", event_ends_on: c?.event_ends_on ?? "",
    cross_university: c?.cross_university ?? "unknown", fee_vnd: c?.fee_vnd?.toString() ?? "", prize_text: c?.prize_text ?? "",
    prize_total_vnd: c?.prize_total_vnd?.toString() ?? "", registration_url: c?.registration_url ?? "", rules_url: c?.rules_url ?? "",
    official_url: c?.official_url ?? "",
  };
}

/** Builds a partial update: only fields the editor actually changed are sent, so untouched values keep their provenance. */
function diff(form: Form, base: Form): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const s = (v: string) => (v.trim() === "" ? null : v.trim());
  const n = (v: string) => (v.trim() === "" ? null : Number(v));
  const simple: (keyof Form)[] = ["deliverables", "judging_criteria", "overview", "title", "organizer_name", "target_participants", "participation_mode", "venue_city", "venue_detail",
    "cross_university", "prize_text", "registration_url", "rules_url", "official_url"];
  for (const k of simple) if (form[k] !== base[k]) out[k] = s(form[k] as string);
  if (form.categories.join() !== base.categories.join()) out.categories = form.categories;
  if (form.fee_vnd !== base.fee_vnd) out.fee_vnd = n(form.fee_vnd);
  if (form.prize_total_vnd !== base.prize_total_vnd) out.prize_total_vnd = n(form.prize_total_vnd);
  if (form.team_min !== base.team_min || form.team_max !== base.team_max || form.solo !== base.solo) out.team_size = { min: n(form.team_min), max: n(form.team_max), solo: form.solo };
  if (form.deadline_date !== base.deadline_date || form.deadline_time !== base.deadline_time)
    out.registration_deadline = form.deadline_date ? { date: form.deadline_date, time: form.deadline_time || null } : null;
  if (form.registration_opens_on !== base.registration_opens_on) out.registration_opens_on = form.registration_opens_on || null;
  if (form.event_ends_on !== base.event_ends_on) out.event_ends_on = form.event_ends_on || null;
  if (JSON.stringify(form.rounds) !== JSON.stringify(base.rounds)) out.rounds = form.rounds;
  if (JSON.stringify(form.entry_forms) !== JSON.stringify(base.entry_forms)) out.entry_forms = form.entry_forms;
  return out;
}

export function CompetitionEditor({ competition, onSubmit, submitLabel = "Lưu thay đổi", requireTitle }: {
  competition?: Partial<CompetitionDetail>;
  onSubmit: (patch: Record<string, unknown>) => Promise<void>;
  submitLabel?: string;
  requireTitle?: boolean;
}) {
  const [base] = useState(() => initial(competition));
  const [form, setForm] = useState(base);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
  const updateRound = (index: number, change: Partial<Round>) =>
    set({ rounds: form.rounds.map((round, i) => i === index ? { ...round, ...change } : round) });
  const patch = diff(form, requireTitle ? initial() : base);
  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await onSubmit(patch);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Tên cuộc thi" htmlFor="ce-title"><Input id="ce-title" required={requireTitle} minLength={4} maxLength={300} value={form.title} onChange={(e) => set({ title: e.target.value })} /></Field>
      <Field label="Đơn vị tổ chức" htmlFor="ce-org"><Input id="ce-org" maxLength={300} value={form.organizer_name} onChange={(e) => set({ organizer_name: e.target.value })} /></Field>
      <ChipGroup label="Lĩnh vực" max={3} options={Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }))} value={form.categories} onChange={(v) => set({ categories: v })} />
      <Field label="Tổng quan" htmlFor="ce-overview"><Textarea id="ce-overview" rows={3} maxLength={1200} value={form.overview} onChange={(e) => set({ overview: e.target.value })} /></Field>
      <Field label="Đối tượng tham gia" htmlFor="ce-target"><Textarea id="ce-target" rows={2} maxLength={2000} value={form.target_participants} onChange={(e) => set({ target_participants: e.target.value })} /></Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Hạn đăng ký" htmlFor="ce-dl"><Input id="ce-dl" type="date" value={form.deadline_date} onChange={(e) => set({ deadline_date: e.target.value })} /></Field>
        <Field label="Giờ (nếu có)" htmlFor="ce-dlt" hint="Để trống nếu thể lệ không ghi giờ."><Input id="ce-dlt" type="time" value={form.deadline_time} onChange={(e) => set({ deadline_time: e.target.value })} /></Field>
        <Field label="Mở đăng ký" htmlFor="ce-open"><Input id="ce-open" type="date" value={form.registration_opens_on} onChange={(e) => set({ registration_opens_on: e.target.value })} /></Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Kết thúc cuộc thi" htmlFor="ce-end"><Input id="ce-end" type="date" value={form.event_ends_on} onChange={(e) => set({ event_ends_on: e.target.value })} /></Field>
        <Field label="Số người tối thiểu" htmlFor="ce-min"><Input id="ce-min" type="number" min={1} max={20} value={form.team_min} onChange={(e) => set({ team_min: e.target.value })} /></Field>
        <Field label="Số người tối đa" htmlFor="ce-max"><Input id="ce-max" type="number" min={1} max={20} value={form.team_max} onChange={(e) => set({ team_max: e.target.value })} /></Field>
      </div>
      <Checkbox checked={form.solo} onChange={(e) => set({ solo: e.target.checked })} label="Cũng nhận dự thi cá nhân"
        description="Khi thể lệ ghi “cá nhân hoặc nhóm 3–5 người”: đội vẫn cần đủ số tối thiểu, một người có thể thi riêng." />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Hình thức" htmlFor="ce-mode">
          <Select id="ce-mode" value={form.participation_mode} onChange={(e) => set({ participation_mode: e.target.value })}>
            <option value="unknown">Chưa rõ</option><option value="online">Trực tuyến</option><option value="offline">Trực tiếp</option><option value="hybrid">Kết hợp</option>
          </Select>
        </Field>
        <Field label="Thành phố" htmlFor="ce-city"><Input id="ce-city" maxLength={80} value={form.venue_city} onChange={(e) => set({ venue_city: e.target.value })} /></Field>
        <Field label="Đội liên trường" htmlFor="ce-cross">
          <Select id="ce-cross" value={form.cross_university} onChange={(e) => set({ cross_university: e.target.value })}>
            <option value="unknown">Chưa rõ</option><option value="allowed">Cho phép</option><option value="same_institution_only">Cùng một trường</option>
          </Select>
        </Field>
      </div>
      <Field label="Địa điểm cụ thể" htmlFor="ce-venue"><Input id="ce-venue" maxLength={300} value={form.venue_detail} onChange={(e) => set({ venue_detail: e.target.value })} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Lệ phí (đồng, 0 nếu miễn phí)" htmlFor="ce-fee"><Input id="ce-fee" type="number" min={0} value={form.fee_vnd} onChange={(e) => set({ fee_vnd: e.target.value })} /></Field>
        <Field label="Tổng giải thưởng (đồng)" htmlFor="ce-prize"><Input id="ce-prize" type="number" min={0} value={form.prize_total_vnd} onChange={(e) => set({ prize_total_vnd: e.target.value })} /></Field>
      </div>
      <Field label="Mô tả giải thưởng" htmlFor="ce-prizet"><Textarea id="ce-prizet" rows={2} maxLength={2000} value={form.prize_text} onChange={(e) => set({ prize_text: e.target.value })} /></Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Link đăng ký" htmlFor="ce-reg"><Input id="ce-reg" type="url" value={form.registration_url} onChange={(e) => set({ registration_url: e.target.value })} /></Field>
        <Field label="Link thể lệ" htmlFor="ce-rules"><Input id="ce-rules" type="url" value={form.rules_url} onChange={(e) => set({ rules_url: e.target.value })} /></Field>
        <Field label="Trang chính thức" htmlFor="ce-off"><Input id="ce-off" type="url" value={form.official_url} onChange={(e) => set({ official_url: e.target.value })} /></Field>
      </div>
      <Field label="Bài dự thi cần nộp" htmlFor="ce-deliverables"><Textarea id="ce-deliverables" maxLength={3000} value={form.deliverables} onChange={(e) => set({ deliverables: e.target.value })} /></Field>
      <Field label="Tiêu chí chấm" htmlFor="ce-criteria"><Textarea id="ce-criteria" maxLength={3000} value={form.judging_criteria} onChange={(e) => set({ judging_criteria: e.target.value })} /></Field>
      <details className="space-y-3 border-t border-line pt-3">
        <summary className="cursor-pointer font-medium">Mốc thời gian ({form.rounds.length})</summary>
        {form.rounds.map((r, i) => <fieldset key={i} className="grid gap-2 border-b border-line py-3 sm:grid-cols-2">
          <legend className="text-sm font-medium">{r.name || "Mốc mới"}</legend>
          <label>Loại mốc<Select value={r.kind} onChange={(e) => updateRound(i, { kind: e.target.value as Round["kind"] })}>
            <option value="round">Vòng thi</option><option value="submission">Hạn nộp</option><option value="results">Công bố kết quả</option>
          </Select></label>
          <label>Tên mốc<Input required maxLength={200} value={r.name} onChange={(e) => updateRound(i, { name: e.target.value })} /></label>
          <label>Từ ngày<Input type="date" value={r.starts_on ?? ""} onChange={(e) => updateRound(i, { starts_on: e.target.value || null })} /></label>
          <label>Đến ngày<Input type="date" min={r.starts_on ?? undefined} value={r.ends_on ?? ""} onChange={(e) => updateRound(i, { ends_on: e.target.value || null })} /></label>
          <label>Hướng dẫn<Textarea maxLength={500} value={r.instructions ?? ""} onChange={(e) => updateRound(i, { instructions: e.target.value || null })} /></label>
          <label>Link tài liệu<Input type="url" maxLength={600} value={r.resource_url ?? ""} onChange={(e) => updateRound(i, { resource_url: e.target.value || null })} /></label>
          <label>Cần nộp ở mốc này<Textarea maxLength={600} value={r.deliverables ?? ""} onChange={(e) => updateRound(i, { deliverables: e.target.value || null })} /></label>
          <label>Tình trạng lịch<Select value={r.schedule_status ?? "planned"} onChange={(e) => updateRound(i, { schedule_status: e.target.value as Round["schedule_status"] })}>
            <option value="planned">Theo kế hoạch</option><option value="tentative">Dự kiến</option><option value="rescheduled">Đã dời lịch</option><option value="actual">Đã diễn ra</option>
          </Select></label>
          <button type="button" className="link w-fit text-sm" onClick={() => set({ rounds: form.rounds.filter((_, n) => n !== i) })}>Bỏ mốc</button>
        </fieldset>)}
        {form.rounds.length < 10 && <button type="button" className="link text-sm" onClick={() => set({ rounds: [...form.rounds, {
          name: "", kind: "round", starts_on: null, ends_on: null, mode: "unknown", location: null, instructions: null, resource_url: null, mandatory_attendance: null,
        }] })}>Thêm mốc thời gian</button>}
      </details>
      <details className="space-y-3 border-t border-line pt-3">
        <summary className="cursor-pointer font-medium">Biểu mẫu theo đối tượng ({form.entry_forms.length})</summary>
        {form.entry_forms.map((item, i) => <fieldset key={i} className="grid gap-2 sm:grid-cols-2">
          <label>Đối tượng<Input required minLength={2} maxLength={280} value={item.label} onChange={(e) => set({ entry_forms: form.entry_forms.map((x, j) => j === i ? { ...x, label: e.target.value } : x) })} /></label>
          <label>Đường dẫn<Input required type="url" maxLength={600} value={item.url} onChange={(e) => set({ entry_forms: form.entry_forms.map((x, j) => j === i ? { ...x, url: e.target.value } : x) })} /></label>
          <button type="button" className="link w-fit text-sm" onClick={() => set({ entry_forms: form.entry_forms.filter((_, j) => j !== i) })}>Bỏ biểu mẫu</button>
        </fieldset>)}
        {form.entry_forms.length < 8 && <button type="button" className="link text-sm" onClick={() => set({ entry_forms: [...form.entry_forms, { label: "", url: "" }] })}>Thêm biểu mẫu</button>}
      </details>
      <div className="flex items-center justify-end gap-3">
        <span className="text-[13px] text-ink-3">{Object.keys(patch).length ? `${Object.keys(patch).length} trường thay đổi` : "Chưa có thay đổi"}</span>
        <Button type="submit" loading={busy} disabled={!Object.keys(patch).length}>{submitLabel}</Button>
      </div>
    </form>
  );
}
