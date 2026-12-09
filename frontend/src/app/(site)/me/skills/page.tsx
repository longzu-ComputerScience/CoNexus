"use client";

import { Check, EyeOff, FileUp, Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";

import { LoadFailed } from "@/components/load-failed";
import { Dialog } from "@/components/overlay";
import { SkillPicker } from "@/components/profile-fields";
import { RequireLogin } from "@/components/require-login";
import { ProfileCompletion } from "@/components/profile-completion";
import { SkillGraphView } from "@/components/skill-graph";
import { GitHubPanel } from "@/components/skills/github-panel";
import { useAssistantSubject } from "@/components/assistant/session";
import { useToast } from "@/components/toast";
import { Button, EmptyState, Field, Input, Panel, SectionTitle, Select, Skeleton, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { DISCIPLINE_LABEL, SOURCE_LABEL } from "@/lib/format";
import type { Evidence, Me, SkillGraph, SkillSummary } from "@/lib/types";

type Project = { id: string; title: string; description: string | null; url: string | null; user_role: string | null; team_size: number | null; source: string; is_hidden: boolean; started_on: string | null; ended_on: string | null };

// What each kind of change can alter. Profile suggestions read skills, evidence and projects, so every change here
// refreshes them; projects change only when a project (or a GitHub repository) does.
const SKILLS = "/api/me/skills";
const GRAPH = "/api/me/graph";
const PROJECTS = "/api/me/projects";
const SUGGESTIONS = "/api/me/profile/suggestions";
const AFFECTS = {
  evidence: [SKILLS, GRAPH, SUGGESTIONS],
  project: [PROJECTS, SKILLS, GRAPH, SUGGESTIONS],
  everything: [PROJECTS, SKILLS, GRAPH, SUGGESTIONS],
} as const;

function SkillsPage({ me }: { me: Me }) {
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const skillsQ = useSWR<{ skills: SkillSummary[]; pending_suggestions: number }>(SKILLS);
  const graphQ = useSWR<SkillGraph>(GRAPH);
  const projectsQ = useSWR<{ projects: Project[] }>(PROJECTS);
  const suggestionsQ = useSWR(SUGGESTIONS);
  const skills = skillsQ.data;
  const graph = graphQ.data;
  const refresh = (what: keyof typeof AFFECTS) => Promise.all(AFFECTS[what].map((k) => mutate(k)));
  const [deciding, setDeciding] = useState<Set<string>>(new Set());
  useAssistantSubject({ kind: "profile", label: "hồ sơ năng lực của bạn" });

  const evidence = useMemo(() => {
    const m: Record<number, Evidence[]> = {};
    for (const s of skills?.skills ?? []) m[s.skill.id] = s.evidence ?? [];
    return m;
  }, [skills]);
  const suggestions = useMemo(
    () => (skills?.skills ?? []).flatMap((s) => (s.evidence ?? []).filter((e) => e.status === "suggested").map((e) => ({ s, e }))),
    [skills],
  );

  async function setEvidence(id: string, status: string) {
    if (deciding.has(id)) return; // one decision per suggestion at a time
    setDeciding((d) => new Set(d).add(id));
    try {
      await apiSend("PATCH", `/api/me/evidence/${id}`, { status });
      await refresh("evidence");
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setDeciding((d) => {
        const n = new Set(d);
        n.delete(id);
        return n;
      });
    }
  }

  // The panels above the graph (suggestions to confirm, profile completion) depend on these two reads. Waiting for
  // both before drawing the page keeps them from appearing later and pushing everything down. Both are small.
  const waiting = (!skills && !skillsQ.error) || (!suggestionsQ.data && !suggestionsQ.error);
  if (waiting) {
    return (
      <div className="mx-auto min-h-[calc(100dvh-3.5rem)] max-w-6xl space-y-4 px-4 pb-16 pt-8 sm:px-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-5 w-[28rem] max-w-full" />
        <Skeleton className="mt-8 h-[420px]" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight">Hồ sơ năng lực</h1>
          <p className="mt-1 max-w-2xl text-[15px] text-ink-2">
            Kỹ năng kèm bằng chứng từ dự án, CV hoặc GitHub. Đây là mức bằng chứng, không phải điểm năng lực.
          </p>
        </div>
        {me.handle && <Link href={`/u/${me.handle}`} className="link text-sm">Xem như người khác thấy</Link>}
      </div>

      {skillsQ.error && !skills && <LoadFailed className="mt-6" error={skillsQ.error} retry={() => skillsQ.mutate()} />}

      <ProfileCompletion userId={me.id} />

      {suggestions.length > 0 && (
        <Panel className="mt-6 p-4">
          <SectionTitle>Cần bạn xác nhận ({suggestions.length})</SectionTitle>
          <p className="-mt-2 mb-3 text-[13px] text-ink-3">Tìm thấy trong dự án, CV hoặc GitHub. Xác nhận nếu đúng; gợi ý bạn đánh dấu sai sẽ không được dùng.</p>
          <ul className="divide-y divide-line">
            {suggestions.slice(0, 12).map(({ s, e }) => (
              <li key={e.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{s.skill.name_vi ?? s.skill.name}</span>
                  <span className="text-ink-3"> · {SOURCE_LABEL[e.source_type] ?? e.source_type}</span>
                  {e.excerpt && <p className="truncate font-mono text-[12px] text-ink-3">{e.excerpt}</p>}
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="secondary" disabled={deciding.has(e.id)} onClick={() => setEvidence(e.id, "confirmed")}><Check className="size-3.5" /> Đúng</Button>
                  <Button size="sm" variant="ghost" disabled={deciding.has(e.id)} onClick={() => setEvidence(e.id, "rejected")}><X className="size-3.5" /> Sai</Button>
                  <Button size="sm" variant="ghost" disabled={deciding.has(e.id)} onClick={() => setEvidence(e.id, "hidden")} aria-label="Ẩn khỏi hồ sơ công khai"><EyeOff className="size-3.5" /></Button>
                </div>
              </li>
            ))}
          </ul>
          {suggestions.length > 12 && <p className="mt-2 text-[13px] text-ink-3">Còn {suggestions.length - 12} gợi ý khác. Xử lý xong những mục trên để xem tiếp.</p>}
        </Panel>
      )}

      <section className="mt-8" aria-labelledby="graph">
        <SectionTitle id="graph">Đồ thị năng lực</SectionTitle>
        {graphQ.error && !graph ? <LoadFailed error={graphQ.error} retry={() => graphQ.mutate()} /> : !graph ? <Skeleton className="h-[420px]" /> : graph.skills.length === 0 ? (
          <EmptyState title="Chưa có kỹ năng nào">Thêm kỹ năng bạn tự tin, mô tả một dự án hoặc kết nối GitHub ở bên dưới.</EmptyState>
        ) : (
          <SkillGraphView graph={graph} evidence={evidence} />
        )}
      </section>

      <div className="mt-10 grid gap-8 lg:grid-cols-2 [&>*]:min-w-0">
        {skills ? <SelfSkills skills={skills.skills} onChanged={() => refresh("evidence")} /> : <section />}
        <Projects projects={projectsQ.data?.projects} error={projectsQ.error} retry={() => projectsQ.mutate()} onChanged={() => refresh("project")} />
      </div>

      <div className="mt-10 grid gap-8 lg:grid-cols-2 [&>*]:min-w-0">
        <section aria-labelledby="github">
          <SectionTitle id="github">GitHub</SectionTitle>
          <Panel className="p-4"><GitHubPanel onChanged={() => refresh("everything")} /></Panel>
        </section>
        <CvImport onChanged={() => refresh("evidence")} />
      </div>
    </div>
  );
}

function SelfSkills({ skills, onChanged }: { skills: SkillSummary[]; onChanged: () => unknown }) {
  const toast = useToast();
  const mine = skills.filter((s) => s.sources.includes("self_reported") || s.self_level);
  async function patch(id: number, body: object) {
    try {
      await apiSend("PATCH", `/api/me/skills/${id}`, body);
      onChanged();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }
  return (
    <section aria-labelledby="self">
      <SectionTitle id="self">Kỹ năng tự khai báo</SectionTitle>
      <SkillPicker exclude={mine.map((m) => m.skill.id)} onPick={(s) => apiSend("POST", "/api/me/skills", { skill_id: s.id }).then(onChanged).catch((e) => toast("bad", (e as Error).message))} />
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface">
        {mine.length === 0 && <li className="px-3.5 py-3 text-sm text-ink-3">Chưa có kỹ năng tự khai báo.</li>}
        {mine.map((s) => (
          <li key={s.skill.id} className="flex items-center gap-2 px-3.5 py-2">
            <span className="min-w-0 flex-1 truncate text-sm">{s.skill.name_vi ?? s.skill.name}{s.hidden && <span className="ml-1.5 text-[12px] text-ink-3">(đang ẩn)</span>}</span>
            <label htmlFor={`l${s.skill.id}`} className="sr-only">Mức độ tự đánh giá</label>
            <Select id={`l${s.skill.id}`} className="h-8 w-auto text-[13px]" value={s.self_level ?? "unspecified"} onChange={(e) => patch(s.skill.id, { self_level: e.target.value })}>
              <option value="unspecified">Mức độ…</option>
              <option value="beginner">Mới bắt đầu</option>
              <option value="intermediate">Đã làm dự án</option>
              <option value="advanced">Thành thạo</option>
            </Select>
            <button onClick={() => patch(s.skill.id, { hidden: !s.hidden })} className="rounded p-1.5 text-ink-3 hover:text-ink" aria-label={s.hidden ? "Hiện kỹ năng" : "Ẩn kỹ năng"}><EyeOff className="size-4" /></button>
            <button onClick={() => patch(s.skill.id, { rejected: true })} className="rounded p-1.5 text-ink-3 hover:text-bad" aria-label="Xóa kỹ năng"><Trash2 className="size-4" /></button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const EMPTY: Omit<Project, "id" | "source"> = { title: "", description: "", url: "", user_role: "", team_size: null, is_hidden: false, started_on: null, ended_on: null };

function Projects({ projects, error, retry, onChanged }: { projects?: Project[]; error?: unknown; retry: () => unknown; onChanged: () => unknown }) {
  const toast = useToast();
  const [editing, setEditing] = useState<Partial<Project> | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!editing) return;
    setBusy(true);
    const body = { ...EMPTY, ...editing, url: editing.url || null, description: editing.description || null, user_role: editing.user_role || null };
    delete (body as Partial<Project>).id;
    delete (body as Partial<Project>).source;
    try {
      const r = editing.id
        ? await apiSend<Project>("PATCH", `/api/me/projects/${editing.id}`, body)
        : await apiSend<Project & { suggestions: number }>("POST", "/api/me/projects", body);
      toast("good", "suggestions" in r && r.suggestions ? `Đã lưu. Tìm thấy ${r.suggestions} kỹ năng trong mô tả, hãy xác nhận ở trên.` : "Đã lưu dự án.");
      setEditing(null);
      onChanged();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="projects">
      <SectionTitle id="projects" action={<Button size="sm" variant="secondary" onClick={() => setEditing({ ...EMPTY })}><Plus className="size-3.5" /> Thêm dự án</Button>}>Dự án</SectionTitle>
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {!projects && (error ? <li className="p-2"><LoadFailed error={error} retry={retry} /></li> : <li className="p-3.5"><Skeleton className="h-10" /></li>)}
        {projects?.length === 0 && <li className="px-3.5 py-3 text-sm text-ink-3">Mô tả dự án đã làm (môn học, cuộc thi, CLB…) để CoNexus gợi ý kỹ năng có bằng chứng.</li>}
        {projects?.map((p) => (
          <li key={p.id} className="flex items-start gap-2 px-3.5 py-2.5">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">{p.title}{p.source === "github" && <span className="ml-1.5 text-[12px] font-normal text-ink-3">GitHub</span>}</p>
              {(p.user_role || p.description) && <p className="line-clamp-2 text-[13px] text-ink-3">{[p.user_role, p.description].filter(Boolean).join(" · ")}</p>}
            </div>
            {p.source === "manual" && (
              <>
                <button onClick={() => setEditing(p)} className="rounded p-1.5 text-ink-3 hover:text-ink" aria-label={`Sửa ${p.title}`}><Pencil className="size-4" /></button>
                <button onClick={() => confirm(`Xóa dự án “${p.title}” và bằng chứng liên quan?`) && apiSend("DELETE", `/api/me/projects/${p.id}`).then(onChanged, (e) => toast("bad", (e as Error).message))} className="rounded p-1.5 text-ink-3 hover:text-bad" aria-label={`Xóa ${p.title}`}><Trash2 className="size-4" /></button>
              </>
            )}
          </li>
        ))}
      </ul>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)} title={editing?.id ? "Sửa dự án" : "Thêm dự án"} wide
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Hủy</Button><Button loading={busy} disabled={!editing?.title || editing.title.length < 2} onClick={save}>Lưu</Button></>}>
        {editing && (
          <div className="space-y-4">
            <Field label="Tên dự án" htmlFor="p-title"><Input id="p-title" maxLength={200} value={editing.title ?? ""} onChange={(e) => setEditing({ ...editing, title: e.target.value })} /></Field>
            <Field label="Vai trò của bạn" htmlFor="p-role" optional><Input id="p-role" maxLength={120} placeholder="Ví dụ: phụ trách nghiên cứu thị trường và thuyết trình" value={editing.user_role ?? ""} onChange={(e) => setEditing({ ...editing, user_role: e.target.value })} /></Field>
            <Field label="Mô tả" htmlFor="p-desc" optional hint="Bạn đã làm gì, dùng công cụ/phương pháp nào, kết quả ra sao."><Textarea id="p-desc" rows={4} maxLength={5000} value={editing.description ?? ""} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <Field label="Liên kết" htmlFor="p-url" optional><Input id="p-url" type="url" placeholder="https://" value={editing.url ?? ""} onChange={(e) => setEditing({ ...editing, url: e.target.value })} /></Field>
              <Field label="Số người" htmlFor="p-size" optional><Input id="p-size" type="number" min={1} max={50} value={editing.team_size ?? ""} onChange={(e) => setEditing({ ...editing, team_size: e.target.value ? Number(e.target.value) : null })} /></Field>
            </div>
          </div>
        )}
      </Dialog>
    </section>
  );
}

type FieldSuggestion = { field: string; suggested: unknown; display: string; current: unknown; evidence: string; conflict: boolean };
const FIELD_NAME: Record<string, string> = { institution_id: "Trường", major: "Ngành học", study_year: "Năm học", disciplines: "Lĩnh vực học" };

function shown(field: string, v: unknown, display?: string): string {
  if (v === null || v === undefined) return "Chưa có";
  if (field === "disciplines" && Array.isArray(v)) return v.map((x) => DISCIPLINE_LABEL[x] ?? x).join(", ");
  if (field === "study_year") return `Năm ${v}`;
  if (field === "institution_id") return display ?? String(v);
  return String(v);
}

/** Fields read from the CV, previewed side by side with the profile. Nothing changes until the person applies. */
function ProfileSuggestions({ items, onDone }: { items: FieldSuggestion[]; onDone: () => void }) {
  const toast = useToast();
  const [chosen, setChosen] = useState<Record<string, boolean>>(() => Object.fromEntries(items.map((i) => [i.field, !i.conflict])));
  const [saving, setSaving] = useState(false);
  async function apply() {
    const body = Object.fromEntries(items.filter((i) => chosen[i.field]).map((i) => [i.field, i.suggested]));
    setSaving(true);
    try {
      await apiSend("PATCH", "/api/me/profile", body);
      toast("good", "Đã cập nhật hồ sơ.");
      onDone();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="rounded-md border border-line">
      <p className="border-b border-line px-3.5 py-2.5 text-sm font-medium">Thông tin hồ sơ tìm thấy trong CV</p>
      <ul className="divide-y divide-line">
        {items.map((i) => (
          <li key={i.field} className="flex gap-3 px-3.5 py-2.5 text-sm">
            <input
              type="checkbox"
              id={`sugg-${i.field}`}
              className="mt-1 size-4 accent-[var(--brand)]"
              checked={chosen[i.field] ?? false}
              onChange={(e) => setChosen({ ...chosen, [i.field]: e.target.checked })}
            />
            <label htmlFor={`sugg-${i.field}`} className="min-w-0 flex-1">
              <span className="text-ink-3">{FIELD_NAME[i.field] ?? i.field}: </span>
              <span className="font-medium text-ink">{shown(i.field, i.suggested, i.display)}</span>
              {i.conflict && <span className="block text-[13px] text-accent">Khác với hồ sơ hiện tại ({shown(i.field, i.current)}). Chỉ thay khi bạn chọn.</span>}
              <span className="mt-0.5 block line-clamp-2 text-[13px] text-ink-3">Trong CV: “{i.evidence}”</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 border-t border-line px-3.5 py-2.5">
        <Button size="sm" loading={saving} disabled={!Object.values(chosen).some(Boolean)} onClick={apply}>Áp dụng các mục đã chọn</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Giữ nguyên hồ sơ</Button>
      </div>
    </div>
  );
}

function CvImport({ onChanged }: { onChanged: () => unknown }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [fields, setFields] = useState<FieldSuggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  async function submitText() {
    setBusy(true);
    try {
      const r = await apiSend<{ suggestions: number; profile_suggestions?: FieldSuggestion[] }>("POST", "/api/me/skills/extract", { text, source: "cv" });
      setFields(r.profile_suggestions ?? []);
      toast("good", r.suggestions ? `Tìm thấy ${r.suggestions} kỹ năng gợi ý.` : "Chưa nhận ra kỹ năng nào.");
      setText("");
      onChanged();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function upload(f: File) {
    setBusy(true);
    const fd = new FormData();
    fd.append("file", f);
    try {
      const r = await apiSend<{ suggestions: number; profile_suggestions?: FieldSuggestion[] }>("POST", "/api/me/skills/extract-file", fd);
      setFields(r.profile_suggestions ?? []);
      toast("good", r.suggestions ? `Tìm thấy ${r.suggestions} kỹ năng gợi ý từ CV.` : "Chưa nhận ra kỹ năng nào trong CV.");
      onChanged();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }
  return (
    <section aria-labelledby="cv">
      <SectionTitle id="cv">CV hoặc portfolio</SectionTitle>
      <Panel className="space-y-3 p-4">
        <p className="text-[13px] text-ink-3">Tải CV dạng PDF (tối đa 2 MB) hoặc dán nội dung. Tệp không được lưu lại; chỉ câu chứa kỹ năng được giữ làm bằng chứng để bạn xác nhận.</p>
        <input ref={file} type="file" accept="application/pdf" className="sr-only" id="cv-file" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        <label htmlFor="cv-file" className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-surface-2">
          <FileUp className="size-4" /> Chọn tệp PDF
        </label>
        <Textarea rows={4} placeholder="Hoặc dán nội dung CV / portfolio" aria-label="Nội dung CV" value={text} onChange={(e) => setText(e.target.value)} maxLength={30000} />
        <Button size="sm" variant="secondary" loading={busy} disabled={text.trim().length < 20} onClick={submitText}>Tìm kỹ năng</Button>
        {fields.length > 0 && <ProfileSuggestions key={fields.map((f) => f.field).join()} items={fields} onDone={() => setFields([])} />}
      </Panel>
    </section>
  );
}

export default function Page() {
  return <RequireLogin tall>{(me) => <SkillsPage me={me} />}</RequireLogin>;
}
