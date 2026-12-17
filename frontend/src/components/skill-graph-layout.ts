import { SUPPORT_RANK } from "@/lib/format";
import type { GraphNode, SkillGraph as Graph } from "@/lib/types";

/**
 * Pure layout of the skill graph, without React Flow, so the page can size the canvas before its code arrives.
 *
 * The person sits in the middle with their projects above and below. Skills gather by field (a hub) on both sides,
 * each in a row beside its hub, so no label can run into another. A project is joined to the fields it draws on, not
 * to every single skill: the individual ties light up when something is chosen (`related`). On a phone the same parts
 * stack in one column (`stack`).
 */

export const INITIAL_SKILLS = 40;
/** Toolbar above the canvas (search, how to read the graph). */
export const TOOLBAR_HEIGHT = 53;

export type Variant = "wide" | "medium" | "stack";
export type Side = "left" | "right";
export type Placed = { id: string; kind: "student" | "project" | "skill" | "skill_group"; x: number; y: number; w: number; h: number; side: Side; node: GraphNode; count?: number };
export type Tie = { id: string; source: string; target: string; kind: "contributed" | "draws" | "claims" | "holds"; domain?: string; weight: number; from: "left" | "right" | "top" | "bottom"; to: "left" | "right" | "top" | "bottom" };
export type Scene = { items: Placed[]; ties: Tie[]; width: number; height: number; hidden: number };

const SIZE = {
  wide: { skill: 208, reach: 46, project: 196, user: 168, lane: 96, sway: 22 },
  medium: { skill: 164, reach: 34, project: 168, user: 150, lane: 62, sway: 10 },
} as const;
const ROW = 31;
const GAP = 20; // between two fields
const HUB = { w: 96, h: 70 };
const CARD = 46;
const USER_H = 104;

const rank = (n: GraphNode) => SUPPORT_RANK[n.support ?? ""] ?? 0;
export const hubId = (domain: string) => `d:${domain}`;

function pick(graph: Graph, domain: string | null, showAll: boolean) {
  const all = graph.nodes.filter((n) => n.type === "skill" && (!domain || n.domain === domain))
    .sort((a, b) => rank(b) - rank(a) || (b.evidence_count ?? 0) - (a.evidence_count ?? 0));
  const skills = showAll ? all : all.slice(0, INITIAL_SKILLS);
  return { skills, hidden: all.length - skills.length };
}

export function scene(graph: Graph, domain: string | null, showAll: boolean, variant: Variant): Scene {
  const { skills, hidden } = pick(graph, domain, showAll);
  const ids = new Set(skills.map((s) => s.id));
  const domainOf = new Map(skills.map((s) => [s.id, s.domain ?? "other"]));
  const fields = new Map<string, GraphNode[]>();
  for (const s of skills) fields.set(s.domain ?? "other", [...(fields.get(s.domain ?? "other") ?? []), s]);
  const uses = graph.edges.filter((e) => e.type === "uses" && ids.has(e.target));
  const used = new Map<string, number>();
  for (const e of uses) used.set(e.source, (used.get(e.source) ?? 0) + 1);
  const projects = graph.nodes.filter((n) => n.type === "project" && (!domain || used.has(n.id)))
    .sort((a, b) => (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0));
  const me = graph.nodes.find((n) => n.type === "student");
  const claimed = new Set(graph.edges.filter((e) => e.type === "claims" && ids.has(e.target)).map((e) => domainOf.get(e.target)!));

  const items: Placed[] = [];
  const hub = (d: string, x: number, y: number, side: Side) =>
    items.push({ id: hubId(d), kind: "skill_group", x, y, ...HUB, side, count: fields.get(d)!.length, node: { id: hubId(d), type: "skill_group", label: d, domain: d } });
  let width: number;
  let height: number;

  if (variant === "stack") {
    width = 356;
    const w = 172;
    if (me) items.push({ id: me.id, kind: "student", x: (width - 168) / 2, y: 0, w: 168, h: USER_H, side: "right", node: me });
    let y = USER_H + 26;
    projects.forEach((p, i) => items.push({ id: p.id, kind: "project", x: i % 2 ? width - w : 0, y: y + Math.floor(i / 2) * (CARD + 12), w, h: CARD, side: i % 2 ? "right" : "left", node: p }));
    y += Math.ceil(projects.length / 2) * (CARD + 12) + 22;
    for (const [d, list] of fields) {
      const h = Math.max(list.length * ROW, HUB.h);
      hub(d, 0, y + (h - HUB.h) / 2, "right");
      list.forEach((s, i) => items.push({ id: s.id, kind: "skill", x: HUB.w + 34, y: y + (h - list.length * ROW) / 2 + i * ROW, w: width - HUB.w - 34, h: ROW - 3, side: "right", node: s }));
      y += h + GAP;
    }
    height = y - GAP;
  } else {
    const S = SIZE[variant];
    // Largest fields first, each to the side that is shorter so far; a single field goes to the right.
    const sides: Record<Side, string[]> = { left: [], right: [] };
    const tall: Record<Side, number> = { left: 0, right: 0 };
    const blockH = (d: string) => Math.max(fields.get(d)!.length * ROW, HUB.h);
    for (const d of [...fields.keys()].sort((a, b) => fields.get(b)!.length - fields.get(a)!.length)) {
      const side: Side = tall.right <= tall.left ? "right" : "left";
      // The largest field stays level with the person; the others go above and below it in turn.
      if (sides[side].length % 2) sides[side].push(d);
      else sides[side].unshift(d);
      tall[side] += blockH(d) + (sides[side].length > 1 ? GAP : 0);
    }
    const wing = S.skill + S.reach + HUB.w;
    const both = sides.left.length > 0;
    const core = S.project + S.sway * 2 + S.lane * 2;
    const left = both ? wing : S.lane / 2;
    const above = Math.ceil(projects.length / 2);
    const arm = USER_H / 2 + 22 + above * (CARD + 16);
    height = Math.max(tall.left, tall.right, arm * 2 - 16, USER_H);
    width = left + core + (sides.right.length ? wing : 0) - (both ? 0 : S.lane);
    const cx = both ? left + core / 2 : S.lane / 2 + S.project / 2 + S.sway;
    const cy = height / 2;
    if (me) items.push({ id: me.id, kind: "student", x: cx - S.user / 2, y: cy - USER_H / 2, w: S.user, h: USER_H, side: "right", node: me });
    // Spread the projects over the height the fields take, but keep them near the person when there are few.
    const room = height / 2 - USER_H / 2 - 22;
    const pitch = above ? Math.min(92, Math.max(CARD + 16, room / above)) : 0;
    projects.forEach((p, i) => {
      const k = Math.floor(i / 2);
      const up = i % 2 === 0;
      const sway = (k % 2 === 0) === up ? -S.sway : S.sway;
      const y = up ? cy - USER_H / 2 - 22 - CARD - k * pitch : cy + USER_H / 2 + 22 + k * pitch;
      items.push({ id: p.id, kind: "project", x: cx + sway - S.project / 2, y, w: S.project, h: CARD, side: sway < 0 ? "left" : "right", node: p });
    });
    for (const side of ["left", "right"] as const) {
      let y = (height - tall[side]) / 2;
      const hubX = side === "left" ? S.skill + S.reach : width - S.skill - S.reach - HUB.w;
      const skillX = side === "left" ? 0 : width - S.skill;
      for (const d of sides[side]) {
        const list = fields.get(d)!;
        const h = blockH(d);
        hub(d, hubX, y + (h - HUB.h) / 2, side);
        list.forEach((s, i) => items.push({ id: s.id, kind: "skill", x: skillX, y: y + (h - list.length * ROW) / 2 + i * ROW, w: S.skill, h: ROW - 3, side, node: s }));
        y += h + GAP;
      }
    }
  }

  const at = new Map(items.map((i) => [i.id, i]));
  const ties: Tie[] = [];
  const stack = variant === "stack";
  if (me) {
    const mid = at.get(me.id)!;
    for (const p of projects) {
      const up = at.get(p.id)!.y < mid.y;
      ties.push({ id: `${me.id}>${p.id}`, source: me.id, target: p.id, kind: "contributed", weight: 1, from: up ? "top" : "bottom", to: up ? "bottom" : "top" });
    }
  }
  // In one column every project would cross every field's names; there the details name the skills instead.
  if (!stack) {
    const draws = new Map<string, { p: string; d: string; n: number }>();
    for (const e of uses) {
      const d = domainOf.get(e.target)!;
      if (!at.has(e.source)) continue;
      const key = `${e.source}>${hubId(d)}`;
      draws.set(key, { p: e.source, d, n: (draws.get(key)?.n ?? 0) + 1 });
    }
    for (const [id, { p, d, n }] of draws) {
      const side = at.get(hubId(d))!.side;
      ties.push({ id, source: p, target: hubId(d), kind: "draws", domain: d, weight: n, from: side, to: side === "left" ? "right" : "left" });
    }
    if (me) for (const d of claimed) {
      const side = at.get(hubId(d))!.side;
      ties.push({ id: `${me.id}>${hubId(d)}`, source: me.id, target: hubId(d), kind: "claims", domain: d, weight: 1, from: side, to: side === "left" ? "right" : "left" });
    }
  }
  for (const s of skills) {
    const d = domainOf.get(s.id)!;
    const side = at.get(hubId(d))!.side;
    ties.push({ id: `${hubId(d)}>${s.id}`, source: hubId(d), target: s.id, kind: "holds", domain: d, weight: 1, from: side, to: side === "left" ? "right" : "left" });
  }
  return { items, ties, width, height, hidden };
}

/** What belongs with a choice: the nodes to keep lit and the ties to draw, following the real project to skill links. */
export function related(id: string, graph: Graph, view: Scene): { nodes: Set<string>; ties: Set<string> } {
  const nodes = new Set([id]);
  const ties = new Set<string>();
  const here = new Map(view.items.map((i) => [i.id, i]));
  const kind = here.get(id)?.kind;
  const meId = view.items.find((i) => i.kind === "student")?.id;
  const uses = graph.edges.filter((e) => e.type === "uses" && here.has(e.source) && here.has(e.target));
  const claims = new Set(graph.edges.filter((e) => e.type === "claims" && here.has(e.target)).map((e) => e.target));
  const hubOf = (s: string) => hubId(here.get(s)!.node.domain ?? "other");
  const join = (a: string | undefined, b: string) => {
    if (!a) return;
    nodes.add(a).add(b);
    ties.add(`${a}>${b}`);
  };
  if (kind === "skill") {
    join(hubOf(id), id);
    for (const e of uses) if (e.target === id) { join(e.source, hubOf(id)); join(meId, e.source); }
    if (claims.has(id)) join(meId, hubOf(id));
  } else if (kind === "project") {
    join(meId, id);
    for (const e of uses) if (e.source === id) { join(id, hubOf(e.target)); join(hubOf(e.target), e.target); }
  } else if (kind === "skill_group") {
    for (const i of view.items) if (i.kind === "skill" && hubOf(i.id) === id) {
      join(id, i.id);
      if (claims.has(i.id)) join(meId, id);
      for (const e of uses) if (e.target === i.id) { join(e.source, id); join(meId, e.source); }
    }
  } else if (kind === "student") {
    for (const i of view.items) nodes.add(i.id);
    for (const t of view.ties) if (t.kind === "contributed" || t.kind === "claims") ties.add(t.id);
  }
  return { nodes, ties };
}

/** The canvas is as tall as the drawing needs at full size, within a screen. */
export function heightFor(view: Scene): number {
  return Math.min(760, Math.max(340, Math.round(view.height) + 72));
}

export function variantFor(width: number): Variant {
  return width >= 1000 ? "wide" : "medium";
}

/** The height the canvas box will take for this graph as first shown. */
export function initialCanvasHeight(graph: Graph, width: number): number {
  return heightFor(scene(graph, null, false, variantFor(width))) + TOOLBAR_HEIGHT;
}
