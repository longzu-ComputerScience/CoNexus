"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import clsx from "clsx";

import { ArrowUpRight, List, Network, X } from "lucide-react";
import { lazy, Suspense, useMemo, useRef, useState, useSyncExternalStore } from "react";
import useSWR from "swr";

import { DOMAIN_LABEL, SOURCE_LABEL, STRENGTH_TO_SUPPORT, SUPPORT_LABEL } from "@/lib/format";
import type { Evidence, GraphNode, SkillGraph as Graph, SkillSummary } from "@/lib/types";
import { SkillInfo } from "./skills/info";
import { buttonClass } from "./button-class";
import { initialCanvasHeight } from "./skill-graph-layout";

// The canvas (React Flow, about 90 KB compressed) loads only when the graph is shown: phones open on the list and
// load it when the person opens the graph, and a profile with nothing to draw never needs it. Until it arrives, a
// placeholder of the exact size the canvas will take (computed from the same layout), so nothing below it moves.
const GraphCanvas = lazy(() => import("./skill-graph-canvas").then((m) => ({ default: m.GraphCanvas })));

/** Phones: the list is the page; the graph is a full-screen view opened on purpose, so its panning never takes over
 * the page's scrolling. */
const PHONE = "(max-width: 767px)";

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", onChange);
      return () => m.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Brings what a tap just opened into view, without jumping when it is already visible. */
export function reveal(el: Element | null) {
  if (!el) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
}

function CanvasPlaceholder({ graph }: { graph: Graph }) {
  const height = useMemo(() => initialCanvasHeight(graph), [graph]);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="skeleton rounded-lg" style={{ height }} aria-hidden />
      <aside className="rounded-lg border border-line bg-surface p-4"><GraphHint /></aside>
    </div>
  );
}

export function GraphHint({ touch }: { touch?: boolean }) {
  return (
    <p className="text-sm leading-relaxed text-ink-2">
      {touch ? "Chạm" : "Chọn"} vào kỹ năng hoặc dự án để xem chi tiết.
    </p>
  );
}

export const EV_VAR: Record<string, string> = {
  self_reported: "var(--skill-ev-1)", mentioned: "var(--skill-ev-2)", in_project: "var(--skill-ev-3)", used: "var(--skill-ev-4)", demonstrated: "var(--skill-ev-5)",
};

type ProjectSummary = { id: string; description: string | null };

export function SkillGraphView({ graph: raw, projects, evidence, handle }: { graph: Graph; projects?: ProjectSummary[]; evidence?: Record<number, Evidence[]>; handle?: string }) {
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
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Legend compact={phone || view === "list"} />
        {phone ? (
          <GraphSheet graph={graph} evidence={evidence} handle={handle} />
        ) : (
          <div className="flex shrink-0 rounded-md border border-line p-0.5 whitespace-nowrap" role="group" aria-label="Kiểu hiển thị">
            <button aria-pressed={view === "graph"} onClick={() => setChoice("graph")} className={clsx("flex items-center gap-1.5 rounded px-2.5 py-1 text-[13px]", view === "graph" ? "bg-surface-2 font-medium" : "text-ink-3")}>
              <Network className="size-3.5" /> Đồ thị
            </button>
            <button aria-pressed={view === "list"} onClick={() => setChoice("list")} className={clsx("flex items-center gap-1.5 rounded px-2.5 py-1 text-[13px]", view === "list" ? "bg-surface-2 font-medium" : "text-ink-3")}>
              <List className="size-3.5" /> Danh sách
            </button>
          </div>
        )}
      </div>
      {view === "graph" ? (
        <Suspense fallback={<CanvasPlaceholder graph={graph} />}>
          <GraphCanvas graph={graph} evidence={evidence} handle={handle} />
        </Suspense>
      ) : (
        <SkillTable graph={graph} evidence={evidence} handle={handle} />
      )}
    </div>
  );
}

/** The graph on a phone: a full-screen view over the page, where dragging pans the graph and nothing else. */
function GraphSheet({ graph, evidence, handle }: { graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger className={buttonClass("secondary", "md")}>
        <Network className="size-4" aria-hidden /> Mở đồ thị
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex flex-col bg-paper">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2">
            <DialogPrimitive.Title className="text-[17px] font-semibold tracking-tight text-ink">Đồ thị năng lực</DialogPrimitive.Title>
            <DialogPrimitive.Close className={buttonClass("ghost", "md")}>
              <X className="size-4" aria-hidden /> Đóng
            </DialogPrimitive.Close>
          </div>
          <div className="shrink-0 border-b border-line bg-surface px-4 py-2"><Legend /></div>
          <div className="flex min-h-0 flex-1 flex-col">
            <Suspense fallback={<div className="skeleton h-full rounded-none" aria-hidden />}>
              <GraphCanvas graph={graph} evidence={evidence} handle={handle} sheet />
            </Suspense>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Legend({ compact = false }: { compact?: boolean }) {
  const key = (
    <ul className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs" aria-label="Mức bằng chứng, từ thấp đến cao">
      {Object.entries(SUPPORT_LABEL).map(([k, v]) => (
        <li key={k} className="inline-flex items-center gap-1.5 text-ink-2">
          <span aria-hidden className="size-2.5 rounded-full" style={{ background: EV_VAR[k] }} />{v}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="flex items-center text-[13px] text-ink-2">
      {compact ? "Mức bằng chứng" : key}
      <SkillInfo label="Cách đọc bằng chứng">
        <p>Màu càng đậm, bằng chứng cho kỹ năng càng rõ. Mức tự đánh giá do người dùng chọn riêng.</p>
        {compact && <div className="mt-3">{key}</div>}
        <p className="mt-2">Đường liền nối dự án với hồ sơ và kỹ năng. Đường chấm nối kỹ năng tự khai báo với hồ sơ hoặc nối các kỹ năng cùng nhóm.</p>
      </SkillInfo>
    </div>
  );
}

export const SELF_LEVEL: Record<string, string> = { beginner: "Mới bắt đầu", intermediate: "Đã làm dự án", advanced: "Thành thạo" };

function EvidenceList({ skill, graph, evidence, handle }: { skill: SkillSummary; graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string }) {
  const id = skill.skill.id;
  const local = evidence?.[id];
  const { data, error, mutate } = useSWR<{ evidence: Evidence[] }>(!local && handle ? `/api/users/${handle}/skills/${id}/evidence` : null);
  const items = local ?? data?.evidence;
  const level = skill.self_level && SELF_LEVEL[skill.self_level];
  // A self-report supplies the rating, never independent corroboration of it.
  const sources = items?.filter((e) => e.source_type !== "self_reported" && e.status !== "rejected");
  const projects = new Map(graph.nodes.filter((n) => n.type === "project").map((n) => [n.id.slice(2), n.label]));
  return (
    <div className="mt-2 space-y-3 text-sm [overflow-wrap:anywhere]">
      {level && <p className="text-ink-2">Tự đánh giá · <span className="font-medium text-ink">{level}</span></p>}
      {error ? (
        <button className="link" onClick={() => mutate()}>Tải lại minh chứng</button>
      ) : !items ? (
        <p className="text-ink-3">{handle ? "Đang tải minh chứng…" : "Chưa tải được minh chứng."}</p>
      ) : sources?.length ? (
        <ul className="divide-y divide-line border-t border-line">
          {sources.map((e) => {
            const project = e.project_id && projects.get(e.project_id);
            const source = SOURCE_LABEL[e.source_type] ?? e.source_type;
            const support = SUPPORT_LABEL[STRENGTH_TO_SUPPORT[e.strength]];
            const pending = e.status === "suggested" ? "Chờ xác nhận" : e.status === "hidden" ? "Đang ẩn" : "";
            const share = e.detail?.commit_share;
            return (
              <li key={e.id} className="py-3 last:pb-0">
                <p className="font-medium">{project || source}</p>
                <p className="mt-0.5 text-[13px] text-ink-2">
                  {[project && source, support !== source && support, pending].filter(Boolean).join(" · ")}
                </p>
                {typeof share === "number" && <p className="mt-1 text-[13px]">Tỷ lệ đóng góp theo số commit · {Math.round(share * 100)}%</p>}
                {e.excerpt && (
                  <details className="mt-1.5 text-[13px]">
                    <summary className="cursor-pointer py-1 text-brand-ink">Xem đoạn trích</summary>
                    <p className="mt-1 whitespace-pre-wrap border-l-2 border-line pl-3 leading-relaxed text-ink-2">{e.excerpt}</p>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      ) : !level && <p className="text-ink-2">{skill.support === "self_reported" ? "Chưa tự đánh giá" : "Chưa có minh chứng hiển thị."}</p>}
    </div>
  );
}

export function Detail({ node, graph, evidence, handle, onClose }: { node: GraphNode; graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string; onClose: () => void }) {
  const skill = node.type === "skill" && graph.skills.find((s) => `s:${s.skill.id}` === node.id);
  const group = node.type === "skill_group";
  const connected = new Set(graph.edges.filter((e) => (group ? e.target : e.source) === node.id).map((e) => group ? e.source : e.target));
  const related = graph.nodes.filter((n) => n.type === "skill" && connected.has(n.id));
  return (
    <div className="[overflow-wrap:anywhere]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] uppercase tracking-wide text-ink-3">{node.type === "skill" ? "Kỹ năng" : node.type === "project" ? "Dự án" : node.type === "skill_group" ? "Nhóm kỹ năng" : "Hồ sơ"}</p>
          <h3 className="text-[16px] font-semibold break-words">{node.label_vi ?? node.label}</h3>
        </div>
        <button type="button" onClick={onClose} className="-mr-1.5 -mt-1 grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Bỏ chọn"><X className="size-4" /></button>
      </div>
      {skill && <EvidenceList skill={skill} graph={graph} evidence={evidence} handle={handle} />}
      {node.type === "project" && (
        <div className="mt-2 space-y-3 text-sm">
          {node.role && <p className="font-medium text-brand-ink">{node.role}</p>}
          {node.description && <p className="whitespace-pre-wrap leading-relaxed text-ink-2">{node.description}</p>}
          {node.url && <a href={node.url} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1">Mở dự án <ArrowUpRight className="size-4" /></a>}
        </div>
      )}
      {(node.type === "project" || node.type === "skill_group") && related.length > 0 && (
        <div className="mt-4 border-t border-line pt-3 text-sm">
          <p className="font-medium">Kỹ năng liên quan</p>
          <p className="mt-1 leading-relaxed text-ink-2">{related.map((n) => n.label_vi ?? n.label).join(" · ")}</p>
        </div>
      )}
      {node.type === "student" && <p className="mt-2 text-[13px] text-ink-2">{graph.skills.length} kỹ năng · {graph.nodes.filter((n) => n.type === "project").length} dự án.</p>}
    </div>
  );
}

function SkillTable({ graph, evidence, handle }: { graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string }) {
  const skills = graph.skills;
  const [open, setOpen] = useState<number | null>(null);
  const rows = useRef(new Map<number, HTMLLIElement>());
  const byDomain = useMemo(() => {
    const m = new Map<string, SkillSummary[]>();
    for (const s of skills) m.set(s.skill.domain, [...(m.get(s.skill.domain) ?? []), s]);
    return [...m.entries()];
  }, [skills]);
  function toggle(id: number) {
    const next = open === id ? null : id;
    setOpen(next);
    // The evidence opens under the row; near the bottom of the screen it would open out of sight.
    if (next !== null) requestAnimationFrame(() => reveal(rows.current.get(next) ?? null));
  }
  if (skills.length === 0) return <p className="text-sm text-ink-3">Chưa có kỹ năng nào.</p>;
  return (
    <div className="space-y-5">
      {byDomain.map(([domain, list]) => (
        <section key={domain}>
          <h3 className="mb-1.5 text-[13px] font-medium text-ink-3">{DOMAIN_LABEL[domain] ?? domain}</h3>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {list.map((s) => (
              <li key={s.skill.id} ref={(el) => { if (el) rows.current.set(s.skill.id, el); else rows.current.delete(s.skill.id); }} className="scroll-mt-16">
                <button onClick={() => toggle(s.skill.id)} aria-expanded={open === s.skill.id} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left">
                  <span aria-hidden className="h-6 w-2 shrink-0 rounded-full" style={{ background: EV_VAR[s.support] }} />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-medium">{s.skill.name_vi ?? s.skill.name}</span>
                    <span className="block text-[12px] text-ink-2">{SUPPORT_LABEL[s.support]}{s.project_count > 0 && ` · ${s.project_count} dự án`}</span>
                  </span>
                </button>
                {open === s.skill.id && <div className="px-4 pb-4"><EvidenceList skill={s} graph={graph} evidence={evidence} handle={handle} /></div>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
