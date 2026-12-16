import { SUPPORT_RANK } from "@/lib/format";
import type { GraphEdge, GraphNode, SkillGraph as Graph } from "@/lib/types";

/** Pure layout of the skill graph, without React Flow, so the page can size the canvas before its code arrives. */

export const INITIAL_SKILLS = 24;
/** Toolbar above the canvas (search and domain filters, one row of 36 px controls). */
export const TOOLBAR_HEIGHT = 53;

export function visibleGraph(graph: Graph, domain: string | null, showAll: boolean) {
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
}

export function layout(nodes: GraphNode[], edges: GraphEdge[]) {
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
  // Different taxonomy parents may share exactly the same centre.
  last = -Infinity;
  const centres = groups.map((g) => {
    const ys = edges.filter((e) => e.target === g.id && pos[e.source]).map((e) => pos[e.source].y);
    return { id: g.id, y: ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0 };
  });
  for (const g of centres.sort((a, b) => a.y - b.y)) {
    last = Math.max(g.y, last + ROW);
    pos[g.id] = { x: 790, y: last };
  }
  return pos;
}

export function neighbours(id: string, edges: GraphEdge[]): Set<string> {
  const out = new Set([id]);
  for (const e of edges) {
    if (e.source === id) out.add(e.target);
    if (e.target === id) out.add(e.source);
  }
  return out;
}

/** The canvas follows the content: a short graph in a tall box is mostly empty space. A long one gets up to 720 px,
 * so that with the zoom floor of 0.6 its labels stay readable (24 skills at 560 px were drawn at 0.45). */
export function heightFor(pos: Record<string, { x: number; y: number }>): number {
  const rows = Math.max(...Object.values(pos).map((p) => p.y), 0) + 52;
  return Math.min(720, Math.max(320, rows + 96));
}

/** The height the canvas box will take for this graph as first shown (all domains, strongest skills only). */
export function initialCanvasHeight(graph: Graph): number {
  const v = visibleGraph(graph, null, false);
  return heightFor(layout(v.nodes, v.edges)) + TOOLBAR_HEIGHT;
}
