"use client";

import clsx from "clsx";

import { ArrowUpRight, List, Network, X } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import useSWR from "swr";

import { DOMAIN_LABEL, SOURCE_LABEL, STRENGTH_TO_SUPPORT, SUPPORT_LABEL } from "@/lib/format";
import type { Evidence, GraphNode, SkillGraph as Graph, SkillSummary } from "@/lib/types";

// The canvas (React Flow, about 90 KB compressed) loads only when the graph view is shown: phones open on the list,
// and a profile with nothing to draw never needs it. Until it arrives, a placeholder of the exact size the canvas
// will take (computed from the same layout), so nothing below it moves.
const GraphCanvas = lazy(() => import("./skill-graph-canvas").then((m) => ({ default: m.GraphCanvas })));

function CanvasPlaceholder({ graph }: { graph: Graph }) {
  const height = useMemo(() => initialCanvasHeight(graph), [graph]);
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <div className="skeleton rounded-lg" style={{ height }} aria-hidden />
      <aside className="rounded-lg border border-line bg-surface p-4"><GraphHint /></aside>
    </div>
  );
}

export function GraphHint() {
  return (
    <div className="text-sm text-ink-2">
      <p className="font-medium text-ink">Chọn một nút để xem bằng chứng</p>
      <p className="mt-1.5 text-[13px] text-ink-3">
        Đường liền: dự án có sử dụng kỹ năng (đậm hơn khi bạn trực tiếp đóng góp). Đường chấm: kỹ năng tự khai báo.
        Màu ở mỗi kỹ năng thể hiện mức độ bằng chứng, không phải mức độ thành thạo.
      </p>
    </div>
  );
}

export const EV_VAR: Record<string, string> = {
  self_reported: "var(--ev-1)", mentioned: "var(--ev-2)", in_project: "var(--ev-3)", used: "var(--ev-4)", demonstrated: "var(--ev-5)",
};
import { initialCanvasHeight } from "./skill-graph-layout";


export function SkillGraphView({ graph, evidence, handle }: { graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string }) {
  // Phones get the list by default; the graph is still one tap away.
  const [view, setView] = useState<"graph" | "list">(() =>
    typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches ? "list" : "graph");
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Legend />
        <div className="flex shrink-0 rounded-md border border-line p-0.5 whitespace-nowrap" role="group" aria-label="Kiểu hiển thị">
          <button aria-pressed={view === "graph"} onClick={() => setView("graph")} className={clsx("flex items-center gap-1.5 rounded px-2.5 py-1 text-[13px]", view === "graph" ? "bg-surface-2 font-medium" : "text-ink-3")}>
            <Network className="size-3.5" /> Đồ thị
          </button>
          <button aria-pressed={view === "list"} onClick={() => setView("list")} className={clsx("flex items-center gap-1.5 rounded px-2.5 py-1 text-[13px]", view === "list" ? "bg-surface-2 font-medium" : "text-ink-3")}>
            <List className="size-3.5" /> Danh sách
          </button>
        </div>
      </div>
      {view === "graph" ? (
        <Suspense fallback={<CanvasPlaceholder graph={graph} />}>
          <GraphCanvas graph={graph} evidence={evidence} handle={handle} />
        </Suspense>
      ) : (
        <SkillTable skills={graph.skills} evidence={evidence} handle={handle} />
      )}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3" aria-label="Chú giải mức độ bằng chứng">
      {Object.entries(SUPPORT_LABEL).map(([k, v]) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: EV_VAR[k] }} />{v}
        </span>
      ))}
    </div>
  );
}


function useEvidence(skillId: number | null, evidence?: Record<number, Evidence[]>, handle?: string) {
  const local = skillId !== null && evidence ? evidence[skillId] : undefined;
  const { data } = useSWR<{ evidence: Evidence[] }>(skillId !== null && !local && handle ? `/api/users/${handle}/skills/${skillId}/evidence` : null);
  return local ?? data?.evidence;
}

export function Detail({ node, graph, evidence, handle, onClose }: { node: GraphNode; graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string; onClose: () => void }) {
  const skillId = node.type === "skill" ? Number(node.id.slice(2)) : null;
  const items = useEvidence(skillId, evidence, handle);
  const projects = Object.fromEntries(graph.nodes.filter((n) => n.type === "project").map((p) => [p.id.slice(2), p]));
  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[12px] uppercase tracking-wide text-ink-3">{node.type === "skill" ? "Kỹ năng" : node.type === "project" ? "Dự án" : node.type === "skill_group" ? "Nhóm kỹ năng" : "Sinh viên"}</p>
          <h3 className="text-[16px] font-semibold">{node.label_vi ?? node.label}</h3>
        </div>
        <button onClick={onClose} className="rounded p-1 text-ink-3 hover:text-ink" aria-label="Bỏ chọn"><X className="size-4" /></button>
      </div>
      {node.type === "skill" && (
        <>
          <p className="mt-2 inline-flex items-center gap-1.5 text-[13px]">
            <span aria-hidden className="size-2.5 rounded-sm" style={{ background: EV_VAR[node.support ?? "self_reported"] }} />
            {SUPPORT_LABEL[node.support ?? "self_reported"]}{node.self_level && node.self_level !== "unspecified" ? ` · tự đánh giá: ${{ beginner: "mới bắt đầu", intermediate: "đã làm dự án", advanced: "thành thạo" }[node.self_level] ?? node.self_level}` : ""}
          </p>
          <ul className="mt-3 space-y-3">
            {(items ?? []).map((e) => (
              <li key={e.id} className="border-t border-line pt-2.5 text-[13px]">
                <p className="font-medium text-ink">{SOURCE_LABEL[e.source_type] ?? e.source_type}</p>
                <p className="text-ink-3">{SUPPORT_LABEL[STRENGTH_TO_SUPPORT[e.strength]]}{e.status === "suggested" ? " · chưa xác nhận" : ""}</p>
                {e.project_id && projects[e.project_id] && <p className="text-ink-2">Dự án: {projects[e.project_id].label}</p>}
                {e.excerpt && <p className="mt-1 break-words rounded-sm bg-surface-2 px-2 py-1 font-mono text-[12px] text-ink-2">{e.excerpt}</p>}
                {typeof e.detail?.commit_share === "number" && (
                  <p className="mt-1 text-ink-3">Bạn là tác giả của {Math.round((e.detail.commit_share as number) * 100)}% commit ({String(e.detail.your_commits)}/{String(e.detail.total_commits)}).</p>
                )}
              </li>
            ))}
            {items && items.length === 0 && <li className="text-[13px] text-ink-3">Chưa có bằng chứng hiển thị công khai.</li>}
          </ul>
        </>
      )}
      {node.type === "project" && (
        <div className="mt-2 text-[13px]">
          {node.url && <a href={node.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-ink hover:underline">Mở dự án <ArrowUpRight className="size-3" /></a>}
          <p className="mt-2 text-ink-3">Kỹ năng liên quan:</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {graph.edges.filter((e) => e.source === node.id).map((e) => graph.nodes.find((n) => n.id === e.target)).filter(Boolean).map((s) => (
              <li key={s!.id} className="rounded-sm bg-surface-2 px-1.5 py-0.5">{s!.label_vi ?? s!.label}</li>
            ))}
          </ul>
        </div>
      )}
      {node.type === "student" && <p className="mt-2 text-[13px] text-ink-2">{graph.skills.length} kỹ năng · {graph.nodes.filter((n) => n.type === "project").length} dự án.</p>}
    </div>
  );
}

export function SkillTable({ skills, evidence, handle }: { skills: SkillSummary[]; evidence?: Record<number, Evidence[]>; handle?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const byDomain = useMemo(() => {
    const m = new Map<string, SkillSummary[]>();
    for (const s of skills) m.set(s.skill.domain, [...(m.get(s.skill.domain) ?? []), s]);
    return [...m.entries()];
  }, [skills]);
  if (skills.length === 0) return <p className="text-sm text-ink-3">Chưa có kỹ năng nào.</p>;
  return (
    <div className="space-y-5">
      {byDomain.map(([domain, list]) => (
        <section key={domain}>
          <h3 className="mb-1.5 text-[13px] font-medium text-ink-3">{DOMAIN_LABEL[domain] ?? domain}</h3>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {list.map((s) => (
              <li key={s.skill.id}>
                <button onClick={() => setOpen(open === s.skill.id ? null : s.skill.id)} aria-expanded={open === s.skill.id} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left">
                  <span aria-hidden className="h-5 w-1.5 shrink-0 rounded-full" style={{ background: EV_VAR[s.support] }} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{s.skill.name_vi ?? s.skill.name}</span>
                    <span className="block text-[12px] text-ink-3">{SUPPORT_LABEL[s.support]} · {s.evidence_count} bằng chứng{s.project_count ? ` · ${s.project_count} dự án` : ""}</span>
                  </span>
                </button>
                {open === s.skill.id && <EvidenceList skillId={s.skill.id} evidence={evidence} handle={handle} />}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function EvidenceList({ skillId, evidence, handle }: { skillId: number; evidence?: Record<number, Evidence[]>; handle?: string }) {
  const items = useEvidence(skillId, evidence, handle);
  return (
    <ul className="space-y-2 border-t border-line bg-surface-2/50 px-3.5 py-2.5 text-[13px]">
      {(items ?? []).map((e) => (
        <li key={e.id}>
          <span className="font-medium">{SOURCE_LABEL[e.source_type] ?? e.source_type}</span>
          <span className="text-ink-3"> · {SUPPORT_LABEL[STRENGTH_TO_SUPPORT[e.strength]]}</span>
          {e.excerpt && <span className="block break-words font-mono text-[12px] text-ink-2">{e.excerpt}</span>}
        </li>
      ))}
      {!items && <li className="text-ink-3">Đang tải…</li>}
    </ul>
  );
}
