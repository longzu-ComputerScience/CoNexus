"use client";

import Link from "next/link";
import useSWR from "swr";

import { ButtonLink, Skeleton } from "@/components/ui";
import type { CompetitionDetail } from "@/lib/types";

type RoleRow = { key: string; role: string; coverage: number; gaps: string[]; slots: number; filled: number };
type Coverage = { team_id: string; team: string; members: number; max_members: number; overall_coverage: number; roles_source: "team" | "competition"; roles: RoleRow[] };
type Axis = { key: string; label: string; value: number | null };

const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * Roles a team for this competition needs, in one place. Without a team: the suggested roles as axes and their key
 * skills, no coverage drawn. With a team: the team's own coverage from the API (same computation as the optimiser).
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
        <TeamView c={c} data={data} />
      ) : (
        c.suggested_roles.length > 0 && (!team || data || error) && <SuggestedView c={c} failed={Boolean(team && error)} />
      )}
    </div>
  );
}

function SuggestedView({ c, failed }: { c: CompetitionDetail; failed: boolean }) {
  const axes: Axis[] = c.suggested_roles.map((r) => ({ key: r.role_key, label: r.name, value: null }));
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <p className="text-[13px] text-ink-3">Gợi ý từ thể loại cuộc thi, không phải yêu cầu của ban tổ chức. Đội có thể đặt vai trò riêng.</p>
      {failed && <p className="mt-1 text-[13px] text-bad">Chưa tải được độ phủ của đội bạn. Tải lại trang để thử lại.</p>}
      <div className={axes.length >= 3 ? "mt-3 grid items-center gap-4 sm:grid-cols-[minmax(0,300px)_1fr]" : "mt-3"}>
        {axes.length >= 3 && <Radar axes={axes} />}
        <ul className="space-y-2.5">
          {c.suggested_roles.map((r) => (
            <li key={r.role_key} className="text-sm">
              <p className="font-medium text-ink">{r.name}</p>
              <p className="text-[13px] text-ink-3">{r.skills.filter((s) => s.importance !== "nice").map((s) => s.name).join(" · ")}</p>
            </li>
          ))}
        </ul>
      </div>
      {!c.me?.team && !["closed", "ended", "cancelled"].includes(c.status) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <ButtonLink href={`/teams/new?competition=${c.slug}`} variant="secondary" size="sm">Tạo đội với các vai trò này</ButtonLink>
          <Link href="#teammates" className="px-2 text-sm text-brand-ink hover:underline">Tìm đội đang tuyển</Link>
        </div>
      )}
    </div>
  );
}

function TeamView({ c, data }: { c: CompetitionDetail; data: Coverage }) {
  const axes: Axis[] = data.roles.map((r) => ({ key: r.key, label: r.role, value: r.coverage }));
  const open = Math.max(0, data.max_members - data.members);
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-medium text-ink">Độ phủ kỹ năng của {data.team}</p>
        <p className="text-[13px] text-ink-3">
          {data.roles_source === "team" ? "Vai trò do đội đặt" : "Vai trò gợi ý cho cuộc thi"} · {data.members}/{data.max_members} người{open > 0 && `, còn ${open} chỗ`}
        </p>
      </div>
      <div className={axes.length >= 3 ? "mt-3 grid items-center gap-4 sm:grid-cols-[minmax(0,300px)_1fr]" : "mt-3"}>
        {axes.length >= 3 && <Radar axes={axes} />}
        <ul className="space-y-2.5">
          {data.roles.map((r) => (
            <li key={r.key} className="text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-ink">{r.role}</span>
                <span className="tabular shrink-0 text-ink-2">{pct(r.coverage)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-surface-3" aria-hidden>
                <div className="h-full rounded-full bg-brand transition-[width] duration-300 motion-reduce:transition-none" style={{ width: pct(r.coverage) }} />
              </div>
              <p className="mt-0.5 text-[12.5px] text-ink-3">
                {r.gaps.length > 0 ? <>Còn thiếu: {r.gaps.slice(0, 4).join(", ")}{r.gaps.length > 4 && ` và ${r.gaps.length - 4} kỹ năng khác`}</> : "Đã có bằng chứng cho các kỹ năng chính"}
                {data.roles_source === "team" && <> · đã nhận {r.filled}/{r.slots}</>}
              </p>
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-3 text-[12.5px] text-ink-3">
        Tính từ bằng chứng kỹ năng của thành viên hiện tại, không phải trình độ. Một người có thể góp cho nhiều vai trò nhưng chỉ đảm nhận một.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <ButtonLink href={`/teams/${data.team_id}?tab=composer`} variant="secondary" size="sm">Tìm người bù chỗ thiếu</ButtonLink>
        {data.roles.some((r) => r.gaps.length > 0) && (
          <ButtonLink href={`/teams/${data.team_id}?recruit=1`} variant="ghost" size="sm">Soạn mô tả tuyển người</ButtonLink>
        )}
      </div>
      {c.suggested_roles.length > 0 && data.roles_source === "team" && (
        <p className="mt-3 text-[12.5px] text-ink-3">Gợi ý của CoNexus cho cuộc thi: {c.suggested_roles.map((r) => r.name).join(", ")}.</p>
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
    return { key: a.key, x, top, lines, anchor: (Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "start" : "end") as "middle" | "start" | "end" };
  });
  const minY = Math.min(-R, ...labels.map((l) => l.top - 12)) - 4;
  const maxY = Math.max(...axes.map((_, i) => at(i, R)[1]), ...labels.map((l) => l.top + (l.lines.length - 1) * 13 + 4)) + 4;
  const label = valued
    ? `Biểu đồ độ phủ theo vai trò: ${axes.map((a) => `${a.label} ${pct(a.value ?? 0)}`).join(", ")}`
    : `Các vai trò gợi ý: ${axes.map((a) => a.label).join(", ")}`;

  return (
    <svg viewBox={`0 ${minY} ${W} ${maxY - minY}`} className="mx-auto w-full max-w-[340px]" role="img" aria-label={label}>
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
        <text key={l.key} x={l.x} y={l.top} textAnchor={l.anchor} fontSize={12} fill="var(--ink-2)">
          {l.lines.map((t, k) => (
            <tspan key={k} x={l.x} dy={k === 0 ? 0 : 13}>{t}</tspan>
          ))}
        </text>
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
