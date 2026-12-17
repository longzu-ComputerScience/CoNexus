"use client";

import { ArrowRight, ChevronRight, EyeOff, FileUp, Pencil, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";

import { useAssistantSubject } from "@/components/assistant/session";
import { LoadFailed, useVisibleRead } from "@/components/load-failed";
import { Confirm, Dialog } from "@/components/overlay";
import { ProfileCompletion } from "@/components/profile-completion";
import { SkillPicker } from "@/components/profile-fields";
import { RequireLogin } from "@/components/require-login";
import { SELF_LEVEL, SkillGraphView } from "@/components/skill-graph";
import { CvImport } from "@/components/skills/cv-import";
import { GitHubGlyph } from "@/components/skills/github-glyph";
import { GitHubPanel } from "@/components/skills/github-panel";
import { EMPTY, type Project, Projects } from "@/components/skills/projects";
import { Review } from "@/components/skills/review";
import { useToast } from "@/components/toast";
import { Avatar, Button, ButtonLink, Select, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { DISCIPLINE_LABEL } from "@/lib/format";
import type { Evidence, Me, Profile, SkillGraph, SkillSummary } from "@/lib/types";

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
} as const;

/** Scrolls a part of the page into view (instantly with reduced motion) and focuses something in it. */
function bringIntoView(el: Element | null, focus?: HTMLElement | null) {
  if (!el) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  focus?.focus({ preventScroll: true });
}

type GitHubStatus = { connected: boolean; login?: string; verified?: boolean };
type Open = "review" | "github" | "cv" | null;

/**
 * The person, what they can do, and where that shows. One map leads; projects and self-ratings sit under it; bringing
 * things in (GitHub, a CV) and settling what was found happen in dialogs, so the page never grows or jumps.
 */
function SkillsPage({ me }: { me: Me }) {
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const skillsQ = useSWR<{ skills: SkillSummary[]; pending_suggestions: number }>(SKILLS);
  const graphQ = useSWR<SkillGraph>(GRAPH);
  const projectsQ = useSWR<{ projects: Project[] }>(PROJECTS);
  const suggestionsQ = useSWR(SUGGESTIONS);
  const profileQ = useSWR<Profile>(PROFILE);
  const githubQ = useSWR<GitHubStatus>("/api/me/github");
  const { data: skills, failed: skillsFailed } = useVisibleRead(skillsQ);
  const { data: graph, failed: graphFailed } = useVisibleRead(graphQ);
  const { data: projectData, refused: projectsRefused } = useVisibleRead(projectsQ);
  const { data: profile, failed: profileFailed } = useVisibleRead(profileQ);
  const projects = projectData?.projects;
  const refresh = (what: keyof typeof AFFECTS) => Promise.all(AFFECTS[what].map((k) => mutate(k)));
  const decisions = useRef(new Set<string>());
  const [deciding, setDeciding] = useState<Set<string>>(new Set());
  const skillWrites = useRef(new Set<number>());
  const [writing, setWriting] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<Partial<Project> | null>(null);
  if (projectsRefused && editing) setEditing(null);
  // GitHub opens by itself when the page is the end of the GitHub sign-in round trip, which reports its outcome there.
  const [open, setOpen] = useState<Open>(() => (typeof window !== "undefined" && new URL(window.location.href).searchParams.has("github") ? "github" : null));
  const cvImport = useRef({ busy: false, session: 0 });
  const [cvBusy, setCvBusy] = useState(false);
  useAssistantSubject({ kind: "profile", label: "hồ sơ năng lực của bạn" });

  async function runCvImport(importCv: (isCurrent: () => boolean) => Promise<void>) {
    const state = cvImport.current;
    if (state.busy) return;
    const session = state.session;
    state.busy = true;
    setCvBusy(true);
    try {
      await importCv(() => state.session === session);
    } finally {
      state.busy = false;
      setCvBusy(false);
    }
  }

  const evidence = useMemo(() => {
    const m: Record<number, Evidence[]> = {};
    for (const s of skills?.skills ?? []) m[s.skill.id] = s.evidence ?? [];
    return m;
  }, [skills]);
  const suggestions = useMemo(
    () => (skills?.skills ?? []).flatMap((s) => (s.evidence ?? []).filter((e) => e.status === "suggested").map((e) => ({ s, e }))),
    [skills],
  );

  async function decide(ids: string[], status: "confirmed" | "rejected" | "hidden") {
    const pending = decisions.current;
    const now = [...new Set(ids)].filter((id) => !pending.has(id));
    if (!now.length) return;
    now.forEach((id) => pending.add(id));
    setDeciding(new Set(pending));
    try {
      const done = await Promise.allSettled(now.map((id) => apiSend("PATCH", `/api/me/evidence/${id}`, { status })));
      const failed = done.find((r) => r.status === "rejected");
      await refresh("evidence");
      if (failed) toast("bad", (failed.reason as Error).message);
    } finally {
      now.forEach((id) => pending.delete(id));
      setDeciding(new Set(pending));
    }
  }
  async function writeSkill(id: number, body?: object) {
    const pending = skillWrites.current;
    if (pending.has(id)) return false;
    pending.add(id);
    setWriting(new Set(pending));
    try {
      if (body) await apiSend("PATCH", `/api/me/skills/${id}`, body);
      else await apiSend("POST", SKILLS, { skill_id: id });
      await refresh("evidence");
      return true;
    } catch (e) {
      toast("bad", (e as Error).message);
      return false;
    } finally {
      pending.delete(id);
      setWriting(new Set(pending));
    }
  }

  const addSkill = () => {
    const box = document.getElementById("them-ky-nang");
    bringIntoView(box, box?.querySelector("input"));
  };
  const addProject = () => { if (!projectsRefused) setEditing({ ...EMPTY }); };

  // The overview and the parts around the map depend on these reads. Waiting for them before drawing the page keeps
  // them from appearing later and pushing everything down. All are small.
  const waiting = (!skills && !skillsQ.error) || (!suggestionsQ.data && !suggestionsQ.error) || (!profileQ.data && !profileQ.error);
  if (waiting) {
    return (
      <div role="status" aria-busy="true" aria-label="Đang tải hồ sơ năng lực" className="mx-auto min-h-[calc(100dvh-3.5rem)] max-w-6xl px-4 pb-16 pt-8 sm:px-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="mt-5 h-28 rounded-xl" />
        <Skeleton className="mt-10 h-[520px] rounded-xl" />
      </div>
    );
  }

  const gh = githubQ.data;
  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="text-[28px] font-semibold tracking-tight">Hồ sơ năng lực</h1>
      <Overview me={me} profile={profile} skills={skills?.skills.length} projects={projects?.length}
        actions={<ProfileCompletion userId={me.id} onAddSkill={addSkill} onAddProject={addProject} />}>
        {suggestions.length > 0 && (
          <button type="button" onClick={() => setOpen("review")} className="group flex w-full items-center gap-3 rounded-b-xl border-t border-line bg-accent-soft px-5 py-3 text-left text-sm text-accent-ink">
            <span className="tabular grid h-6 min-w-6 place-items-center rounded-full bg-[var(--accent)] px-1.5 text-[13px] font-semibold text-surface">{suggestions.length}</span>
            <span className="min-w-0 flex-1 font-medium">kỹ năng tìm thấy trong dự án, CV hoặc GitHub đang chờ bạn xác nhận</span>
            <span className="inline-flex shrink-0 items-center gap-1 font-medium">Xem <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" /></span>
          </button>
        )}
      </Overview>
      {profileFailed && <LoadFailed className="mt-3" error={profileQ.error} retry={() => profileQ.mutate()} />}

      {skillsFailed && <LoadFailed className="mt-6" error={skillsQ.error} retry={() => skillsQ.mutate()} />}

      <section className="mt-10" aria-label="Bản đồ kỹ năng">
        {graphFailed ? <LoadFailed error={graphQ.error} retry={() => graphQ.mutate()} /> : !graph ? (
          <div role="status" aria-busy="true" aria-label="Đang tải bản đồ kỹ năng"><Skeleton className="h-[520px] rounded-xl" /></div>
        ) : graph.skills.length === 0 ? (
          <Start onSkill={addSkill} onProject={addProject} onCv={() => setOpen("cv")} onGitHub={() => setOpen("github")} />
        ) : (
          <SkillGraphView
            graph={graph} projects={projects} evidence={skills ? evidence : undefined} deciding={deciding}
            evidenceError={skillsFailed ? skillsQ.error : undefined} retryEvidence={() => skillsQ.mutate()}
            onDecide={(id, status) => decide([id], status)} onLevel={(id, level) => writeSkill(id, { self_level: level })} writing={writing}
            actions={<Button variant="secondary" onClick={addSkill}><Plus className="size-4" /> Thêm kỹ năng</Button>}
          />
        )}
      </section>

      <div className="mt-12 grid items-start gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] [&>*]:min-w-0">
        <Projects projects={projects} error={projectsQ.error} refused={projectsRefused} retry={() => projectsQ.mutate()} editing={editing} setEditing={setEditing} onChanged={() => refresh("project")} onFound={() => setOpen("review")} />
        <div className="space-y-10">
          {skills && <SelfSkills skills={skills.skills} write={writeSkill} writing={writing} />}
          <section aria-labelledby="nguon">
            <h2 id="nguon" className="mb-3 text-[20px] font-semibold tracking-tight text-ink">Nhập từ nơi khác</h2>
            <div className="divide-y divide-line rounded-xl border border-line bg-surface">
              <Source icon={<GitHubGlyph className="size-[18px]" />} title="GitHub" onClick={() => setOpen("github")}
                note={!gh?.connected ? "Tìm kỹ năng trong mã nguồn công khai" : gh.verified ? `Đã kết nối ${gh.login}` : `Chờ xác minh ${gh.login}`} />
              <Source icon={<FileUp className="size-[18px]" />} title="CV hoặc portfolio" onClick={() => setOpen("cv")} note="Đọc từ PDF hoặc nội dung dán vào" />
            </div>
          </section>
        </div>
      </div>

      <Review open={open === "review"} onOpenChange={(o) => setOpen(o ? "review" : null)} items={suggestions} projects={projects ?? []} deciding={deciding} decide={decide}
        error={skillsFailed ? skillsQ.error : undefined} retry={() => skillsQ.mutate()} />
      <Dialog open={open === "github"} onOpenChange={(o) => setOpen(o ? "github" : null)} title="GitHub" wide scrollBody>
        <div className="pb-4"><GitHubPanel onChanged={() => refresh("project")} /></div>
      </Dialog>
      <Dialog open={open === "cv"} onOpenChange={(o) => {
        if (!o) cvImport.current.session++;
        setOpen(o ? "cv" : null);
      }} title="Nhập CV hoặc portfolio" scrollBody>
        <div className="pb-4"><CvImport busy={cvBusy} runImport={runCvImport} onChanged={() => refresh("evidence")} onFound={() => setOpen("review")} /></div>
      </Dialog>
    </div>
  );
}

/** Whose profile this is, at a glance, with the ways to complete, edit and see it as others do. */
function Overview({ me, profile, skills, projects, actions, children }: { me: Me; profile?: Profile; skills?: number; projects?: number; actions: ReactNode; children?: ReactNode }) {
  const name = profile?.display_name ?? me.display_name ?? me.handle ?? "Hồ sơ của bạn";
  const studies = [profile?.major, profile?.institution?.short_name ?? profile?.institution?.name ?? profile?.institution_other, profile?.study_year && `năm ${profile.study_year}`].filter(Boolean).join(" · ");
  const fields = (profile?.disciplines ?? []).map((d) => DISCIPLINE_LABEL[d] ?? d).join(", ");
  return (
    <div className="mt-5 rounded-xl border border-line bg-surface [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-4 p-5">
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-4">
          <Avatar name={name} size={60} />
          <div className="min-w-0">
            <p className="text-[20px] font-semibold leading-tight tracking-tight text-ink">{name}</p>
            {studies && <p className="mt-1 text-sm text-ink-2">{studies}</p>}
            <p className="mt-0.5 text-sm text-ink-3">
              {[skills !== undefined && `${skills} kỹ năng`, projects !== undefined && `${projects} dự án`, fields].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <ButtonLink variant="secondary" href="/settings" aria-label="Chỉnh sửa hồ sơ"><Pencil aria-hidden className="size-4" /> Chỉnh sửa</ButtonLink>
          {me.handle && <ButtonLink variant="secondary" href={`/u/${me.handle}`}>Xem hồ sơ</ButtonLink>}
        </div>
      </div>
      {children}
    </div>
  );
}

/** A profile with nothing yet: the ways in, the one that tells the most first. */
function Start({ onSkill, onProject, onCv, onGitHub }: { onSkill: () => void; onProject: () => void; onCv: () => void; onGitHub: () => void }) {
  return (
    <div className="rounded-xl border border-line bg-surface">
      <div className="px-5 py-12 text-center">
        <h2 id="nang-luc" tabIndex={-1} className="text-[20px] font-semibold tracking-tight text-ink">Vẽ bản đồ kỹ năng của bạn</h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-2">Thêm một dự án hoặc CV, CoNexus sẽ tìm kỹ năng trong đó để đồng đội nhanh chóng hiểu bạn làm được gì.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button onClick={onProject}><Plus className="size-4" /> Thêm dự án</Button>
          <Button variant="secondary" onClick={onCv}>Nhập CV</Button>
          <Button variant="secondary" onClick={onGitHub}>Kết nối GitHub</Button>
          <Button variant="ghost" onClick={onSkill}>Thêm kỹ năng</Button>
        </div>
      </div>
    </div>
  );
}

function Source({ icon, title, note, onClick }: { icon: ReactNode; title: string; note: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group flex w-full items-center gap-3 p-3.5 text-left first:rounded-t-xl last:rounded-b-xl hover:bg-surface-2">
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-2 text-ink group-hover:bg-surface-3">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-ink">{title}</span>
        <span className="block text-[13px] text-ink-3">{note}</span>
      </span>
      <ChevronRight aria-hidden className="size-4 text-ink-3 transition-transform group-hover:translate-x-0.5" />
    </button>
  );
}

function SelfSkills({ skills, write, writing }: { skills: SkillSummary[]; write: (id: number, body?: object) => Promise<boolean>; writing: Set<number> }) {
  const [removing, setRemoving] = useState<{ id: number; name: string } | null>(null);
  const picker = useRef<HTMLDivElement>(null);
  const mine = skills.filter((s) => s.sources.includes("self_reported") || (s.self_level && s.self_level !== "unspecified"));
  return (
    <section aria-labelledby="self">
      <h2 id="self" className="mb-3 flex min-h-8 items-center text-[20px] font-semibold tracking-tight text-ink">Bạn tự đánh giá</h2>
      <div ref={picker} id="them-ky-nang" className="scroll-mt-24">
        <SkillPicker placeholder="Tìm kỹ năng để thêm…" exclude={[...mine.map((m) => m.skill.id), ...writing]} onPick={(s) => write(s.id)} />
      </div>
      <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-surface empty:hidden">
        {mine.map((s) => {
          const { id } = s.skill;
          const name = s.skill.name_vi ?? s.skill.name;
          const busy = writing.has(id);
          return (
            <li key={id} aria-busy={busy || undefined} className="flex items-center gap-1 py-1.5 pl-3.5 pr-2">
              <span className="min-w-0 flex-1 break-words text-sm text-ink">{name}{s.hidden && <span className="ml-1.5 text-[13px] text-ink-3">(đang ẩn)</span>}</span>
              <label htmlFor={`l${s.skill.id}`} className="sr-only">Mức tự đánh giá cho {name}</label>
              <Select id={`l${id}`} aria-disabled={busy || undefined} className="h-9 w-auto text-[13px]" value={s.self_level ?? "unspecified"} onChange={(e) => write(id, { self_level: e.target.value })}>
                <option value="unspecified">Chưa đánh giá</option>
                {Object.entries(SELF_LEVEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
              <button type="button" aria-disabled={busy || undefined} onClick={() => write(id, { hidden: !s.hidden })} className="grid size-9 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label={s.hidden ? `Hiện ${name} trên hồ sơ công khai` : `Ẩn ${name} khỏi hồ sơ công khai`}><EyeOff className="size-4" /></button>
              <button type="button" aria-disabled={busy || undefined} onClick={() => !busy && setRemoving({ id, name })} className="grid size-9 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-bad" aria-label={`Xóa ${name}`}><Trash2 className="size-4" /></button>
            </li>
          );
        })}
      </ul>
      <Confirm open={Boolean(removing)} onOpenChange={(o) => !o && setRemoving(null)}
        title="Xóa kỹ năng" description={<span className="[overflow-wrap:anywhere]">Bạn muốn xóa “{removing?.name}” khỏi hồ sơ năng lực?</span>}
        confirmLabel="Xóa kỹ năng" danger fallbackFocus={() => picker.current?.querySelector("input") ?? null}
        onConfirm={async () => {
          if (removing && !await write(removing.id, { rejected: true })) throw new Error("Skill removal did not complete");
        }} />
    </section>
  );
}

export default function Page() {
  return <RequireLogin tall>{(me) => <SkillsPage me={me} />}</RequireLogin>;
}
