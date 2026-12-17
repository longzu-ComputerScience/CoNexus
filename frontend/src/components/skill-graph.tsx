"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import clsx from "clsx";

import { ArrowUpRight, Check, ChevronDown, FileCode2, FileText, FolderGit2, List, Network, X } from "lucide-react";
import { Component, type CSSProperties, lazy, type ReactNode, Suspense, useLayoutEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";

import { domainLook } from "@/lib/domain";
import { SOURCE_LABEL, STRENGTH_TO_SUPPORT, SUPPORT_LABEL, SUPPORT_RANK } from "@/lib/format";
import { useMedia } from "@/lib/use-media";
import type { Evidence, GraphNode, SkillGraph as Graph, SkillSummary } from "@/lib/types";
import { LoadFailed } from "./load-failed";
import { SkillInfo } from "./skills/info";
import { buttonClass } from "./button-class";
import { hubId, initialCanvasHeight } from "./skill-graph-layout";
import { Button, Note, Select } from "./ui";

// The canvas (React Flow, about 90 KB compressed) loads only when the graph is shown: phones open on the list and
// load it when the person opens the graph, and a profile with nothing to draw never needs it. Until it arrives, a
// placeholder of the exact size the canvas will take (computed from the same layout), so nothing below it moves.
class CanvasLoadError extends Error {}

const GraphCanvas = lazy(async () => {
  try {
    return { default: (await import("./skill-graph-canvas")).GraphCanvas };
  } catch (cause) {
    throw new CanvasLoadError("Could not load the skill graph canvas", { cause });
  }
});

class CanvasBoundary extends Component<{ children: ReactNode }, { failed: boolean; reload: boolean }> {
  state = { failed: false, reload: false };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, reload: error instanceof CanvasLoadError };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { reload } = this.state;
    return (
      <Note tone="bad" title="Không mở được đồ thị" action={
        <Button size="sm" variant="secondary" onClick={() => {
          if (reload) window.location.reload();
          else this.setState({ failed: false });
        }}>{reload ? "Tải lại trang" : "Thử lại"}</Button>
      }>
        Bạn vẫn có thể xem kỹ năng trong danh sách.
        {reload && " Nội dung chưa gửi sẽ bị mất khi tải lại trang."}
      </Note>
    );
  }
}

/** Phones: the list is the page; the graph is a full-screen view opened on purpose, so its panning never takes over
 * the page's scrolling. */
const PHONE = "(max-width: 767px)";

/** Brings what a tap just opened into view, without jumping when it is already visible. */
export function reveal(el: Element | null) {
  if (!el) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
}

function CanvasPlaceholder({ graph }: { graph: Graph }) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(480);
  useLayoutEffect(() => setHeight(initialCanvasHeight(graph, box.current!.clientWidth) + 2), [graph]);
  return <div ref={box} className="skeleton rounded-xl" style={{ height }} role="status" aria-busy="true" aria-label="Đang tải đồ thị" />;
}

/**
 * What stands behind a skill: hollow when only the person says so, filled when a source shows it, ringed when a
 * repository shows it in use. A larger dot has more sources. It says nothing about how good someone is.
 */
export function SkillDot({ support, count = 1 }: { support?: string; count?: number }) {
  const rank = SUPPORT_RANK[support ?? ""] ?? 1;
  return <span aria-hidden className="skill-dot" data-seen={rank > 1 || undefined} data-used={rank >= 4 || undefined} style={{ width: count > 2 ? 12 : count === 2 ? 10 : 8, height: count > 2 ? 12 : count === 2 ? 10 : 8 }} />;
}

export function HowToRead() {
  const key = [
    { support: "self_reported", text: "Chỉ mới tự khai, chưa có nguồn" },
    { support: "mentioned", text: "Thấy trong dự án, CV hoặc portfolio" },
    { support: "used", text: "Thấy trong mã nguồn hoặc commit của chính người này" },
  ];
  return (
    <SkillInfo label="Cách đọc đồ thị" text="Cách đọc">
      <ul className="mt-2 space-y-2" style={{ "--dom": "var(--brand)" } as CSSProperties}>
        {key.map((k) => <li key={k.support} className="flex items-center gap-2.5"><span className="grid size-5 shrink-0 place-items-center"><SkillDot support={k.support} count={2} /></span>{k.text}</li>)}
      </ul>
      <p className="mt-3">Chấm lớn hơn là có nhiều nguồn hơn. Đường nối càng đậm thì dự án càng dùng nhiều kỹ năng của lĩnh vực đó.</p>
      <p className="mt-2">Đồ thị cho biết kỹ năng xuất hiện ở đâu, không chấm điểm trình độ.</p>
    </SkillInfo>
  );
}

type ProjectSummary = { id: string; description: string | null };
/** What the details can show and do. The person's own page passes the actions; a public profile passes none. */
export type DetailProps = {
  evidence?: Record<number, Evidence[]>;
  evidenceError?: unknown;
  retryEvidence?: () => unknown;
  handle?: string;
  onDecide?: (id: string, status: "confirmed" | "rejected") => void;
  deciding?: Set<string>;
  writing?: Set<number>;
  onLevel?: (skillId: number, level: string) => void;
};

export function SkillGraphView({ graph: raw, projects, actions, ...detail }: { graph: Graph; projects?: ProjectSummary[]; actions?: ReactNode } & DetailProps) {
  // Descriptions already came with this profile. Preserve the public/private boundary of both reads.
  const graph = useMemo(() => {
    if (!projects) return raw;
    const descriptions = new Map(projects.map((p) => [`p:${p.id}`, p.description]));
    return { ...raw, nodes: raw.nodes.map((n) => n.type === "project" ? { ...n, description: descriptions.get(n.id) } : n) };
  }, [raw, projects]);
  const phone = useMedia(PHONE);
  const [choice, setChoice] = useState<"graph" | "list">("graph");
  const view = phone ? "list" : choice;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="nang-luc" tabIndex={-1} className="text-[20px] font-semibold tracking-tight text-ink">Bản đồ kỹ năng</h2>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {phone ? (
            <GraphSheet graph={graph} {...detail} />
          ) : (
            <div className="flex shrink-0 rounded-md border border-line bg-surface p-0.5 whitespace-nowrap" role="group" aria-label="Kiểu hiển thị">
              {([["graph", "Đồ thị", Network], ["list", "Danh sách", List]] as const).map(([value, label, Icon]) => (
                <button key={value} type="button" aria-pressed={view === value} onClick={() => setChoice(value)} className={clsx("flex h-8 items-center gap-1.5 rounded px-2.5 text-[13px] transition-colors", view === value ? "bg-surface-2 font-medium text-ink" : "text-ink-3 hover:text-ink")}>
                  <Icon aria-hidden className="size-4" /> {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {view === "graph" ? (
        <CanvasBoundary>
          <Suspense fallback={<CanvasPlaceholder graph={graph} />}>
            <GraphCanvas graph={graph} {...detail} />
          </Suspense>
        </CanvasBoundary>
      ) : (
        <SkillList graph={graph} {...detail} />
      )}
    </div>
  );
}

/** The graph on a phone: a full-screen view over the page, where dragging pans the graph and nothing else. */
function GraphSheet({ graph, ...detail }: { graph: Graph } & DetailProps) {
  const [open, setOpen] = useState(false);
  const dismissDetail = useRef<(() => boolean) | null>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger className={buttonClass("secondary", "md")}>
        <Network className="size-4" aria-hidden /> Mở đồ thị
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex flex-col bg-surface"
          onEscapeKeyDown={(event) => { if (dismissDetail.current?.()) event.preventDefault(); }}>
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2">
            <DialogPrimitive.Title className="text-[17px] font-semibold tracking-tight text-ink">Đồ thị năng lực</DialogPrimitive.Title>
            <DialogPrimitive.Close className={buttonClass("ghost", "md")}>
              <X className="size-4" aria-hidden /> Đóng
            </DialogPrimitive.Close>
          </div>
          <CanvasBoundary>
            <Suspense fallback={<div className="skeleton h-full rounded-none" role="status" aria-busy="true" aria-label="Đang tải đồ thị" />}>
              <GraphCanvas graph={graph} sheet dismissDetail={dismissDetail} {...detail} />
            </Suspense>
          </CanvasBoundary>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export const SELF_LEVEL: Record<string, string> = { beginner: "Mới bắt đầu", intermediate: "Đã làm dự án", advanced: "Thành thạo" };

// One character in, one character out, so a place found in the folded text is the same place in the original.
const fold = (s: string) => [...s.normalize("NFC")].map((c) => c.toLowerCase().normalize("NFD")[0].replace("đ", "d")).join("");

/** The sentence of a passage that names the skill, so a reader does not go through a whole description to find it. */
export function passage(text: string, names: (string | null | undefined)[], lead: (string | null | undefined)[] = []): string | null {
  // A project's passage starts with its title and role, which the reader has just seen.
  for (const l of lead) if (l && text.startsWith(l)) text = text.slice(l.length).trimStart();
  const keys = names.filter((n): n is string => Boolean(n)).map(fold);
  const parts = text.split(/(?<=[.;!?])\s+|\n+/).map((p) => p.trim()).filter(Boolean);
  const hit = parts.find((p) => keys.some((k) => fold(p).includes(k)));
  return hit ? (hit.length > 220 ? `${hit.slice(0, 217)}…` : hit) : null;
}

/** Where a project names the skill when its description does not: its title or the person's role in it. */
export function namedIn(names: (string | null | undefined)[], title?: string | null, role?: string | null): string | null {
  const has = (text?: string | null) => Boolean(text && names.some((n) => n && fold(text).includes(fold(n))));
  return has(title) ? "Nhận ra từ tên dự án" : has(role) ? `Nhận ra từ vai trò ${role}` : null;
}

/** The name inside its sentence, marked. */
export function Marked({ text: raw, names }: { text: string; names: (string | null | undefined)[] }) {
  const text = raw.normalize("NFC");
  const key = names.find((n) => n && fold(text).includes(fold(n)));
  if (!key) return text;
  const i = fold(text).indexOf(fold(key));
  return <>{text.slice(0, i)}<mark className="rounded-[3px] bg-accent-soft px-0.5 text-ink">{text.slice(i, i + key.length)}</mark>{text.slice(i + key.length)}</>;
}

function SkillEvidence({ skill, graph, evidence, evidenceError, retryEvidence, handle, onDecide, deciding, writing, onLevel, onSelect }: { skill: SkillSummary; graph: Graph; onSelect?: (id: string) => void } & DetailProps) {
  const id = skill.skill.id;
  const local = evidence?.[id];
  const { data, error, mutate } = useSWR<{ evidence: Evidence[] }>(!local && handle ? `/api/users/${handle}/skills/${id}/evidence` : null);
  const items = local ?? data?.evidence;
  const level = skill.self_level && SELF_LEVEL[skill.self_level];
  // A self-report supplies the rating, never independent corroboration of it.
  const sources = items?.filter((e) => e.source_type !== "self_reported" && e.status !== "rejected");
  const projects = new Map(graph.nodes.filter((n) => n.type === "project").map((n) => [n.id.slice(2), n]));
  return (
    <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
      {onLevel ? (
        <div aria-busy={writing?.has(id) || undefined} className="flex items-center justify-between gap-3">
          <label htmlFor={`muc-${id}`} className="shrink-0 text-ink-2">Bạn tự đánh giá</label>
          <Select id={`muc-${id}`} aria-disabled={writing?.has(id) || undefined} className="h-9 w-auto text-[13px]" value={skill.self_level ?? "unspecified"} onChange={(e) => onLevel(id, e.target.value)}>
            <option value="unspecified">Chưa đánh giá</option>
            {Object.entries(SELF_LEVEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </div>
      ) : level && <p className="flex items-center justify-between gap-3 text-ink-2">Tự đánh giá <span className="font-medium text-ink">{level}</span></p>}
      {evidenceError ? <LoadFailed error={evidenceError} retry={retryEvidence} /> : error ? (
        <button className="link" onClick={() => mutate()}>Tải lại minh chứng</button>
      ) : !items ? (
        handle ? <p className="text-ink-3">Đang tải minh chứng…</p> : <p className="text-ink-2">Chưa có minh chứng hiển thị.</p>
      ) : sources?.length ? (
        <div>
          <p className="text-[13px] font-medium text-ink-3">Thấy ở {sources.length > 1 ? `${sources.length} nơi` : "đâu"}</p>
          <ul className="mt-2 space-y-3.5">
            {sources.map((e) => {
              const project = e.project_id ? projects.get(e.project_id) : undefined;
              const source = SOURCE_LABEL[e.source_type] ?? e.source_type;
              const support = SUPPORT_LABEL[STRENGTH_TO_SUPPORT[e.strength]];
              const proven = e.strength === "used_by_user" || e.strength === "demonstrated";
              const share = e.detail?.commit_share;
              const names = [skill.skill.name_vi, skill.skill.name, e.matched];
              const line = e.excerpt ? (passage(e.excerpt, names, [project?.label, project?.role]) ?? namedIn(names, project?.label, project?.role)) : null;
              const Icon = project ? (project.source === "github" ? FolderGit2 : FileCode2) : FileText;
              return (
                <li key={e.id} aria-busy={deciding?.has(e.id) || undefined} className="flex gap-2.5">
                  <span aria-hidden className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-2"><Icon className="size-4" /></span>
                  <div className="min-w-0 flex-1">
                    {project && onSelect ? (
                      <button type="button" onClick={() => onSelect(project.id)} className="text-left font-medium text-ink hover:underline">{project.label}</button>
                    ) : <p className="font-medium text-ink">{project?.label ?? source}</p>}
                    <p className="text-[13px] text-ink-3">
                      {[project && source, proven && support !== source && support, typeof share === "number" && `${Math.round(share * 100)}% số commit`, e.status === "hidden" && "đang ẩn"].filter(Boolean).join(" · ")}
                    </p>
                    {line && <p className="mt-1 leading-relaxed text-ink-2"><Marked text={line} names={names} /></p>}
                    {e.excerpt && !line && (
                      <details className="group mt-1 text-[13px]">
                        <summary className="flex cursor-pointer list-none items-center gap-1 py-0.5 text-brand-ink [&::-webkit-details-marker]:hidden">Xem đoạn trích <ChevronDown aria-hidden className="size-3.5 transition-transform group-open:rotate-180" /></summary>
                        <p className="mt-1 whitespace-pre-wrap leading-relaxed text-ink-2">{e.excerpt}</p>
                      </details>
                    )}
                    {e.status === "suggested" && (onDecide ? (
                      <div className="mt-2 flex items-center gap-1.5">
                        <Button size="sm" variant="secondary" optimistic aria-disabled={deciding?.has(e.id) || undefined} onClick={() => onDecide(e.id, "confirmed")}><Check className="size-3.5" /> Đúng</Button>
                        <Button size="sm" variant="ghost" optimistic aria-disabled={deciding?.has(e.id) || undefined} onClick={() => onDecide(e.id, "rejected")}>Không phải</Button>
                      </div>
                    ) : <p className="text-[13px] text-ink-3">Chờ xác nhận</p>)}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : <p className="text-ink-2">{onLevel ? "Chưa có nguồn nào cho kỹ năng này. Một dự án hoặc CV có nhắc đến nó sẽ hiện ở đây." : "Chưa có minh chứng hiển thị."}</p>}
    </div>
  );
}

function Chips({ nodes, onSelect }: { nodes: GraphNode[]; onSelect: (id: string) => void }) {
  const groups = [...new Set(nodes.map((n) => n.domain ?? "other"))];
  return (
    <div className="space-y-2.5">
      {groups.map((d) => {
        const { label, color, Icon } = domainLook(d);
        return (
          <div key={d} className="flex gap-2" style={{ "--dom": color } as CSSProperties}>
            <Icon aria-label={label} className="mt-0.5 size-4 shrink-0 text-[var(--dom)]" />
            <p className="min-w-0 leading-relaxed">
              {nodes.filter((n) => (n.domain ?? "other") === d).map((n, i) => (
                <span key={n.id}>{i > 0 && <span className="text-ink-3">, </span>}<button type="button" onClick={() => onSelect(n.id)} className="text-ink hover:underline">{n.label_vi ?? n.label}</button></span>
              ))}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function Detail({ node, graph, onClose, onSelect, onlyDomain, onOnly, ...detail }: { node: GraphNode; graph: Graph; onClose: () => void; onSelect: (id: string) => void; onlyDomain: string | null; onOnly: (domain: string) => void } & DetailProps) {
  const [whole, setWhole] = useState(false);
  const skill = node.type === "skill" && graph.skills.find((s) => `s:${s.skill.id}` === node.id);
  const field = node.type === "skill" || node.type === "skill_group" ? domainLook(node.domain) : null;
  const uses = graph.edges.filter((e) => e.type === "uses");
  const skills = graph.nodes.filter((n) => n.type === "skill" && (node.type === "project" ? uses.some((e) => e.source === node.id && e.target === n.id) : node.type === "skill_group" && n.domain === node.domain));
  const inField = new Set(skills.map((s) => s.id));
  const projects = graph.nodes.filter((n) => n.type === "project" && (node.type === "student" || uses.some((e) => e.source === n.id && inField.has(e.target))));
  const FieldIcon = field?.Icon;
  const long = (node.description?.length ?? 0) > 260;
  return (
    <div className="[overflow-wrap:anywhere]">
      <div className="mb-4 flex items-start gap-3">
        {node.type === "project" ? (
          <span aria-hidden className="graph-project grid size-9 shrink-0 place-items-center rounded-[10px]">{node.source === "github" ? <FolderGit2 className="size-[18px]" /> : <FileCode2 className="size-[18px]" />}</span>
        ) : FieldIcon ? (
          <span aria-hidden className="graph-hub grid size-9 shrink-0 place-items-center rounded-full" style={{ "--dom": field.color } as CSSProperties}><FieldIcon className="size-[18px]" /></span>
        ) : null}
        <div className="min-w-0 flex-1">
          <h3 className="text-[16px] font-semibold leading-snug break-words text-ink">{node.type === "skill_group" ? field!.label : (node.label_vi ?? node.label)}</h3>
          <p className="text-[13px] text-ink-3">{node.type === "skill" ? field!.label : node.type === "project" ? (node.role || "Dự án") : node.type === "skill_group" ? "Lĩnh vực" : "Hồ sơ"}</p>
        </div>
        <button type="button" onClick={onClose} className="-mr-2 -mt-1.5 grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Bỏ chọn"><X className="size-4" /></button>
      </div>
      {skill && <SkillEvidence skill={skill} graph={graph} onSelect={onSelect} {...detail} />}
      {node.type === "project" && (
        <div className="space-y-3 text-sm">
          {node.description && (
            <div>
              <p className={clsx("whitespace-pre-wrap leading-relaxed text-ink-2", long && !whole && "line-clamp-5")}>{node.description}</p>
              {long && <button type="button" className="mt-1 text-[13px] text-brand-ink hover:underline" onClick={() => setWhole(!whole)}>{whole ? "Thu gọn" : "Đọc hết"}</button>}
            </div>
          )}
          {node.url && <a href={node.url} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1">Mở dự án <ArrowUpRight aria-hidden className="size-4" /></a>}
        </div>
      )}
      {node.type === "student" && <p className="text-sm text-ink-2">{graph.skills.length} kỹ năng, {projects.length} dự án.</p>}
      {(node.type === "project" || node.type === "skill_group") && skills.length > 0 && (
        <div className="mt-4 text-sm">
          <p className="mb-2 text-[13px] font-medium text-ink-3">{node.type === "project" ? "Kỹ năng trong dự án" : `${skills.length} kỹ năng`}</p>
          <Chips nodes={skills} onSelect={onSelect} />
        </div>
      )}
      {(node.type === "skill_group" || node.type === "student") && projects.length > 0 && (
        <div className="mt-4 text-sm">
          <p className="mb-1.5 text-[13px] font-medium text-ink-3">Dự án</p>
          <ul className="space-y-1">{projects.map((p) => <li key={p.id}><button type="button" onClick={() => onSelect(p.id)} className="text-left text-ink hover:underline">{p.label}</button></li>)}</ul>
        </div>
      )}
      {node.type === "skill_group" && node.id === hubId(node.domain ?? "other") && (
        <Button size="sm" variant="secondary" className="mt-4" onClick={() => onOnly(node.domain ?? "other")}>{onlyDomain ? "Xem mọi lĩnh vực" : "Chỉ xem lĩnh vực này"}</Button>
      )}
    </div>
  );
}

const FOLD = 8;

function SkillList({ graph, ...detail }: { graph: Graph } & DetailProps) {
  const skills = graph.skills;
  const [open, setOpen] = useState<number | null>(null);
  const [full, setFull] = useState<Set<string>>(new Set());
  const rows = useRef(new Map<number, HTMLLIElement>());
  const byDomain = useMemo(() => {
    const m = new Map<string, SkillSummary[]>();
    for (const s of skills) m.set(s.skill.domain, [...(m.get(s.skill.domain) ?? []), s]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [skills]);
  function toggle(id: number) {
    const next = open === id ? null : id;
    setOpen(next);
    // The evidence opens under the row; near the bottom of the screen it would open out of sight.
    if (next !== null) requestAnimationFrame(() => reveal(rows.current.get(next) ?? null));
  }
  if (skills.length === 0) return <p className="text-sm text-ink-3">Chưa có kỹ năng nào.</p>;
  return (
    <div className="gap-4 md:columns-2">
      {byDomain.map(([domain, list]) => {
        const { label, color, Icon } = domainLook(domain);
        // A long field folds; one that is only a row or two over does not.
        const folded = list.length > FOLD + 2 && !full.has(domain);
        return (
          <section key={domain} className="mb-4 break-inside-avoid rounded-xl border border-line bg-surface p-2" style={{ "--dom": color } as CSSProperties}>
            <h3 className="flex items-center gap-2 px-2 pb-1 pt-1.5 text-[14px] font-semibold text-ink">
              <Icon aria-hidden className="size-[18px] text-[var(--dom)]" /> {label} <span className="tabular font-normal text-ink-3">{list.length}</span>
            </h3>
            <ul>
              {(folded ? list.slice(0, FOLD) : list).map((s) => (
                <li key={s.skill.id} ref={(el) => { if (el) rows.current.set(s.skill.id, el); else rows.current.delete(s.skill.id); }} className="scroll-mt-16">
                  <button type="button" onClick={() => toggle(s.skill.id)} aria-expanded={open === s.skill.id} className={clsx("flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2", open === s.skill.id && "bg-surface-2")}>
                    <span className="grid size-5 shrink-0 place-items-center"><SkillDot support={s.support} count={s.evidence_count} /></span>
                    <span className="min-w-0 flex-1 break-words text-sm">{s.skill.name_vi ?? s.skill.name}</span>
                    <span className="sr-only">{SUPPORT_LABEL[s.support]}</span>
                    {s.project_count > 0 && <span className="shrink-0 text-[13px] text-ink-3">{s.project_count} dự án</span>}
                    <ChevronDown aria-hidden className={clsx("size-4 shrink-0 text-ink-3 transition-transform", open === s.skill.id && "rotate-180")} />
                  </button>
                  {open === s.skill.id && <div className="px-2 pb-4 pl-9 pt-2 animate-in"><SkillEvidence skill={s} graph={graph} {...detail} /></div>}
                </li>
              ))}
            </ul>
            {folded && <button type="button" onClick={() => setFull(new Set([...full, domain]))} className="ml-[34px] min-h-9 text-[13px] text-brand-ink hover:underline">Xem thêm {list.length - FOLD} kỹ năng</button>}
          </section>
        );
      })}
    </div>
  );
}
