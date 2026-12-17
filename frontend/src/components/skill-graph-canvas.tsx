"use client";

import "@xyflow/react/dist/style.css";

import { BaseEdge, type Edge, type EdgeProps, getBezierPath, Handle, type Node, type NodeProps, Position, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import clsx from "clsx";
import { FileCode2, FolderGit2, Maximize, Minus, Plus, Search } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, memo, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";

import { domainLook } from "@/lib/domain";
import { SUPPORT_LABEL } from "@/lib/format";
import { useMedia } from "@/lib/use-media";
import type { GraphNode, SkillGraph as Graph } from "@/lib/types";
import { type Ask, askable } from "./assistant/ask";
import { Detail, type DetailProps, HowToRead, reveal, SkillDot } from "./skill-graph";
import { heightFor, hubId, INITIAL_SKILLS, type Placed, related, scene, type Tie, variantFor } from "./skill-graph-layout";
import { initials, tintOf } from "./ui";

type State = "idle" | "chosen" | "near" | "far";
type Data = { p: Placed; state: State; order: number; ask: Ask | null };
type N = Node<Data>;

const SIDES = [["left", Position.Left], ["right", Position.Right], ["top", Position.Top], ["bottom", Position.Bottom]] as const;
/** Both ends of every side, so a tie leaves and arrives where the layout says. Nothing is drawn. */
function Ports({ hub, me }: { hub?: boolean; me?: boolean }) {
  return SIDES.flatMap(([id, position]) => (["source", "target"] as const).map((type) => (
    <Handle key={id + type} id={`${type}-${id}`} type={type} position={position} isConnectable={false}
      // Ties meet at the disc, not at the edge of the box that also holds the name.
      style={hub ? (id === "left" || id === "right" ? { top: 22, [id]: 26 } : undefined) : me && (id === "left" || id === "right") ? { top: 40, [id]: "calc(50% - 36px)" } : undefined}
      className="!pointer-events-none !size-px !min-h-0 !min-w-0 !border-0 !bg-transparent" />
  )));
}

const enter = (order: number) => ({ "--order": Math.min(order, 24) }) as CSSProperties;

const StudentNode = memo(function StudentNode({ data }: NodeProps<N>) {
  const name = data.p.node.label;
  return (
    <div className="graph-in flex h-full flex-col items-center justify-center text-center" style={{ ...enter(0), "--dom": tintOf(name) } as CSSProperties}>
      <span className={clsx("graph-me grid size-16 place-items-center rounded-full text-[20px] font-semibold", data.state === "chosen" && "is-chosen")}>{initials(name)}</span>
      <span className="mt-1.5 line-clamp-1 max-w-full rounded bg-surface px-1.5 text-[14px] font-semibold leading-5 text-ink">{name}</span>
      <Ports me />
    </div>
  );
});

const ProjectNode = memo(function ProjectNode({ data }: NodeProps<N>) {
  const Icon = data.p.node.source === "github" ? FolderGit2 : FileCode2;
  return (
    <div {...(data.ask && askable(data.ask))} className={clsx("graph-in graph-project flex h-full items-center gap-2.5 rounded-[14px] pl-1.5 pr-3", data.state === "chosen" && "is-chosen")} style={enter(data.order)}>
      <span className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-white/14"><Icon aria-hidden className="size-[17px]" /></span>
      <span className="line-clamp-2 min-w-0 break-words text-[12.5px] font-medium leading-[15px]">{data.p.node.label}</span>
      <Ports />
    </div>
  );
});

const HubNode = memo(function HubNode({ data }: NodeProps<N>) {
  const { label, color, Icon } = domainLook(data.p.node.domain);
  return (
    <div {...(data.ask && askable(data.ask))} className="graph-in flex h-full flex-col items-center" style={{ ...enter(data.order), "--dom": color } as CSSProperties}>
      <span className={clsx("graph-hub grid size-11 shrink-0 place-items-center rounded-full", data.state === "chosen" && "is-chosen")}><Icon aria-hidden className="size-5" /></span>
      <span className="mt-1 whitespace-nowrap rounded bg-surface px-1 text-[12.5px] font-semibold leading-4 text-ink">{label}</span>
      <Ports hub />
    </div>
  );
});

const SkillNode = memo(function SkillNode({ data }: NodeProps<N>) {
  const { node, side } = data.p;
  const name = node.label_vi ?? node.label;
  return (
    <div {...(data.ask && askable(data.ask))} title={name} className={clsx("graph-in graph-skill flex h-full w-fit max-w-full items-center gap-2 rounded-full px-1.5", side === "left" && "ml-auto flex-row-reverse", data.state === "chosen" && "is-chosen")}
      style={{ ...enter(data.order), "--dom": domainLook(node.domain).color } as CSSProperties}>
      <span className="grid size-4 shrink-0 place-items-center"><SkillDot support={node.support} count={node.evidence_count} /></span>
      <span className="truncate text-[13px] font-medium text-ink">{name}</span>
      <Ports />
    </div>
  );
});

type E = Edge<{ tie: Tie; state: "idle" | "lit" | "far" }>;
const TieEdge = memo(function TieEdge(props: EdgeProps<E>) {
  const { tie, state } = props.data!;
  const [path] = getBezierPath({ ...props, curvature: tie.kind === "holds" ? 0.45 : 0.32 });
  return <BaseEdge path={path} pathLength={1} interactionWidth={0} className={clsx("graph-tie", `is-${tie.kind}`, state === "lit" && "is-lit", state === "far" && "is-far")}
    style={{ "--dom": tie.domain ? domainLook(tie.domain).color : "var(--ink-3)", "--tie": `${1.25 + Math.min(tie.weight - 1, 5) * 0.55}px` } as CSSProperties} />;
});

const nodeTypes = { student: StudentNode, project: ProjectNode, skill: SkillNode, skill_group: HubNode };
const edgeTypes = { tie: TieEdge };
const PANEL = 340; // the detail card over the canvas, with its margin

function nameOf(n: GraphNode) {
  return n.type === "skill_group" ? domainLook(n.domain).label : (n.label_vi ?? n.label);
}

/** What the assistant can say about a part of the map, from the map itself. */
function says(n: GraphNode, graph: Graph): Ask | null {
  const name = nameOf(n);
  const list = (names: string[], most = 4) => names.slice(0, most).join(", ") + (names.length > most ? ` và ${names.length - most} mục khác` : "");
  const other = (id: string) => graph.nodes.find((x) => x.id === id);
  const linked = (type: GraphNode["type"]) => [...new Set(graph.edges.flatMap((e) => {
    const x = e.source === n.id ? other(e.target) : e.target === n.id ? other(e.source) : undefined;
    return x?.type === type ? [nameOf(x)] : [];
  }))];
  if (n.type === "skill") {
    const projects = linked("project");
    const weak = n.support === "self_reported" || n.support === "mentioned";
    return {
      kind: "note", title: name, question: `Tìm cuộc thi còn hạn cần kỹ năng ${name}`,
      lines: [
        [n.support && SUPPORT_LABEL[n.support], n.evidence_count ? `${n.evidence_count} bằng chứng` : ""].filter(Boolean).join(" · "),
        projects.length ? `Dùng trong ${list(projects)}.` : "Chưa gắn với dự án nào.",
        weak && !projects.length ? "Thêm một dự án có dùng kỹ năng này thì người khác dễ tin hơn." : "",
      ].filter(Boolean),
    };
  }
  if (n.type === "project") {
    const skills = linked("skill");
    return { kind: "note", title: name, question: "Hồ sơ của mình nên bổ sung gì?", about: "profile", lines: [n.description ?? "", skills.length ? `Cho thấy ${skills.length} kỹ năng: ${list(skills, 6)}.` : "Chưa ghi kỹ năng nào dùng trong dự án này."].filter(Boolean) };
  }
  if (n.type === "skill_group") {
    const of = graph.nodes.filter((x) => x.type === "skill" && x.domain === n.domain);
    const strong = of.filter((x) => x.support === "used" || x.support === "demonstrated").map(nameOf);
    return { kind: "note", title: name, question: "Hồ sơ của mình nên bổ sung gì?", about: "profile", lines: [`${of.length} kỹ năng trong hồ sơ của bạn.`, strong.length ? `Có bằng chứng tốt nhất: ${list(strong)}.` : "Chưa kỹ năng nào có bằng chứng từ dự án bạn tự làm."] };
  }
  return null;
}

/**
 * `sheet`: the phone's full-screen view. It fills the screen, dragging pans the graph, and what was chosen opens in a
 * panel at the bottom. Otherwise the graph sits in the page: the wheel and a finger scroll the page (zoom with the
 * buttons or a pinch), and the details open as a card over the free side of the canvas, so nothing on the page moves.
 */
type CanvasProps = { graph: Graph; sheet?: boolean; dismissDetail?: Ref<() => boolean> } & DetailProps;

function Canvas({ graph, width, sheet = false, dismissDetail, ...detail }: CanvasProps & { width: number }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [domain, setDomain] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");
  const flow = useReactFlow();
  const touch = useMedia("(pointer: coarse)");
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const aside = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);

  const view = useMemo(() => scene(graph, domain, showAll, sheet ? "stack" : variantFor(width)), [graph, domain, showAll, sheet, width]);
  const at = useMemo(() => new Map(view.items.map((i) => [i.id, i])), [view]);
  // A filter or refresh can remove the selection. Never dim an entire graph.
  const sel = selected ? at.get(selected) : undefined;
  const overlay = !sheet && width >= 860;
  const focus = useMemo(() => (sel ? related(sel.id, graph, view) : null), [sel, graph, view]);
  // The details cover the side that says least about the choice: the far side for a skill or a field, and for a
  // project the side where it has fewer skills (the card names those anyway).
  const panelLeft = useMemo(() => {
    if (!sel || !focus || sel.kind === "student") return false;
    if (sel.kind !== "project") return sel.side === "right" && view.width > 700;
    const lit = view.items.filter((i) => i.kind === "skill" && focus.nodes.has(i.id));
    return lit.filter((i) => i.side === "left").length < lit.filter((i) => i.side === "right").length;
  }, [sel, focus, view]);
  const hint = useMemo(() => (!sel && hovered && at.has(hovered) ? related(hovered, graph, view) : null), [sel, hovered, at, graph, view]);

  const nodes = useMemo<N[]>(() => view.items.map((p, order) => {
    const state: State = !focus ? "idle" : p.id === sel!.id ? "chosen" : focus.nodes.has(p.id) ? "near" : "far";
    const what = { project: "Dự án ", student: "Hồ sơ ", skill_group: "Lĩnh vực ", skill: "" }[p.kind];
    return {
      id: p.id, type: p.kind, position: { x: p.x, y: p.y }, width: p.w, height: p.h, style: { width: p.w, height: p.h },
      data: { p, state, order, ask: says(p.node, graph) },
      className: state === "far" ? "opacity-35 hover:opacity-100 focus-visible:opacity-100" : undefined,
      ariaRole: "button", domAttributes: { "aria-pressed": p.id === selected },
      draggable: false, connectable: false, zIndex: p.kind === "student" ? 2 : 1,
      ariaLabel: `${what}${nameOf(p.node)}${p.kind === "skill" && p.node.support ? `, ${SUPPORT_LABEL[p.node.support]}` : ""}`,
    };
  }), [view, focus, sel, selected, graph]);
  const edges = useMemo<E[]>(() => view.ties.map((tie) => ({
    id: tie.id, source: tie.source, target: tie.target, type: "tie", focusable: false, selectable: false,
    sourceHandle: `source-${tie.from}`, targetHandle: `target-${tie.to}`,
    data: { tie, state: focus ? (focus.ties.has(tie.id) ? "lit" as const : "far" as const) : hint?.ties.has(tie.id) ? "lit" as const : "idle" as const },
  })), [view, focus, hint]);

  const ms = (t: number) => (still ? 0 : t);
  /** Brings a part of the drawing into the middle of the free area; small parts are not blown up. */
  function frame(ids: Iterable<string> | null, duration: number, room: { left: number; right: number } = { left: 0, right: 0 }) {
    const el = box.current;
    if (!el) return;
    const parts = ids ? [...ids].map((i) => at.get(i)).filter((i) => i !== undefined) : view.items;
    if (!parts.length) return;
    const x0 = Math.min(...parts.map((p) => p.x)), x1 = Math.max(...parts.map((p) => p.x + p.w));
    const y0 = Math.min(...parts.map((p) => p.y)), y1 = Math.max(...parts.map((p) => p.y + p.h));
    const W = el.clientWidth - room.left - room.right, H = el.clientHeight;
    const fit = Math.min(1, (W - 32) / (x1 - x0), (H - 40) / (y1 - y0));
    const zoom = Math.max(fit, sheet ? 0.85 : 0.6);
    const tall = (y1 - y0) * zoom > H - 24;
    const y = tall && sheet && !ids ? 20 - y0 * zoom : H / 2 - ((y0 + y1) / 2) * zoom;
    void flow.setViewport({ x: room.left + W / 2 - ((x0 + x1) / 2) * zoom, y, zoom }, { duration: ms(duration) });
  }

  const ready = useRef(false);
  useEffect(() => {
    if (!ready.current) return;
    if (aside.current) aside.current.scrollTop = 0;
    const t = window.setTimeout(() => {
      if (!sel || !focus) return frame(null, 380);
      if (sheet) {
        const p = sel;
        const el = box.current!;
        // Only the part that matters fits above the panel: the chosen item, with what is nearest to it.
        void flow.setCenter(view.width / 2, p.y + p.h / 2, { zoom: Math.min(1, (el.clientWidth - 16) / view.width), duration: ms(260) });
        return;
      }
      if (overlay && sel.kind !== "student") frame([...focus.nodes].filter((id) => {
        const i = at.get(id)!;
        return i.kind === "student" || i.kind === "project" || i.side !== (panelLeft ? "left" : "right");
      }), 380, panelLeft ? { left: PANEL, right: 0 } : { left: 0, right: PANEL });
      else if (!overlay) reveal(aside.current);
    }, sheet ? 120 : 0);
    return () => window.clearTimeout(t);
    // When the choice or the visible part of the graph changes, not on every redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, view]);

  const choose = (id: string | null) => {
    setHovered(null);
    setSelected(id === selected ? null : id);
  };
  function closeDetail() {
    if (!sel) return false;
    setSelected(null);
    box.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(sel.id)}"]`)?.focus({ preventScroll: true });
    return true;
  }
  useImperativeHandle(dismissDetail, () => closeDetail);
  function jump(q: string) {
    setQuery(q);
    const t = q.trim().toLowerCase();
    const names = (i: Placed) => [nameOf(i.node), i.node.label].map((n) => n.toLowerCase());
    const hit = t && (view.items.find((i) => names(i).some((n) => n.startsWith(t))) ?? view.items.find((i) => names(i).some((n) => n.includes(t))));
    setSelected(hit ? hit.id : null);
  }
  // Nodes take focus with Tab (React Flow); Enter or Space opens the details, as a click does.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape" && !sheet && closeDetail()) {
      e.preventDefault();
      return;
    }
    if (e.key !== "Enter" && e.key !== " ") return;
    const id = (e.target as HTMLElement).closest<HTMLElement>(".react-flow__node")?.dataset.id;
    if (!id) return;
    e.preventDefault();
    choose(id);
  }

  const missed = query.trim() && !sel;
  const total = view.items.filter((i) => i.kind === "skill").length + view.hidden;
  const toolbar = (
    <div className="flex items-center gap-2 border-b border-line p-2">
      <div className="relative min-w-0 max-sm:flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
        <input value={query} onChange={(e) => jump(e.target.value)} placeholder="Tìm kỹ năng, dự án" aria-label="Tìm trong đồ thị" className="h-9 w-56 rounded-md border border-line bg-surface pl-8 pr-2 text-sm focus:border-brand focus:outline-none max-sm:w-full" />
      </div>
      {missed && <span role="status" className="text-[13px] text-ink-3">Không thấy</span>}
      {domain && (
        <button type="button" onClick={() => { setDomain(null); setSelected(null); }} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-surface-2 px-3 text-[13px] font-medium text-ink hover:bg-surface-3">
          {domainLook(domain).label} <span aria-hidden>×</span><span className="sr-only">, bỏ lọc</span>
        </button>
      )}
      <div className="ml-auto shrink-0"><HowToRead /></div>
    </div>
  );
  const only = (d: string) => {
    setQuery("");
    setDomain(d === domain ? null : d);
    setSelected(d === domain ? null : hubId(d));
  };
  const body = sel && <Detail key={sel.id} node={sel.node} graph={graph} onClose={closeDetail} onSelect={(id) => at.has(id) && setSelected(id)} onlyDomain={domain} onOnly={only} {...detail} />;
  const zoomButton = "grid size-9 place-items-center text-ink-2 hover:bg-surface-2 hover:text-ink";
  const zooms = (
    <>
      <button type="button" onClick={() => void flow.zoomIn({ duration: ms(150) })} aria-label="Phóng to" title="Phóng to" className={zoomButton}><Plus aria-hidden className="size-4" /></button>
      <button type="button" onClick={() => void flow.zoomOut({ duration: ms(150) })} aria-label="Thu nhỏ" title="Thu nhỏ" className={zoomButton}><Minus aria-hidden className="size-4" /></button>
      <button type="button" onClick={() => frame(null, 260)} aria-label="Xem toàn bộ" title="Xem toàn bộ" className={zoomButton}><Maximize aria-hidden className="size-4" /></button>
    </>
  );
  const more = view.hidden > 0 && (
    <button type="button" className="link text-[13px]" onClick={() => setShowAll(true)}>Đang hiện {INITIAL_SKILLS}/{total} kỹ năng. Hiện tất cả</button>
  );
  const canvas = (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      onNodeClick={(_, n) => choose(n.id)}
      onNodeMouseEnter={(_, n) => !touch && setHovered(n.id)}
      onNodeMouseLeave={() => setHovered(null)}
      onPaneClick={() => setSelected(null)}
      nodesDraggable={false} nodesConnectable={false} edgesFocusable={false} elevateEdgesOnSelect={false}
      // In the page, the graph never holds on to scrolling: a finger scrolls the page (on touch screens) and so does
      // the wheel. The full-screen phone view has nothing behind it to scroll, so there a finger pans the graph.
      panOnDrag={sheet || !touch} zoomOnScroll={false} preventScrolling={sheet} zoomOnPinch zoomOnDoubleClick={false}
      onInit={() => { ready.current = true; frame(null, 0); }}
      minZoom={0.35} maxZoom={1.8} proOptions={{ hideAttribution: true }}
    />
  );
  const figure = { role: "figure", "aria-label": "Đồ thị kỹ năng: hồ sơ, dự án và kỹ năng theo lĩnh vực" } as const;

  if (sheet) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
        <div className="bg-surface">{toolbar}</div>
        <div ref={box} className="relative min-h-0 flex-1" {...figure}>{canvas}</div>
        <div className="flex items-center gap-2 border-t border-line bg-surface px-3 py-1">
          <p className="min-w-0 flex-1 text-[13px] text-ink-3">{more || (!sel && "Chạm vào một mục để xem chi tiết")}</p>
          <div role="group" aria-label="Thu phóng đồ thị" className="flex shrink-0">{zooms}</div>
        </div>
        {body && <aside ref={aside} className="max-h-[48%] shrink-0 overflow-y-auto overscroll-contain border-t border-line bg-surface px-4 py-3 shadow-pop sheet" aria-live="polite">{body}</aside>}
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface" onKeyDown={onKeyDown}>
      {toolbar}
      <div className="relative">
        <div ref={box} style={{ height: heightFor(view) }} {...figure}>{canvas}</div>
        <div role="group" aria-label="Thu phóng đồ thị" className={clsx("absolute bottom-3 z-10 flex overflow-hidden rounded-md border border-line bg-surface", overlay && sel && panelLeft ? "right-3" : "left-3")}>{zooms}</div>
        {more && <div className={clsx("absolute bottom-4 z-10", overlay && sel && panelLeft ? "right-36" : "left-36")}>{more}</div>}
        {overlay && body && (
          <aside ref={aside} data-side={panelLeft ? "left" : "right"} className={clsx("graph-card absolute bottom-3 top-3 z-20 flex w-[320px] flex-col justify-start", panelLeft ? "left-3" : "right-3", "pointer-events-none")} aria-live="polite">
            <div className="pointer-events-auto max-h-full overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-4 shadow-pop">{body}</div>
          </aside>
        )}
      </div>
      {!overlay && body && <aside ref={aside} className="scroll-mt-20 border-t border-line p-4 animate-in" aria-live="polite">{body}</aside>}
    </div>
  );
}

export function GraphCanvas(props: CanvasProps) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = host.current!;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={host} className={clsx("min-w-0", props.sheet && "flex min-h-0 flex-1 flex-col")}>
      {width > 0 && <ReactFlowProvider><Canvas {...props} width={width} /></ReactFlowProvider>}
    </div>
  );
}
