"use client";

import { ArrowUpRight, Ban, Flag, ShieldCheck, UserPlus } from "lucide-react";
import { useParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";

import { ReportDialog } from "@/components/hub/actions";
import { SkillGraphView } from "@/components/skill-graph";
import { useToast } from "@/components/toast";
import { Avatar, Button, EmptyState, SectionTitle, Skeleton } from "@/components/ui";
import { ApiError, apiSend } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { DISCIPLINE_LABEL, GOAL_LABEL, MODE_LABEL } from "@/lib/format";
import type { Profile, Role, SkillGraph, SkillSummary } from "@/lib/types";

type PublicProfile = Profile & {
  skills: SkillSummary[];
  projects: { id: string; title: string; description: string | null; url: string | null; user_role: string | null; source: string }[];
  relationship?: { connected: boolean; pending: string | null; blocked: boolean };
};

export default function PublicProfilePage() {
  const { handle } = useParams<{ handle: string }>();
  const { me } = useMe();
  const toast = useToast();
  const { data: p, error, mutate } = useSWR<PublicProfile>(`/api/users/${handle}`);
  const { data: graph } = useSWR<SkillGraph>(p ? `/api/users/${handle}/graph` : null);
  const { data: roles } = useSWR<{ items: Role[] }>("/api/roles");
  const [report, setReport] = useState(false);

  if (error) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <EmptyState title="Không tìm thấy hồ sơ">
          {(error as ApiError).status === 404 ? "Hồ sơ không tồn tại hoặc chủ hồ sơ chỉ chia sẻ với người đã kết nối." : (error as Error).message}
        </EmptyState>
      </div>
    );
  }
  if (!p) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-10"><Skeleton className="h-24" /><Skeleton className="h-96" /></div>;
  const own = me?.handle === p.handle;
  const roleName = (k: string) => roles?.items.find((r) => r.key === k)?.name ?? k;

  async function act(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
      toast("good", ok);
      mutate();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <Avatar name={p.display_name} size={64} />
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-2 text-[24px] font-semibold tracking-tight">
            {p.display_name}
            {p.student_verified && <span className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-ink"><ShieldCheck className="size-4" /> Đã xác minh sinh viên</span>}
          </h1>
          <p className="mt-0.5 text-[15px] text-ink-2">
            {[p.major, p.institution?.short_name ?? p.institution?.name ?? p.institution_other, p.study_year && `năm ${p.study_year}`].filter(Boolean).join(" · ")}
          </p>
          {p.bio && <p className="mt-2 max-w-2xl text-[15px] leading-relaxed">{p.bio}</p>}
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
            {p.desired_roles.length > 0 && <div><dt className="inline text-ink-3">Muốn đảm nhận: </dt><dd className="inline">{p.desired_roles.map(roleName).join(", ")}</dd></div>}
            {p.goals.length > 0 && <div><dt className="inline text-ink-3">Mục tiêu: </dt><dd className="inline">{p.goals.map((g) => GOAL_LABEL[g] ?? g).join(", ")}</dd></div>}
            {p.disciplines.length > 0 && <div><dt className="inline text-ink-3">Lĩnh vực: </dt><dd className="inline">{p.disciplines.map((d) => DISCIPLINE_LABEL[d] ?? d).join(", ")}</dd></div>}
            <div><dt className="inline text-ink-3">Làm việc: </dt><dd className="inline">{MODE_LABEL[p.work_mode] ?? p.work_mode}{p.weekly_hours ? `, ~${p.weekly_hours} giờ/tuần` : ""}</dd></div>
          </dl>
          {p.contact_info && <p className="mt-2 text-[13px]"><span className="text-ink-3">Liên hệ: </span>{p.contact_info}</p>}
        </div>
        {!own && me && p.relationship && (
          <div className="flex flex-wrap gap-2 sm:flex-col sm:items-end">
            {p.relationship.connected ? (
              <span className="text-sm text-good">Đã kết nối</span>
            ) : p.relationship.pending ? (
              <span className="text-sm text-ink-3">Đang chờ phản hồi kết nối</span>
            ) : (
              <Button variant="secondary" onClick={() => act(() => apiSend("POST", "/api/connections", { user_id: p.user_id }), "Đã gửi yêu cầu kết nối.")}><UserPlus className="size-4" /> Kết nối</Button>
            )}
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => setReport(true)}><Flag className="size-3.5" /> Báo cáo</Button>
              {!p.relationship.blocked && (
                <Button size="sm" variant="ghost" onClick={() => confirm(`Chặn ${p.display_name}? Hai bạn sẽ không gửi lời mời hay kết nối cho nhau.`) && act(() => apiSend("POST", "/api/blocks", { user_id: p.user_id }), "Đã chặn người dùng.")}>
                  <Ban className="size-3.5" /> Chặn
                </Button>
              )}
            </div>
          </div>
        )}
      </header>

      <section className="mt-10" aria-labelledby="g">
        <SectionTitle id="g">Năng lực và bằng chứng</SectionTitle>
        {graph ? (graph.skills.length ? <SkillGraphView graph={graph} projects={p.projects} handle={p.handle} /> : <p className="text-sm text-ink-3">Chưa có kỹ năng công khai.</p>) : <Skeleton className="h-[520px]" />}
      </section>

      {p.projects.length > 0 && (
        <section className="mt-10" aria-labelledby="pj">
          <SectionTitle id="pj">Dự án</SectionTitle>
          <ul className="grid gap-3 sm:grid-cols-2">
            {p.projects.map((pr) => (
              <li key={pr.id} className="rounded-lg border border-line bg-surface p-4">
                <p className="flex items-center gap-1.5 font-medium">
                  {pr.url ? <a href={pr.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{pr.title}</a> : pr.title}
                  {pr.url && <ArrowUpRight className="size-3.5 text-ink-3" />}
                </p>
                {pr.user_role && <p className="text-[13px] text-ink-2">{pr.user_role}</p>}
                {pr.description && <p className="mt-1 line-clamp-3 text-[13px] text-ink-3">{pr.description}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <ReportDialog open={report} onOpenChange={setReport} targetType="user" targetId={p.user_id} />
    </div>
  );
}
