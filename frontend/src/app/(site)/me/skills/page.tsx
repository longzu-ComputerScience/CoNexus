"use client";

import clsx from "clsx";
import { Check, ChevronDown, ChevronRight, EyeOff, FileUp, Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";

import { LoadFailed } from "@/components/load-failed";
import { Dialog } from "@/components/overlay";
import { SkillPicker } from "@/components/profile-fields";
import { RequireLogin } from "@/components/require-login";
import { ProfileCompletion } from "@/components/profile-completion";
import { SkillInfo } from "@/components/skills/info";
import { SELF_LEVEL, SkillGraphView } from "@/components/skill-graph";
import { GitHubPanel } from "@/components/skills/github-panel";
import { useAssistantSubject } from "@/components/assistant/session";
import { useToast } from "@/components/toast";
import { Avatar, Button, Disclosure, Field, Input, SectionTitle, Select, Skeleton, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { DISCIPLINE_LABEL, SOURCE_LABEL } from "@/lib/format";
import type { Evidence, Me, Profile, SkillGraph, SkillSummary } from "@/lib/types";

type Project = { id: string; title: string; description: string | null; url: string | null; user_role: string | null; team_size: number | null; source: string; is_hidden: boolean; started_on: string | null; ended_on: string | null };

// What each kind of change can alter. Profile suggestions read skills, evidence and projects, so every change here
// refreshes them; projects change only when a project (or a GitHub repository) does.
const SKILLS = "/api/me/skills";
const GRAPH = "/api/me/graph";
const PROJECTS = "/api/me/projects";
const SUGGESTIONS = "/api/me/profile/suggestions";
const PROFILE = "/api/me/profile";
const AFFECTS = {
  evidence: [SKILLS, GRAPH, SUGGESTIONS],
  project: [PROJECTS, SKILLS, GRAPH, SUGGESTIONS],
  everything: [PROJECTS, SKILLS, GRAPH, SUGGESTIONS],
} as const;

/** Scrolls a part of the page into view (instantly with reduced motion) and, if given, focuses something in it. */
function bringIntoView(el: Element | null, focus?: HTMLElement | null, block: ScrollLogicalPosition = "center") {
  if (!el) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block, behavior: still ? "auto" : "smooth" });
  focus?.focus({ preventScroll: true });
}

type GitHubStatus = { connected: boolean; login?: string; verified?: boolean };

function SkillsPage({ me }: { me: Me }) {
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const skillsQ = useSWR<{ skills: SkillSummary[]; pending_suggestions: number }>(SKILLS);
  const graphQ = useSWR<SkillGraph>(GRAPH);
  const projectsQ = useSWR<{ projects: Project[] }>(PROJECTS);
  const suggestionsQ = useSWR(SUGGESTIONS);
  const profileQ = useSWR<Profile>(PROFILE);
  const githubQ = useSWR<GitHubStatus>("/api/me/github");
  const skills = skillsQ.data;
  const graph = graphQ.data;
  const refresh = (what: keyof typeof AFFECTS) => Promise.all(AFFECTS[what].map((k) => mutate(k)));
  const [deciding, setDeciding] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Partial<Project> | null>(null);
  // GitHub opens by itself when the page is the end of the GitHub sign-in round trip, which reports its outcome there.
  const [githubOpen, setGithubOpen] = useState(() => typeof window !== "undefined" && new URL(window.location.href).searchParams.has("github"));
  const [cvOpen, setCvOpen] = useState(false);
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

  // The ways in: each goes to the place where the existing flow starts.
  const addSkill = () => {
    const box = document.getElementById("them-ky-nang");
    bringIntoView(box, box?.querySelector("input"));
  };
  const addProject = () => setEditing({ ...EMPTY });
  const openCv = () => {
    setCvOpen(true);
    requestAnimationFrame(() => bringIntoView(document.getElementById("cv"), null, "start"));
  };
  const toConfirm = () => {
    const h = document.getElementById("xac-nhan-title");
    bringIntoView(document.getElementById("xac-nhan"), h, "start");
  };

  // The overview and the panels around the skills depend on these reads. Waiting for them before drawing the page
  // keeps them from appearing later and pushing everything down. All are small.
  const waiting = (!skills && !skillsQ.error) || (!suggestionsQ.data && !suggestionsQ.error) || (!profileQ.data && !profileQ.error);
  if (waiting) {
    return (
      <div className="mx-auto min-h-[calc(100dvh-3.5rem)] max-w-6xl space-y-4 px-4 pb-16 pt-8 sm:px-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-5 w-[28rem] max-w-full" />
        <Skeleton className="mt-6 h-24" />
        <Skeleton className="mt-8 h-[420px]" />
      </div>
    );
  }

  const gh = githubQ.data;
  const githubSummary = !gh ? undefined : !gh.connected ? "Chưa kết nối" : !gh.verified ? `Chờ xác minh tài khoản ${gh.login}` : `Đã kết nối ${gh.login}`;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="text-[26px] font-semibold tracking-tight">Hồ sơ năng lực</h1>
      <Overview me={me} profile={profileQ.data} skills={skills?.skills.length} projects={projectsQ.data?.projects.length} pending={suggestions.length} onPending={toConfirm}>
        <ProfileCompletion userId={me.id} publicHref={me.handle ? `/u/${me.handle}` : undefined} onAddSkill={addSkill} onAddProject={addProject} />
      </Overview>

      {skillsQ.error && !skills && <LoadFailed className="mt-6" error={skillsQ.error} retry={() => skillsQ.mutate()} />}

      <section className="mt-8" aria-labelledby="nang-luc">
        <SectionTitle id="nang-luc">Năng lực và bằng chứng</SectionTitle>
        {graphQ.error && !graph ? <LoadFailed error={graphQ.error} retry={() => graphQ.mutate()} /> : !graph ? <Skeleton className="h-[420px]" /> : graph.skills.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line-strong bg-surface px-5 py-8 text-center">
            <p className="font-medium text-ink">Chưa có kỹ năng nào</p>
            <p className="mx-auto mt-1.5 text-sm text-ink-3">Thêm trực tiếp hoặc tìm kỹ năng từ dự án và CV.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button onClick={addSkill}><Plus className="size-4" /> Thêm kỹ năng</Button>
              <Button variant="secondary" onClick={addProject}>Thêm dự án</Button>
              <Button variant="ghost" onClick={openCv}>Nhập CV</Button>
            </div>
          </div>
        ) : (
          <SkillGraphView graph={graph} projects={projectsQ.data?.projects} evidence={evidence} />
        )}
      </section>

      <div className="mt-10 grid gap-8 lg:grid-cols-2 [&>*]:min-w-0">
        {skills ? <SelfSkills skills={skills.skills} onChanged={() => refresh("evidence")} /> : <section />}
        <Projects projects={projectsQ.data?.projects} error={projectsQ.error} retry={() => projectsQ.mutate()} editing={editing} setEditing={setEditing} onChanged={() => refresh("project")} />
      </div>

      {suggestions.length > 0 && (
        <Confirm items={suggestions} projects={projectsQ.data?.projects} deciding={deciding} decide={setEvidence} />
      )}

      <div className="mt-8 grid items-start gap-3 lg:grid-cols-2 lg:gap-8 [&>*]:min-w-0">
        <Disclosure id="github" className={githubOpen || cvOpen ? "lg:col-span-2" : undefined} title="GitHub" summary={githubSummary} open={githubOpen} onOpenChange={setGithubOpen}>
          <GitHubPanel onChanged={() => refresh("everything")} />
        </Disclosure>
        <Disclosure id="cv" className={githubOpen || cvOpen ? "lg:col-span-2" : undefined} title="CV hoặc portfolio" summary="Nhập từ PDF hoặc văn bản" open={cvOpen} onOpenChange={setCvOpen}>
          <CvImport onChanged={() => refresh("evidence")} />
        </Disclosure>
      </div>
    </div>
  );
}

/** Whose profile this is, at a glance: name, studies and how much it holds, with the way to the public profile. */
function Overview({ me, profile, skills, projects, pending, onPending, children }: { me: Me; profile?: Profile; skills?: number; projects?: number; pending: number; onPending: () => void; children: React.ReactNode }) {
  const name = profile?.display_name ?? me.display_name ?? me.handle ?? "Hồ sơ của bạn";
  const studies = [profile?.major, profile?.institution?.short_name ?? profile?.institution?.name ?? profile?.institution_other, profile?.study_year && `năm ${profile.study_year}`].filter(Boolean).join(" · ");
  const fields = (profile?.disciplines ?? []).map((d) => DISCIPLINE_LABEL[d] ?? d).join(", ");
  const counts = [skills !== undefined && `${skills} kỹ năng`, projects !== undefined && `${projects} dự án`].filter(Boolean).join(" · ");
  return (
    <div className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3.5 gap-y-1.5 rounded-lg border border-line bg-surface p-4 [overflow-wrap:anywhere] sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:gap-x-4">
      <Avatar name={name} size={44} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <p className="min-w-0 text-[17px] font-semibold tracking-tight">
            {me.handle ? <Link href={`/u/${me.handle}`} aria-label={`Hồ sơ công khai của ${name}`} className="hover:underline">{name}</Link> : name}
          </p>
          <Link href="/settings" aria-label="Chỉnh sửa hồ sơ" title="Chỉnh sửa hồ sơ" className="-my-1 grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink">
            <Pencil className="size-3.5" />
          </Link>
        </div>
        {studies && <p className="text-sm text-ink-2">{studies}</p>}
        <p className="mt-0.5 text-[13px] text-ink-3">
          {fields && <span className="block sm:inline">{fields}</span>}
          {fields && counts && <span className="hidden sm:inline"> · </span>}
          {counts}
        </p>
        {pending > 0 && (
          <a href="#xac-nhan" onClick={(e) => { e.preventDefault(); onPending(); }} className="inline-flex min-h-8 items-center gap-1.5 text-[13px] font-medium text-accent-ink hover:underline">
            <span aria-hidden className="size-2 rounded-full bg-[var(--accent)]" />{pending} gợi ý chờ xác nhận
          </a>
        )}
      </div>
      {children}
    </div>
  );
}

type Suggestion = { s: SkillSummary; e: Evidence };
const FIRST = 3;

/**
 * Skills found in the person's projects, CV or GitHub, waiting for a decision. Three at first; the rest open on the
 * page. Each can be opened to read the whole source passage before deciding. The three decisions are unchanged.
 */
function Confirm({ items, projects, deciding, decide }: { items: Suggestion[]; projects?: Project[]; deciding: Set<string>; decide: (id: string, status: string) => void }) {
  const [all, setAll] = useState(false);
  const [read, setRead] = useState<Set<string>>(new Set());
  const titles = Object.fromEntries((projects ?? []).map((p) => [p.id, p.title]));
  const shown = all ? items : items.slice(0, FIRST);
  const toggle = (id: string) => setRead((r) => {
    const n = new Set(r);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  return (
    <section id="xac-nhan" aria-labelledby="xac-nhan-title" className="mt-10 scroll-mt-20">
      <h2 id="xac-nhan-title" tabIndex={-1} className="mb-1 text-[17px] font-semibold tracking-tight text-ink focus:outline-none">Cần bạn xác nhận ({items.length})</h2>
      <p className="mb-3 text-[13px] text-ink-3">Gợi ý bạn đánh dấu sai sẽ không được dùng.</p>
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {shown.map(({ s, e }) => {
          const open = read.has(e.id);
          const source = SOURCE_LABEL[e.source_type] ?? e.source_type;
          const project = e.project_id ? titles[e.project_id] : undefined;
          return (
            <li key={e.id} className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-start sm:gap-4">
              <div className="min-w-0 flex-1 text-sm">
                <p>
                  <span className="font-medium text-ink">{s.skill.name_vi ?? s.skill.name}</span>
                  <span className="text-ink-3"> · {source}{project ? `: ${project}` : ""}</span>
                </p>
                {e.excerpt && (
                  <>
                    {open ? (
                      <p id={`nguon-${e.id}`} className="mt-1.5 break-words rounded-sm bg-surface-2 px-2.5 py-1.5 font-mono text-[12px] leading-relaxed text-ink-2">{e.excerpt}</p>
                    ) : (
                      <p className="mt-0.5 truncate font-mono text-[12px] text-ink-3">{e.excerpt}</p>
                    )}
                    <button type="button" onClick={() => toggle(e.id)} aria-expanded={open} aria-controls={open ? `nguon-${e.id}` : undefined} className="mt-1 inline-flex min-h-8 items-center gap-1 text-[13px] text-brand-ink hover:underline">
                      <ChevronRight aria-hidden className={clsx("size-3.5 transition-transform", open && "rotate-90")} />
                      {open ? "Thu gọn đoạn nguồn" : "Xem đoạn nguồn"}
                    </button>
                  </>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" disabled={deciding.has(e.id)} onClick={() => decide(e.id, "confirmed")}><Check className="size-3.5" /> Đúng</Button>
                <Button size="sm" variant="ghost" disabled={deciding.has(e.id)} onClick={() => decide(e.id, "rejected")}><X className="size-3.5" /> Sai</Button>
                <Button size="sm" variant="ghost" disabled={deciding.has(e.id)} onClick={() => decide(e.id, "hidden")}>
                  <EyeOff className="size-3.5" /> Ẩn khỏi hồ sơ công khai
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {items.length > FIRST && (
        <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="mt-2 inline-flex min-h-9 items-center gap-1 text-sm font-medium text-brand-ink hover:underline">
          <ChevronDown aria-hidden className={clsx("size-4 transition-transform", all && "rotate-180")} />
          {all ? "Thu gọn" : `Xem tất cả ${items.length} gợi ý`}
        </button>
      )}
    </section>
  );
}

function SelfSkills({ skills, onChanged }: { skills: SkillSummary[]; onChanged: () => unknown }) {
  const toast = useToast();
  const mine = skills.filter((s) => s.sources.includes("self_reported") || (s.self_level && s.self_level !== "unspecified"));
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
      <SectionTitle id="self"><span className="inline-flex min-h-8 items-center">Kỹ năng tự khai báo</span></SectionTitle>
      <div id="them-ky-nang" className="scroll-mt-24">
        <SkillPicker placeholder="Tìm kỹ năng để thêm…" exclude={mine.map((m) => m.skill.id)} onPick={(s) => apiSend("POST", "/api/me/skills", { skill_id: s.id }).then(onChanged).catch((e) => toast("bad", (e as Error).message))} />
      </div>
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface empty:hidden">
        {mine.map((s) => (
          <li key={s.skill.id} className="flex items-center gap-1 px-2.5 py-2 sm:gap-2 sm:px-3.5">
            <span className="min-w-0 flex-1 break-words text-sm">{s.skill.name_vi ?? s.skill.name}{s.hidden && <span className="ml-1.5 text-[12px] text-ink-3">(đang ẩn)</span>}</span>
            <label htmlFor={`l${s.skill.id}`} className="sr-only">Mức độ tự đánh giá</label>
            <Select id={`l${s.skill.id}`} className="h-9 w-auto text-[13px]" value={s.self_level ?? "unspecified"} onChange={(e) => patch(s.skill.id, { self_level: e.target.value })}>
              <option value="unspecified">Mức độ…</option>
              {Object.entries(SELF_LEVEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
            <button onClick={() => patch(s.skill.id, { hidden: !s.hidden })} className="grid size-9 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label={s.hidden ? "Hiện kỹ năng" : "Ẩn kỹ năng"}><EyeOff className="size-4" /></button>
            <button onClick={() => patch(s.skill.id, { rejected: true })} className="grid size-9 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-bad" aria-label="Xóa kỹ năng"><Trash2 className="size-4" /></button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const EMPTY: Omit<Project, "id" | "source"> = { title: "", description: "", url: "", user_role: "", team_size: null, is_hidden: false, started_on: null, ended_on: null };

function Projects({ projects, error, retry, editing, setEditing, onChanged }: { projects?: Project[]; error?: unknown; retry: () => unknown; editing: Partial<Project> | null; setEditing: (p: Partial<Project> | null) => void; onChanged: () => unknown }) {
  const toast = useToast();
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
      toast("good", "suggestions" in r && r.suggestions ? `Đã lưu. Tìm thấy ${r.suggestions} kỹ năng trong mô tả, xem ở mục “Cần bạn xác nhận”.` : "Đã lưu dự án.");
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
        {projects?.length === 0 && <li className="px-3.5 py-3 text-sm text-ink-3">Thêm dự án để tìm kỹ năng từ công việc bạn đã làm.</li>}
        {projects?.map((p) => (
          <li key={p.id} className="flex items-start gap-2 px-3.5 py-2.5">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium break-words">{p.title}{p.source === "github" && <span className="ml-1.5 text-[12px] font-normal text-ink-3">GitHub</span>}</p>
              {(p.user_role || p.description) && <p className="mt-0.5 line-clamp-2 break-words text-[13px] text-ink-3">{p.user_role || p.description}</p>}
            </div>
            {p.source === "manual" && (
              <>
                <button onClick={() => setEditing(p)} className="grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label={`Sửa ${p.title}`}><Pencil className="size-4" /></button>
                <button onClick={() => confirm(`Xóa dự án “${p.title}” và bằng chứng liên quan?`) && apiSend("DELETE", `/api/me/projects/${p.id}`).then(onChanged, (e) => toast("bad", (e as Error).message))} className="grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-bad" aria-label={`Xóa ${p.title}`}><Trash2 className="size-4" /></button>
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
  const { mutate } = useSWRConfig();
  const [chosen, setChosen] = useState<Record<string, boolean>>(() => Object.fromEntries(items.map((i) => [i.field, !i.conflict])));
  const [saving, setSaving] = useState(false);
  async function apply() {
    const body = Object.fromEntries(items.filter((i) => chosen[i.field]).map((i) => [i.field, i.suggested]));
    setSaving(true);
    try {
      await apiSend("PATCH", "/api/me/profile", body);
      toast("good", "Đã cập nhật hồ sơ.");
      await Promise.all([mutate(PROFILE), mutate(SUGGESTIONS)]);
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
      toast("good", r.suggestions ? `Tìm thấy ${r.suggestions} kỹ năng gợi ý, xem ở mục “Cần bạn xác nhận”.` : "Chưa nhận ra kỹ năng nào.");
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
      toast("good", r.suggestions ? `Tìm thấy ${r.suggestions} kỹ năng gợi ý từ CV, xem ở mục “Cần bạn xác nhận”.` : "Chưa nhận ra kỹ năng nào trong CV.");
      onChanged();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1 text-[13px] text-ink-2">
        <p>PDF tối đa 2 MB. Tệp không được lưu. Các câu chứa kỹ năng được giữ lại để bạn xác nhận.</p>
        <SkillInfo label="Quyền riêng tư khi nhập CV">
          <p>CoNexus cũng có thể đề xuất trường, ngành và năm học. Bạn chọn thông tin muốn áp dụng vào hồ sơ.</p>
          <Link className="link mt-2 inline-block" href="/privacy">Chính sách bảo mật</Link>
        </SkillInfo>
      </div>
      <input ref={file} type="file" disabled={busy} accept="application/pdf" className="peer sr-only" id="cv-file" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <label htmlFor="cv-file" className="peer-focus-visible:outline-2 peer-focus-visible:outline-brand inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-surface-2">
        <FileUp className="size-4" /> Chọn tệp PDF
      </label>
      <Textarea rows={4} placeholder="Hoặc dán nội dung CV / portfolio" aria-label="Nội dung CV" value={text} onChange={(e) => setText(e.target.value)} maxLength={30000} />
      <Button size="sm" variant="secondary" loading={busy} disabled={text.trim().length < 20} onClick={submitText}>Tìm kỹ năng</Button>
      {fields.length > 0 && <ProfileSuggestions key={fields.map((f) => f.field).join()} items={fields} onDone={() => setFields([])} />}
    </div>
  );
}

export default function Page() {
  return <RequireLogin tall>{(me) => <SkillsPage me={me} />}</RequireLogin>;
}
