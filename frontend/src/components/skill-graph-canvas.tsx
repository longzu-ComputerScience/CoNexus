"use client";

import "@xyflow/react/dist/style.css";

import { Background, Controls, type Edge, Handle, type Node, type NodeProps, Position, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import type { ReactFlowInstance } from "@xyflow/react";
import clsx from "clsx";
import { Folder, FolderGit2, Maximize, Minus, Plus, Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";

import { DOMAIN_LABEL, SUPPORT_LABEL } from "@/lib/format";
import type { Evidence, GraphNode, SkillGraph as Graph } from "@/lib/types";
import { Detail, EV_VAR, GraphHint, reveal, useMedia } from "./skill-graph";
import { heightFor, INITIAL_SKILLS, layout, neighbours, visibleGraph } from "./skill-graph-layout";
import { Avatar } from "./ui";

type Data = { g: GraphNode; active: boolean };

// Three kinds of card, told apart by shape as well as content at the default zoom: the profile is a round pill with
// the person's initials; a project is a grey card with a thick border, a graphite folder block and the label "Dự án";
// a skill is a white card with its evidence colour as a bar and its evidence level in words. The chosen card gets a
// focus ring and its edges are drawn in brand teal; every other card keeps its full text and colour.
const ACTIVE = "ring-[3px] ring-[var(--focus)] ring-offset-2 ring-offset-[var(--surface)] shadow-pop";

function StudentNode({ data }: NodeProps<Node<Data>>) {
  return (
    <div className={clsx("flex items-center gap-2 rounded-full border-2 border-[var(--brand)] bg-surface py-1 pl-1 pr-4 text-sm font-semibold text-ink", data.active && ACTIVE)}>
      <Avatar name={data.g.label} size={30} />
      {data.g.label}
      <Handle type="source" position={Position.Right} className="!border-0 !bg-transparent" />
    </div>
  );
}

function ProjectNode({ data }: NodeProps<Node<Data>>) {
  return (
    <div className={clsx("flex w-[220px] items-stretch overflow-hidden rounded-lg border-2 border-ink-3 bg-surface-3 text-[13px]", data.active && ACTIVE)}>
      <Handle type="target" position={Position.Left} className="!border-0 !bg-transparent" />
      <span aria-hidden className="grid w-9 shrink-0 place-items-center bg-ink text-paper">
        {data.g.source === "github" ? <FolderGit2 className="size-[18px]" /> : <Folder className="size-[18px]" />}
      </span>
      <span className="min-w-0 flex-1 px-2 py-1">
        <span className="block truncate text-[11px] font-semibold tracking-wide text-ink-2 uppercase">Dự án{data.g.source === "github" ? " · GitHub" : ""}{data.g.role ? <span className="font-normal tracking-normal normal-case"> · {data.g.role}</span> : null}</span>
        <span className="block truncate font-semibold text-ink">{data.g.label}</span>
      </span>
      <Handle type="source" position={Position.Right} className="!border-0 !bg-transparent" />
    </div>
  );
}

function SkillNode({ data }: NodeProps<Node<Data>>) {
  const support = data.g.support ?? "self_reported";
  return (
    <div className={clsx("flex w-[210px] items-center gap-2 rounded-md border border-line bg-surface py-1.5 pl-1.5 pr-2.5 text-[13px]", data.active && ACTIVE)}>
      <Handle type="target" position={Position.Left} className="!border-0 !bg-transparent" />
      <span aria-hidden className="h-7 w-2 shrink-0 rounded-full" style={{ background: EV_VAR[support] }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">{data.g.label_vi ?? data.g.label}</span>
        <span className="block truncate text-[11px] text-ink-2">{SUPPORT_LABEL[support]}{data.g.evidence_count ? <span className="text-ink-3"> · {data.g.evidence_count} bằng chứng</span> : null}</span>
      </span>
      <Handle type="source" position={Position.Right} className="!border-0 !bg-transparent" />
    </div>
  );
}

function GroupNode({ data }: NodeProps<Node<Data>>) {
  return (
    <div className={clsx("rounded-full border border-dashed border-line-strong px-3 py-1 text-[12px] font-medium text-ink-2", data.active && ACTIVE)}>
      <Handle type="target" position={Position.Left} className="!border-0 !bg-transparent" />
      {data.g.label_vi ?? data.g.label}
    </div>
  );
}

const nodeTypes = { student: StudentNode, project: ProjectNode, skill: SkillNode, skill_group: GroupNode };

/**
 * `sheet`: the phone's full-screen view. It fills the screen, dragging pans the graph, and the evidence of the chosen
 * card opens in a panel at the bottom of the screen. Otherwise the graph sits in the page: the wheel and a finger
 * scroll the page (zoom with the + / − buttons or a pinch), and the evidence opens beside it (or under it on a
 * narrow screen, scrolled into view).
 */
function Canvas({ graph, evidence, handle, sheet = false }: { graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string; sheet?: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [domain, setDomain] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");
  const flow = useReactFlow();
  const touch = useMedia("(pointer: coarse)");
  const wide = useMedia("(min-width: 1024px)");
  const aside = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);

  const domains = useMemo(() => [...new Set(graph.nodes.filter((n) => n.type === "skill").map((n) => n.domain!))], [graph]);
  const visible = useMemo(() => visibleGraph(graph, domain, showAll), [graph, domain, showAll]);

  const pos = useMemo(() => layout(visible.nodes, visible.edges), [visible]);
  const canvasHeight = heightFor(pos);
  const focus = selected ? neighbours(selected, visible.edges) : null;
  // The smallest zoom at which cards are drawn: labels stay readable, and on the phone a project and the skill
  // column fit side by side.
  const floor = sheet ? 0.75 : 0.6;
  const nodes: Node<Data>[] = visible.nodes.map((g) => ({
    id: g.id, type: g.type, position: pos[g.id] ?? { x: 0, y: 0 },
    data: { g, active: g.id === selected },
    draggable: false, connectable: false,
    ariaLabel: `${g.type === "project" ? "Dự án " : g.type === "student" ? "Hồ sơ " : ""}${g.label_vi ?? g.label}${g.support ? `, ${SUPPORT_LABEL[g.support]}` : ""}`,
  }));
  const edges: Edge[] = visible.edges.map((e) => {
    const on = !focus || (focus.has(e.source) && focus.has(e.target) && (e.source === selected || e.target === selected));
    const strong = e.support === "used" || e.support === "demonstrated";
    const lit = on && Boolean(focus);
    return {
      id: e.id, source: e.source, target: e.target, type: "default", focusable: false,
      zIndex: lit ? 1 : 0,
      style: {
        stroke: lit ? "var(--brand)" : "var(--line-strong)",
        strokeWidth: lit ? 2.5 : e.type === "uses" ? (strong ? 2 : 1.25) : 1,
        strokeDasharray: e.type === "claims" ? "3 4" : e.type === "specializes" ? "2 3" : undefined,
        opacity: on ? 1 : 0.2,
      },
    };
  });

  function choose(id: string | null) {
    setSelected(id === selected ? null : id);
  }

  // The evidence of what was just chosen: beside the graph on a wide screen; under it on a narrower one, where it is
  // brought into view; in the bottom panel of the phone view, where the chosen card is centred above it.
  useEffect(() => {
    if (!selected) return;
    if (sheet) {
      // The bottom panel grows when the evidence replaces the hint, and the graph area shrinks with it: centre once
      // React Flow has measured the new size, or the card lands near the panel's edge. A chosen skill or project is
      // shown with the project and skill columns side by side (x 240-730 at the zoom floor fits 390 px), and
      // vertically between the skill and its nearest project, so what links them stays on screen.
      const p = pos[selected];
      if (!p) return;
      const kind = graph.nodes.find((n) => n.id === selected)?.type;
      const t = window.setTimeout(() => {
        if (kind !== "skill" && kind !== "project") {
          flow.setCenter(p.x + 105, p.y + 18, { zoom: Math.max(flow.getZoom(), 0.8), duration: 200 });
          return;
        }
        const zoom = floor;
        const tall = (box.current?.clientHeight ?? 400) / zoom;
        const linked = kind === "skill"
          ? visible.edges.filter((e) => e.type === "uses" && e.target === selected && pos[e.source]).map((e) => pos[e.source].y)
          : [];
        const near = linked.sort((a, b) => Math.abs(a - p.y) - Math.abs(b - p.y))[0];
        const y = near !== undefined && Math.abs(near - p.y) < tall * 0.7 ? (near + p.y) / 2 : p.y;
        flow.setCenter(485, y + 22, { zoom, duration: 200 });
      }, 120);
      return () => window.clearTimeout(t);
    } else if (!wide) {
      requestAnimationFrame(() => reveal(aside.current));
    }
    // Only when the choice changes, not when the layout around it does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  // The first view. A graph that fits at a readable size is fitted. A larger one is shown at the smallest readable
  // zoom from its top, where the strongest skills are (each column is sorted strongest first), rather than from its
  // middle; on the phone from the project column, so projects and skills share the screen. Filters re-place it.
  function place(inst: Pick<ReactFlowInstance<Node<Data>, Edge>, "fitView" | "setViewport">) {
    const el = box.current;
    const pts = Object.values(pos);
    if (!el || pts.length === 0) return;
    const right = Math.max(...pts.map((p) => p.x)) + 230;
    const bottom = Math.max(...pts.map((p) => p.y)) + 52;
    const fit = Math.min(1, (el.clientWidth * 0.92) / right, (el.clientHeight * 0.92) / bottom);
    if (fit >= floor) {
      void inst.fitView({ padding: 0.08, maxZoom: 1 });
      return;
    }
    const wide = right * floor <= el.clientWidth;
    void inst.setViewport({ x: wide ? (el.clientWidth - right * floor) / 2 : -230 * floor + 8, y: 16, zoom: floor });
  }
  const placed = useRef(false);
  useEffect(() => {
    if (!placed.current) return;
    const t = window.setTimeout(() => place(flow), 30);
    return () => window.clearTimeout(t);
    // Re-place when the visible part of the graph changes (a domain filter, "Hiện thêm").
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  function jump(q: string) {
    setQuery(q);
    const hit = visible.nodes.find((n) => (n.label_vi ?? n.label).toLowerCase().includes(q.toLowerCase()));
    if (q && hit) {
      setSelected(hit.id);
      const p = pos[hit.id];
      flow.setCenter(p.x + 100, p.y + 18, { zoom: 1.1, duration: 300 });
    }
  }

  // Cards take focus with Tab (React Flow); Enter or Space opens the evidence, as a click does.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = (e.target as HTMLElement).closest<HTMLElement>(".react-flow__node");
    const id = card?.dataset.id;
    if (!id) return;
    e.preventDefault();
    choose(id);
  }

  const sel = selected ? graph.nodes.find((n) => n.id === selected) : null;
  const toolbar = (
    <div className={clsx("flex items-center gap-2 border-b border-line p-2", sheet ? "overflow-x-auto bg-surface" : "flex-wrap")}>
      <div className="relative shrink-0">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
        <input value={query} onChange={(e) => jump(e.target.value)} placeholder="Tìm trong đồ thị" aria-label="Tìm trong đồ thị" className="h-9 w-44 rounded-md border border-line bg-surface pl-7 pr-2 text-[13px] focus:border-brand focus:outline-none" />
      </div>
      <button onClick={() => setDomain(null)} aria-pressed={!domain} className={clsx("h-9 shrink-0 rounded-full px-3 text-[12px] whitespace-nowrap", !domain ? "bg-brand-soft font-medium text-brand-ink" : "text-ink-2 hover:bg-surface-2")}>Tất cả</button>
      {domains.map((d) => (
        <button key={d} onClick={() => setDomain(d === domain ? null : d)} aria-pressed={d === domain} className={clsx("h-9 shrink-0 rounded-full px-3 text-[12px] whitespace-nowrap", d === domain ? "bg-brand-soft font-medium text-brand-ink" : "text-ink-2 hover:bg-surface-2")}>{DOMAIN_LABEL[d] ?? d}</button>
      ))}
    </div>
  );
  const more = visible.hidden > 0 && (
    <p className="border-t border-line bg-surface px-3 py-2 text-[13px] text-ink-3">
      Đang hiện {INITIAL_SKILLS} kỹ năng có bằng chứng mạnh nhất.{" "}
      <button className="link" onClick={() => setShowAll(true)}>Hiện thêm {visible.hidden} kỹ năng</button>
    </p>
  );
  const canvas = (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodeClick={(_, n) => choose(n.id)}
      onPaneClick={() => setSelected(null)}
      nodesDraggable={false}
      nodesConnectable={false}
      edgesFocusable={false}
      // In the page, the graph never holds on to scrolling: a finger scrolls the page (on touch screens) and so does
      // the wheel. The full-screen phone view has nothing behind it to scroll, so there a finger pans the graph.
      panOnDrag={sheet || !touch}
      zoomOnScroll={false}
      preventScrolling={sheet}
      zoomOnPinch
      zoomOnDoubleClick={false}
      onInit={(inst) => {
        place(inst);
        placed.current = true;
      }}
      minZoom={0.3}
      maxZoom={1.6}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={24} size={1} color="var(--line)" />
      {!sheet && <Controls showInteractive={false} position="bottom-left" />}
    </ReactFlow>
  );

  if (sheet) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {toolbar}
        <div ref={box} className="min-h-0 flex-1" onKeyDown={onKeyDown} aria-label="Đồ thị kỹ năng: hồ sơ, dự án và kỹ năng có bằng chứng" role="figure">{canvas}</div>
        {/* The zoom buttons sit under the graph here, not over it: at 390 px the project column reaches the left edge,
            where React Flow's controls would cover the project card. */}
        <div className="flex items-center gap-2 border-t border-line bg-surface px-3 py-1.5">
          <p className="min-w-0 flex-1 text-[13px] text-ink-3">
            {visible.hidden > 0 && (
              <>
                Đang hiện {INITIAL_SKILLS} kỹ năng có bằng chứng mạnh nhất.{" "}
                <button className="link" onClick={() => setShowAll(true)}>Hiện thêm {visible.hidden} kỹ năng</button>
              </>
            )}
          </p>
          <div role="group" aria-label="Thu phóng đồ thị" className="flex shrink-0 gap-1">
            {[
              { label: "Phóng to", Icon: Plus, run: () => void flow.zoomIn({ duration: 150 }) },
              { label: "Thu nhỏ", Icon: Minus, run: () => void flow.zoomOut({ duration: 150 }) },
              { label: "Vừa khung", Icon: Maximize, run: () => void flow.fitView({ padding: 0.08, maxZoom: 1, duration: 150 }) },
            ].map(({ label, Icon, run }) => (
              <button key={label} type="button" onClick={run} aria-label={label} title={label} className="grid size-9 place-items-center rounded-md border border-line bg-surface text-ink-2 hover:bg-surface-2">
                <Icon aria-hidden className="size-4" />
              </button>
            ))}
          </div>
        </div>
        <aside className="max-h-[45%] shrink-0 overflow-y-auto overscroll-contain border-t border-line bg-surface px-4 py-3 shadow-pop" aria-live="polite">
          {sel ? <Detail node={sel} graph={graph} evidence={evidence} handle={handle} onClose={() => setSelected(null)} /> : <GraphHint touch />}
        </aside>
      </div>
    );
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <div className="overflow-hidden rounded-lg border border-line bg-surface">
        {toolbar}
        <div ref={box} style={{ height: canvasHeight }} onKeyDown={onKeyDown} aria-label="Đồ thị kỹ năng: hồ sơ, dự án và kỹ năng có bằng chứng" role="figure">{canvas}</div>
        {more}
      </div>
      <aside ref={aside} className="scroll-mt-20 rounded-lg border border-line bg-surface p-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-auto" aria-live="polite">
        {sel ? <Detail node={sel} graph={graph} evidence={evidence} handle={handle} onClose={() => setSelected(null)} /> : <GraphHint touch={touch} />}
      </aside>
    </div>
  );
}

export function GraphCanvas(props: { graph: Graph; evidence?: Record<number, Evidence[]>; handle?: string; sheet?: boolean }) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
