"use client";

import "@xyflow/react/dist/style.css";

import { Background, Controls, type Edge, Handle, type Node, type NodeProps, Position, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import clsx from "clsx";
import { FolderGit2, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { DOMAIN_LABEL, SUPPORT_LABEL } from "@/lib/format";
import type { Evidence, GraphNode, SkillGraph as Graph } from "@/lib/types";
import { Mark } from "./brand";
import { Detail, EV_VAR, GraphHint } from "./skill-graph";
import { heightFor, INITIAL_SKILLS, layout, neighbours, visibleGraph } from "./skill-graph-layout";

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


function Canvas({ graph, evidence, handle }: { graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [domain, setDomain] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");
  const flow = useReactFlow();

  const domains = useMemo(() => [...new Set(graph.nodes.filter((n) => n.type === "skill").map((n) => n.domain!))], [graph]);
  const visible = useMemo(() => visibleGraph(graph, domain, showAll), [graph, domain, showAll]);

  const pos = useMemo(() => layout(visible.nodes, visible.edges), [visible]);
  const canvasHeight = heightFor(pos);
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
        {sel ? <Detail node={sel} graph={graph} evidence={evidence} handle={handle} onClose={() => setSelected(null)} /> : <GraphHint />}
      </aside>
    </div>
  );
}

export function GraphCanvas(props: { graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string }) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
