"use client";

import { Crown } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { askable } from "@/components/assistant/ask";
import { openTeammates } from "@/components/hub/teammates";
import { choiceQuery, effectiveChoice, planMatches, planSummary, TopicPicker, type TopicChoice } from "@/components/hub/topic-picker";
import { ButtonLink, Note, Skeleton } from "@/components/ui";
import { individualOnly } from "@/lib/registration";
import type { CompetitionDetail, RolePlan, Topic } from "@/lib/types";

type RoleRow = { key: string; role: string; coverage: number; gaps: string[]; slots: number; filled: number };
type Coverage = {
  team_id: string; team: string; members: number; max_members: number; overall_coverage: number; topic: Topic | null;
  roles_source: "team" | "competition"; owner_role: string | null; roles: RoleRow[];
};
type Axis = { key: string; label: string; value: number | null; crown?: boolean };

const pct = (v: number) => `${Math.round(v * 100)}%`;
const LEADER = "Trưởng nhóm đảm nhận vai trò này";

/**
 * Roles a team for this competition needs, in one place. Without a team: the plan for the chosen or default topic, as
 * axes and key skills, no coverage drawn. With a team: the team's own coverage from the API (same computation as the
 * optimiser), with the role its leader holds marked.
 */
export function RoleSection({ competition: c }: { competition: CompetitionDetail }) {
  const team = c.me?.team;
  const { data, error } = useSWR<Coverage>(team ? `/api/teams/${team.id}/coverage` : null);
  const official = c.skill_requirements.filter((s) => s.origin === "official");

  return (
    <div className="space-y-4">
      {official.length > 0 && (
        <div>
          <p className="text-[13px] font-medium text-ink-3">Ban tổ chức yêu cầu</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {official.map((s) => (
              <span key={s.skill_id} className="rounded-sm border border-line-strong px-2 py-0.5 text-[13px]" title={s.evidence ?? undefined}>{s.name}</span>
            ))}
          </div>
        </div>
      )}
      {team && !data && !error && <Skeleton className="h-64" />}
      {team && data && data.roles.length > 0 ? (
        <TeamView data={data} at={{ slug: c.slug, title: c.title }} plan={c.role_plan?.roles ?? []} recruit={!individualOnly(c)} />
      ) : (
        c.role_plan && (!team || data || error) && <PlanView c={c} failed={Boolean(team && error)} />
      )}
    </div>
  );
}

function PlanView({ c, failed }: { c: CompetitionDetail; failed: boolean }) {
  const [choice, setChoice] = useState<TopicChoice>(null);
  const eff = effectiveChoice(choice, c.topic_options);
  const q = choiceQuery(eff);
  // The page already holds the default topic's plan; other choices are fetched. While one loads, the last plan stays
  // visible but dimmed and marked busy, never presented as the plan for the new choice.
  const server = planMatches(c.role_plan, eff);
  const { data, error } = useSWR<RolePlan>(server ? null : `/api/competitions/${c.slug}/role-plan?${q}`, { keepPreviousData: true });
  const fresh = server ? c.role_plan! : planMatches(data, eff) ? data : undefined;
  const plan = fresh ?? data ?? c.role_plan!;
  const stale = !fresh;
  const individual = c.team_max === 1;
  const axes: Axis[] = plan.roles.map((r) => ({ key: r.key, label: r.title, value: null }));
  // Not for a competition entered alone (team_max 1 with no conflicting source): no team to build or to look for.
  const canCreate = !c.me?.team && !["closed", "ended", "cancelled"].includes(c.status) && !individualOnly(c);
  if (plan.roles.length === 0) return null;
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      {failed && <p className="mb-2 text-[13px] text-bad">Chưa tải được độ phủ của đội bạn. Tải lại trang để thử lại.</p>}
      {!individual && (
        <div className="mb-3">
          <TopicPicker topics={c.topics} options={c.topic_options} value={choice} onChange={setChoice} />
        </div>
      )}
      {!fresh && error && <Note tone="bad">Chưa tải được vai trò cho lĩnh vực này. Thử chọn lại.</Note>}
      <div aria-busy={stale && !error} className={`transition-opacity duration-[var(--motion-reveal)] ${stale ? "opacity-60" : ""}`}>
        <p className="text-[13px] text-ink-2">{individual ? "Thi cá nhân" : planSummary(plan)}</p>
        {/* A new set of roles fades in (no movement under reduced motion); the axes never carry values here. */}
        <div key={axes.map((a) => a.key).join("|")} className={`animate-in ${axes.length >= 3 ? "mt-3 grid items-center gap-4 sm:grid-cols-[minmax(0,300px)_1fr]" : "mt-3"}`}>
          {axes.length >= 3 && <Radar axes={axes} />}
          <ul className="space-y-2.5">
            {plan.roles.map((r) => {
              const key = r.skills.filter((s) => s.importance !== "nice").map((s) => s.name);
              return (
                <li key={r.key} className="text-sm" {...askable({ kind: "role", title: r.title, at: { slug: c.slug, title: c.title }, skills: r.skills.filter((s) => s.name).map((s) => ({ id: s.skill_id, name: s.name!, key: s.importance !== "nice" })) })}>
                  <p className="font-medium text-ink">
                    {r.title}
                    {r.slots > 1 && <span className="tabular ml-1.5 text-[12.5px] font-normal text-ink-3">× {r.slots}</span>}
                    {r.from_topic && <span className="ml-1.5 text-[12.5px] font-normal text-brand-ink">theo lĩnh vực</span>}
                  </p>
                  {key.length > 0 && <p className="text-[13px] text-ink-3">{key.join(" · ")}</p>}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      {canCreate && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <ButtonLink href={`/teams/new?competition=${c.slug}${q ? `&${q}` : ""}`} variant="secondary" size="sm">Tạo đội với các vai trò này</ButtonLink>
          <a
            href="#teammates"
            className="px-2 text-sm text-brand-ink hover:underline"
            onClick={(e) => {
              e.preventDefault();
              openTeammates("teams");
            }}
          >
            Tìm đội đang tuyển
          </a>
        </div>
      )}
    </div>
  );
}

function TeamView({ data, at, plan, recruit }: { data: Coverage; at: { slug: string; title: string }; plan: RolePlan["roles"]; recruit: boolean }) {
  const own = data.roles_source === "team";
  const axes: Axis[] = data.roles.map((r) => ({ key: r.key, label: r.role, value: r.coverage, crown: r.key === data.owner_role }));
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-medium text-ink">Độ phủ kỹ năng của {data.team}</p>
        <p className="tabular text-[13px] text-ink-3">{data.members}/{data.max_members} người{own ? "" : " · vai trò gợi ý"}</p>
      </div>
      {data.topic && <p className="mt-0.5 text-[13px] text-ink-3">Lĩnh vực: {data.topic.name}</p>}
      <div className={axes.length >= 3 ? "mt-3 grid items-center gap-4 sm:grid-cols-[minmax(0,300px)_1fr]" : "mt-3"}>
        {axes.length >= 3 && <Radar axes={axes} />}
        <ul className="space-y-3">
          {data.roles.map((r) => (
            <li key={r.key} className="text-sm" {...askable({ kind: "role", title: r.role, at, gaps: r.gaps.slice(0, 4), skills: (plan.find((p) => p.title === r.role)?.skills ?? []).filter((s) => s.name).map((s) => ({ id: s.skill_id, name: s.name!, key: s.importance !== "nice" })) })}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="flex min-w-0 items-center gap-1.5 text-ink">
                  {r.key === data.owner_role && <Crown className="size-3.5 shrink-0 text-accent" aria-label={LEADER} role="img"><title>{LEADER}</title></Crown>}
                  <span className="truncate">{r.role}</span>
                </span>
                <span className="tabular shrink-0 text-[13px] text-ink-2">
                  {own && <span className="text-ink-3">{r.filled}/{r.slots} vị trí · </span>}{pct(r.coverage)}
                </span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-surface-3" aria-hidden>
                <div className="h-full rounded-full bg-brand transition-[width] duration-300 motion-reduce:transition-none" style={{ width: pct(r.coverage) }} />
              </div>
              <p className="mt-1 text-[12.5px] text-ink-3">
                {r.gaps.length > 0 ? <>Chưa đủ bằng chứng: {r.gaps.slice(0, 4).join(", ")}{r.gaps.length > 4 && ` và ${r.gaps.length - 4} kỹ năng khác`}</> : "Đủ bằng chứng cho các kỹ năng chính"}
              </p>
            </li>
          ))}
        </ul>
      </div>
      <details className="mt-3 text-[12.5px] text-ink-3">
        <summary className="cursor-pointer select-none hover:text-ink">Độ phủ dựa trên bằng chứng kỹ năng, không phải trình độ.</summary>
        <p className="mt-1.5 leading-relaxed">
          Mỗi kỹ năng của vai trò lấy bằng chứng tốt nhất trong các thành viên, theo trọng số. Một người có thể góp cho nhiều vai trò
          nhưng chỉ đảm nhận một; “vị trí” đếm người đã nhận vai trò đó.
        </p>
      </details>
      {/* An entry made alone has no one to recruit. */}
      {recruit && (
        <div className="mt-3 flex flex-wrap gap-2">
          <ButtonLink href={`/teams/${data.team_id}?tab=composer`} variant="secondary" size="sm">Tìm người bù chỗ thiếu</ButtonLink>
          {data.roles.some((r) => r.gaps.length > 0) && (
            <ButtonLink href={`/teams/${data.team_id}?recruit=1`} variant="ghost" size="sm">Soạn mô tả tuyển người</ButtonLink>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Single-series radar. Without values it draws the axes only. Values are plotted as they are, including 0, so the
 * shape never suggests coverage the team does not have; the list beside it is the text equivalent.
 */
export function Radar({ axes }: { axes: Axis[] }) {
  const W = 360;
  const cx = W / 2;
  const cy = 0;
  const R = 84;
  const n = axes.length;
  const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const at = (i: number, r: number) => [cx + r * Math.cos(angle(i)), cy + r * Math.sin(angle(i))] as const;
  const ring = (f: number) => axes.map((_, i) => at(i, R * f).join(",")).join(" ");
  const valued = axes.every((a) => a.value !== null);
  const shape = valued ? axes.map((a, i) => at(i, R * (a.value ?? 0)).join(",")).join(" ") : "";
  const labels = axes.map((a, i) => {
    const [x, y] = at(i, R + 16);
    const cos = Math.cos(angle(i));
    const sin = Math.sin(angle(i));
    const lines = wrap(a.label, 14);
    const top = sin < -0.2 ? y - (lines.length - 1) * 13 : sin > 0.2 ? y + 6 : y - ((lines.length - 1) * 13) / 2 + 4;
    return { key: a.key, x, top, lines, crown: a.crown, anchor: (Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "start" : "end") as "middle" | "start" | "end" };
  });
  const minY = Math.min(-R, ...labels.map((l) => l.top - (l.crown && l.anchor === "middle" ? 28 : 12))) - 4;
  const maxY = Math.max(...axes.map((_, i) => at(i, R)[1]), ...labels.map((l) => l.top + (l.lines.length - 1) * 13 + 4)) + 4;
  // Widen the box for long side labels ("Chuyên môn môi trường & năng lượng") instead of clipping them; ~6.6px a character.
  const spans = labels.map((l) => {
    const w = Math.max(...l.lines.map((t) => t.length)) * 6.6;
    return l.anchor === "start" ? [l.x - (l.crown ? 16 : 0), l.x + w] : l.anchor === "end" ? [l.x - w, l.x + (l.crown ? 16 : 0)] : [l.x - w / 2, l.x + w / 2];
  });
  const minX = Math.min(0, ...spans.map(([a]) => a - 4));
  const maxX = Math.max(W, ...spans.map(([, b]) => b + 4));
  const lead = (a: Axis) => (a.crown ? " (trưởng nhóm)" : "");
  const label = valued
    ? `Biểu đồ độ phủ theo vai trò: ${axes.map((a) => `${a.label}${lead(a)} ${pct(a.value ?? 0)}`).join(", ")}`
    : `Các vai trò gợi ý: ${axes.map((a) => a.label).join(", ")}`;

  return (
    <svg viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} className="mx-auto w-full max-w-[340px]" role="img" aria-label={label}>
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <polygon key={f} points={ring(f)} fill="none" stroke="var(--line)" strokeWidth={1} />
      ))}
      {axes.map((_, i) => {
        const [x, y] = at(i, R);
        return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--line)" strokeWidth={1} />;
      })}
      {valued && (
        <>
          <polygon points={shape} fill="var(--brand)" fillOpacity={0.16} stroke="var(--brand)" strokeWidth={2} strokeLinejoin="round" />
          {axes.map((a, i) => {
            const [x, y] = at(i, R * (a.value ?? 0));
            return <circle key={a.key} cx={x} cy={y} r={4} fill="var(--brand)" stroke="var(--surface)" strokeWidth={2} />;
          })}
        </>
      )}
      {labels.map((l) => (
        <g key={l.key}>
          {l.crown && (
            // Beside the label's first line (above it for top and bottom axes); the list next to the chart says it in words.
            <Crown aria-hidden x={l.anchor === "start" ? l.x - 15 : l.anchor === "end" ? l.x + 3 : l.x - 6} y={l.anchor === "middle" ? l.top - 26 : l.top - 10} width={12} height={12} color="var(--accent)" />
          )}
          <text x={l.x} y={l.top} textAnchor={l.anchor} fontSize={12} fill="var(--ink-2)">
            {l.lines.map((t, k) => (
              <tspan key={k} x={l.x} dy={k === 0 ? 0 : 13}>{t}</tspan>
            ))}
          </text>
        </g>
      ))}
    </svg>
  );
}

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    if ((line + " " + w).trim().length > width && line) {
      out.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out.length > 2 ? [out[0], out.slice(1).join(" ").slice(0, width - 1) + "…"] : out;
}
