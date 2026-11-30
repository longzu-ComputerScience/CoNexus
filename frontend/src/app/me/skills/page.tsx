"use client";

import { Check, EyeOff, FileUp, Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import useSWR from "swr";

import { Dialog } from "@/components/overlay";
import { SkillPicker } from "@/components/profile-fields";
import { RequireLogin } from "@/components/require-login";
import { SkillGraphView } from "@/components/skill-graph";
import { GitHubPanel } from "@/components/skills/github-panel";
import { useToast } from "@/components/toast";
import { Button, EmptyState, Field, Input, Panel, SectionTitle, Select, Skeleton, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { SOURCE_LABEL } from "@/lib/format";
import type { Evidence, Me, SkillGraph, SkillSummary } from "@/lib/types";

type Project = { id: string; title: string; description: string | null; url: string | null; user_role: string | null; team_size: number | null; source: string; is_hidden: boolean; started_on: string | null; ended_on: string | null };

function SkillsPage({ me }: { me: Me }) {
  const toast = useToast();
  const { data: skills, mutate: reloadSkills } = useSWR<{ skills: SkillSummary[]; pending_suggestions: number }>("/api/me/skills");
  const { data: graph, mutate: reloadGraph } = useSWR<SkillGraph>("/api/me/graph");
  const { data: projects, mutate: reloadProjects } = useSWR<{ projects: Project[] }>("/api/me/projects");
  const reload = () => { reloadSkills(); reloadGraph(); reloadProjects(); };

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
    try {
      await apiSend("PATCH", `/api/me/evidence/${id}`, { status });
      reload();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight">Hồ sơ năng lực</h1>
          <p className="mt-1 max-w-2xl text-[15px] text-ink-2">
            Mỗi kỹ năng đi kèm bằng chứng: tự khai báo, dự án, CV hoặc repository. CoNexus không chấm điểm năng lực — chỉ cho thấy kỹ năng được chứng minh đến đâu.
          </p>
        </div>
        {me.handle && <Link href={`/u/${me.handle}`} className="link text-sm">Xem như người khác thấy</Link>}
      </div>

      {suggestions.length > 0 && (
        <Panel className="mt-6 p-4">
          <SectionTitle>Cần bạn xác nhận ({suggestions.length})</SectionTitle>
          <p className="-mt-2 mb-3 text-[13px] text-ink-3">Gợi ý được tìm thấy tự động. Xác nhận nếu đúng, từ chối nếu sai, hoặc ẩn khỏi hồ sơ công khai.</p>
          <ul className="divide-y divide-line">
            {suggestions.slice(0, 12).map(({ s, e }) => (
              <li key={e.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{s.skill.name_vi ?? s.skill.name}</span>
                  <span className="text-ink-3"> · {SOURCE_LABEL[e.source_type] ?? e.source_type}</span>
                  {e.excerpt && <p className="truncate font-mono text-[12px] text-ink-3">{e.excerpt}</p>}
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => setEvidence(e.id, "confirmed")}><Check className="size-3.5" /> Đúng</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEvidence(e.id, "rejected")}><X className="size-3.5" /> Sai</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEvidence(e.id, "hidden")} aria-label="Ẩn khỏi hồ sơ công khai"><EyeOff className="size-3.5" /></Button>
                </div>
              </li>
            ))}
          </ul>
          {suggestions.length > 12 && <p className="mt-2 text-[13px] text-ink-3">Còn {suggestions.length - 12} gợi ý khác — xử lý xong những mục trên để xem tiếp.</p>}
        </Panel>
      )}

      <section className="mt-8" aria-labelledby="graph">
        <SectionTitle id="graph">Đồ thị năng lực</SectionTitle>
        {!graph ? <Skeleton className="h-[520px]" /> : graph.skills.length === 0 ? (
          <EmptyState title="Chưa có kỹ năng nào">Thêm kỹ năng bạn tự tin, mô tả một dự án hoặc kết nối GitHub ở bên dưới.</EmptyState>
        ) : (
          <SkillGraphView graph={graph} evidence={evidence} />
        )}
      </section>

      <div className="mt-10 grid gap-8 lg:grid-cols-2 [&>*]:min-w-0">
        <SelfSkills skills={skills?.skills ?? []} onChanged={reload} />
        <Projects projects={projects?.projects} onChanged={reload} />
      </div>

      <div className="mt-10 grid gap-8 lg:grid-cols-2 [&>*]:min-w-0">
        <section aria-labelledby="github">
          <SectionTitle id="github">GitHub</SectionTitle>
          <Panel className="p-4"><GitHubPanel onChanged={reload} /></Panel>
        </section>
        <CvImport onChanged={reload} />
      </div>
    </div>
  );
}

function SelfSkills({ skills, onChanged }: { skills: SkillSummary[]; onChanged: () => void }) {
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

function Projects({ projects, onChanged }: { projects?: Project[]; onChanged: () => void }) {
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
      toast("good", "suggestions" in r && r.suggestions ? `Đã lưu. Tìm thấy ${r.suggestions} kỹ năng trong mô tả — hãy xác nhận ở trên.` : "Đã lưu dự án.");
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
        {!projects && <li className="p-3.5"><Skeleton className="h-10" /></li>}
        {projects?.length === 0 && <li className="px-3.5 py-3 text-sm text-ink-3">Mô tả dự án đã làm (môn học, cuộc thi, CLB…) để CoNexus gợi ý kỹ năng có bằng chứng.</li>}
        {projects?.map((p) => (
          <li key={p.id} className="flex items-start gap-2 px-3.5 py-2.5">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">{p.title}{p.source === "github" && <span className="ml-1.5 text-[12px] font-normal text-ink-3">GitHub</span>}</p>
              {(p.user_role || p.description) && <p className="line-clamp-2 text-[13px] text-ink-3">{[p.user_role, p.description].filter(Boolean).join(" — ")}</p>}
            </div>
            {p.source === "manual" && (
              <>
                <button onClick={() => setEditing(p)} className="rounded p-1.5 text-ink-3 hover:text-ink" aria-label={`Sửa ${p.title}`}><Pencil className="size-4" /></button>
                <button onClick={() => confirm(`Xóa dự án “${p.title}” và bằng chứng liên quan?`) && apiSend("DELETE", `/api/me/projects/${p.id}`).then(onChanged)} className="rounded p-1.5 text-ink-3 hover:text-bad" aria-label={`Xóa ${p.title}`}><Trash2 className="size-4" /></button>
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

function CvImport({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  async function submitText() {
    setBusy(true);
    try {
      const r = await apiSend<{ suggestions: number }>("POST", "/api/me/skills/extract", { text, source: "cv" });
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
      const r = await apiSend<{ suggestions: number }>("POST", "/api/me/skills/extract-file", fd);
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
      </Panel>
    </section>
  );
}

export default function Page() {
  return <RequireLogin>{(me) => <SkillsPage me={me} />}</RequireLogin>;
}
