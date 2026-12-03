"use client";

import "@xyflow/react/dist/style.css";

import { Background, Controls, type Edge, Handle, type Node, type NodeProps, Position, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import clsx from "clsx";
import { ArrowUpRight, FolderGit2, List, Network, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import useSWR from "swr";

import { DOMAIN_LABEL, SOURCE_LABEL, STRENGTH_TO_SUPPORT, SUPPORT_LABEL, SUPPORT_RANK } from "@/lib/format";
import type { Evidence, GraphEdge, GraphNode, SkillGraph as Graph, SkillSummary } from "@/lib/types";
import { Mark } from "./brand";

const EV_VAR: Record<string, string> = {
  self_reported: "var(--ev-1)", mentioned: "var(--ev-2)", in_project: "var(--ev-3)", used: "var(--ev-4)", demonstrated: "var(--ev-5)",
};
const INITIAL_SKILLS = 24;

type Data = { g: GraphNode; dim: boolean; active: boolean };

function StudentNode({ data }: NodeProps<Node<Data>>) {
  return (
    <div className={clsx("flex items-center gap-2 rounded-full border border-line-strong bg-surface py-1.5 pl-1.5 pr-4 text-sm font-semibold shadow-sm transition-opacity", data.dim && "opacity-30", data.active && "ring-2 ring-brand")}>
      <span className="grid size-8 place-items-center rounded-full bg-surface-2 text-ink"><Mark className="size-5" /></span>
      {data.g.label}
      <Handle type="source" position={Position.Right} className="!border-0 !bg-transparent" />
    </div>
  );
}

function ProjectNode({ data }: NodeProps<Node<Data>>) {
  return (
    <div className={clsx("w-[220px] rounded-md border border-line-strong bg-surface px-3 py-2 text-[13px] transition-opacity", data.dim && "opacity-25", data.active && "ring-2 ring-brand")}>
      <Handle type="target" position={Position.Left} className="!border-0 !bg-transparent" />
      <p className="flex items-center gap-1.5 font-medium text-ink"><FolderGit2 className="size-3.5 shrink-0 text-ink-3" aria-hidden /><span className="truncate">{data.g.label}</span></p>
      <p className="truncate text-[12px] text-ink-3">{data.g.source === "github" ? "Repository GitHub" : "Dự án tự khai báo"}{data.g.role ? ` · ${data.g.role}` : ""}</p>
      <Handle type="source" position={Position.Right} className="!border-0 !bg-transparent" />
    </div>
  );
}

function SkillNode({ data }: NodeProps<Node<Data>>) {
  const support = data.g.support ?? "self_reported";
  return (
    <div className={clsx("flex w-[210px] items-center gap-2 rounded-md border border-line bg-surface px-2.5 py-1.5 text-[13px] transition-opacity", data.dim && "opacity-25", data.active && "ring-2 ring-brand")}>
      <Handle type="target" position={Position.Left} className="!border-0 !bg-transparent" />
      <span aria-hidden className="h-6 w-1.5 shrink-0 rounded-full" style={{ background: EV_VAR[support] }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">{data.g.label_vi ?? data.g.label}</span>
        <span className="block truncate text-[11px] text-ink-3">{SUPPORT_LABEL[support]}{data.g.evidence_count ? ` · ${data.g.evidence_count} bằng chứng` : ""}</span>
      </span>
      <Handle type="source" position={Position.Right} className="!border-0 !bg-transparent" />
    </div>
  );
}

function GroupNode({ data }: NodeProps<Node<Data>>) {
  return (
    <div className={clsx("rounded-md border border-dashed border-line-strong px-3 py-1.5 text-[12px] font-medium text-ink-2 transition-opacity", data.dim && "opacity-25", data.active && "ring-2 ring-brand")}>
      <Handle type="target" position={Position.Left} className="!border-0 !bg-transparent" />
      {data.g.label_vi ?? data.g.label}
    </div>
  );
}

const nodeTypes = { student: StudentNode, project: ProjectNode, skill: SkillNode, skill_group: GroupNode };

function layout(nodes: GraphNode[], edges: GraphEdge[]) {
  const pos: Record<string, { x: number; y: number }> = {};
  const skills = nodes.filter((n) => n.type === "skill");
  const projects = nodes.filter((n) => n.type === "project");
  const groups = nodes.filter((n) => n.type === "skill_group");
  const ROW = 52;
  // Columns sit just far enough apart for edges to read (nodes are 180-220 px wide): a wide layout forces fitView
  // to zoom out until labels are unreadable.
  skills.forEach((n, i) => (pos[n.id] = { x: 520, y: i * ROW }));
  const height = Math.max(skills.length, projects.length, 1) * ROW;
  // Projects sit at the mean height of the skills they use, then are spread to avoid overlap.
  const pY = projects.map((p) => {
    const ys = edges.filter((e) => e.source === p.id && pos[e.target]).map((e) => pos[e.target].y);
    return { id: p.id, y: ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : height / 2 };
  }).sort((a, b) => a.y - b.y);
  let last = -Infinity;
  pY.forEach((p) => {
    const y = Math.max(p.y, last + 64);
    pos[p.id] = { x: 240, y };
    last = y;
  });
  pos.me = { x: 0, y: Math.max(height / 2 - 24, 0) };
  groups.forEach((g) => {
    const ys = edges.filter((e) => e.target === g.id && pos[e.source]).map((e) => pos[e.source].y);
    pos[g.id] = { x: 790, y: ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0 };
  });
  return pos;
}

function neighbours(id: string, edges: GraphEdge[]): Set<string> {
  const out = new Set([id]);
  for (const e of edges) {
    if (e.source === id) out.add(e.target);
    if (e.target === id) out.add(e.source);
  }
  return out;
}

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
        <ReactFlowProvider><GraphCanvas graph={graph} evidence={evidence} handle={handle} /></ReactFlowProvider>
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

function GraphCanvas({ graph, evidence, handle }: { graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [domain, setDomain] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");
  const flow = useReactFlow();

  const domains = useMemo(() => [...new Set(graph.nodes.filter((n) => n.type === "skill").map((n) => n.domain!))], [graph]);
  const visible = useMemo(() => {
    let skills = graph.nodes.filter((n) => n.type === "skill" && (!domain || n.domain === domain));
    skills.sort((a, b) => (a.domain ?? "").localeCompare(b.domain ?? "") || (SUPPORT_RANK[b.support ?? ""] ?? 0) - (SUPPORT_RANK[a.support ?? ""] ?? 0));
    const total = skills.length;
    if (!showAll && skills.length > INITIAL_SKILLS) {
      const top = new Set([...skills].sort((a, b) => (SUPPORT_RANK[b.support ?? ""] ?? 0) - (SUPPORT_RANK[a.support ?? ""] ?? 0)).slice(0, INITIAL_SKILLS).map((n) => n.id));
      skills = skills.filter((n) => top.has(n.id));
    }
    const ids = new Set(["me", ...skills.map((n) => n.id)]);
    const projectIds = new Set(graph.edges.filter((e) => e.type === "uses" && ids.has(e.target)).map((e) => e.source));
    const projectsAll = graph.nodes.filter((n) => n.type === "project");
    projectsAll.forEach((p) => (!domain || projectIds.has(p.id)) && ids.add(p.id));
    const groups = graph.nodes.filter((n) => n.type === "skill_group" && graph.edges.some((e) => e.target === n.id && ids.has(e.source)));
    groups.forEach((g) => ids.add(g.id));
    const nodes = graph.nodes.filter((n) => ids.has(n.id));
    const edges = graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    return { nodes, edges, hidden: total - skills.length };
  }, [graph, domain, showAll]);

  const pos = useMemo(() => layout(visible.nodes, visible.edges), [visible]);
  // The canvas follows the content: a short graph in a tall box is mostly empty space.
  const rows = Math.max(...Object.values(pos).map((p) => p.y), 0) + 52;
  const canvasHeight = Math.min(560, Math.max(320, rows + 96));
  const focus = selected ? neighbours(selected, visible.edges) : null;
  const nodes: Node<Data>[] = visible.nodes.map((g) => ({
    id: g.id, type: g.type, position: pos[g.id] ?? { x: 0, y: 0 },
    data: { g, dim: Boolean(focus && !focus.has(g.id)), active: g.id === selected },
    draggable: false, connectable: false, ariaLabel: `${g.label}${g.support ? `, ${SUPPORT_LABEL[g.support]}` : ""}`,
  }));
  const edges: Edge[] = visible.edges.map((e) => {
    const on = !focus || (focus.has(e.source) && focus.has(e.target) && (e.source === selected || e.target === selected));
    const strong = e.support === "used" || e.support === "demonstrated";
    return {
      id: e.id, source: e.source, target: e.target, type: "default",
      style: {
        stroke: on && focus ? "var(--brand)" : "var(--line-strong)",
        strokeWidth: e.type === "uses" ? (strong ? 2 : 1.25) : 1,
        strokeDasharray: e.type === "claims" ? "3 4" : e.type === "specializes" ? "2 3" : undefined,
        opacity: on ? 1 : 0.15,
      },
    };
  });

  function jump(q: string) {
    setQuery(q);
    const hit = visible.nodes.find((n) => (n.label_vi ?? n.label).toLowerCase().includes(q.toLowerCase()));
    if (q && hit) {
      setSelected(hit.id);
      const p = pos[hit.id];
      flow.setCenter(p.x + 100, p.y + 18, { zoom: 1.1, duration: 300 });
    }
  }

  const sel = selected ? graph.nodes.find((n) => n.id === selected) : null;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <div className="rounded-lg border border-line bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
            <input value={query} onChange={(e) => jump(e.target.value)} placeholder="Tìm trong đồ thị" aria-label="Tìm trong đồ thị" className="h-8 w-44 rounded-md border border-line bg-surface pl-7 pr-2 text-[13px] focus:border-brand focus:outline-none" />
          </div>
          <button onClick={() => setDomain(null)} aria-pressed={!domain} className={clsx("h-8 rounded-full px-2.5 text-[12px]", !domain ? "bg-brand-soft font-medium text-brand-ink" : "text-ink-2 hover:bg-surface-2")}>Tất cả</button>
          {domains.map((d) => (
            <button key={d} onClick={() => setDomain(d === domain ? null : d)} aria-pressed={d === domain} className={clsx("h-8 rounded-full px-2.5 text-[12px]", d === domain ? "bg-brand-soft font-medium text-brand-ink" : "text-ink-2 hover:bg-surface-2")}>{DOMAIN_LABEL[d] ?? d}</button>
          ))}
        </div>
        <div style={{ height: canvasHeight }} aria-label="Đồ thị kỹ năng: sinh viên, dự án và kỹ năng có bằng chứng" role="figure">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodeClick={(_, n) => setSelected(n.id === selected ? null : n.id)}
            onPaneClick={() => setSelected(null)}
            nodesDraggable={false}
            nodesConnectable={false}
            fitView
            fitViewOptions={{ padding: 0.08, maxZoom: 1 }}
            minZoom={0.3}
            maxZoom={1.6}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} size={1} color="var(--line)" />
            <Controls showInteractive={false} position="bottom-left" />
          </ReactFlow>
        </div>
        {visible.hidden > 0 && (
          <p className="border-t border-line px-3 py-2 text-[13px] text-ink-3">
            Đang hiện {INITIAL_SKILLS} kỹ năng có bằng chứng mạnh nhất.{" "}
            <button className="link" onClick={() => setShowAll(true)}>Hiện thêm {visible.hidden} kỹ năng</button>
          </p>
        )}
      </div>
      <aside className="rounded-lg border border-line bg-surface p-4 lg:max-h-[580px] lg:overflow-auto" aria-live="polite">
        {sel ? <Detail node={sel} graph={graph} evidence={evidence} handle={handle} onClose={() => setSelected(null)} /> : (
          <div className="text-sm text-ink-2">
            <p className="font-medium text-ink">Chọn một nút để xem bằng chứng</p>
            <p className="mt-1.5 text-[13px] text-ink-3">
              Đường liền: dự án có sử dụng kỹ năng (đậm hơn khi bạn trực tiếp đóng góp). Đường chấm: kỹ năng tự khai báo.
              Màu ở mỗi kỹ năng thể hiện mức độ bằng chứng, không phải mức độ thành thạo.
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}

function useEvidence(skillId: number | null, evidence?: Record<number, Evidence[]>, handle?: string) {
  const local = skillId !== null && evidence ? evidence[skillId] : undefined;
  const { data } = useSWR<{ evidence: Evidence[] }>(skillId !== null && !local && handle ? `/api/users/${handle}/skills/${skillId}/evidence` : null);
  return local ?? data?.evidence;
}

function Detail({ node, graph, evidence, handle, onClose }: { node: GraphNode; graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string; onClose: () => void }) {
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
