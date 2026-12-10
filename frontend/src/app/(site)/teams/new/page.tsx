"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import useSWR from "swr";

import { choiceQuery, effectiveChoice, planMatches, planSummary, TopicPicker, type TopicChoice } from "@/components/hub/topic-picker";
import { RequireLogin } from "@/components/require-login";
import { Button, Checkbox, EmptyState, Field, Input, Note, Panel, Select, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { formatDeadline, teamSize } from "@/lib/format";
import type { CompetitionDetail, RolePlan, TeamView } from "@/lib/types";

function NewTeam() {
  const router = useRouter();
  const params = useSearchParams();
  const slug = params.get("competition");
  const { data: comp, error } = useSWR<CompetitionDetail>(slug ? `/api/competitions/${slug}` : null);
  const [formState, setForm] = useState({ name: "", idea: "", looking_for: "", max_members: null as number | null, visibility: "public", preferred_work_mode: "any", use_suggested_roles: true });
  const form = { ...formState, max_members: formState.max_members ?? comp?.team_max ?? 4 };
  // The topic chosen on the competition page comes along; opened directly, the competition's default applies. A key
  // the competition no longer offers falls back to the default instead of an empty select.
  const [picked, setTopic] = useState<TopicChoice>(() => (params.get("topic") ? { key: params.get("topic")! } : params.get("custom") ? { custom: params.get("custom")! } : null));
  const known = !picked || !("key" in picked) || Boolean(comp?.topic_options?.options.some((o) => o.key === picked.key));
  const topic = comp?.team_max === 1 ? null : effectiveChoice(known ? picked : null, comp?.topic_options);
  const [ownerRole, setOwnerRole] = useState("");
  const q = choiceQuery(topic);
  const { data: plan } = useSWR<RolePlan>(slug && comp && form.use_suggested_roles ? `/api/competitions/${slug}/role-plan?size=${form.max_members}${q ? `&${q}` : ""}` : null, { keepPreviousData: true });
  // While the plan for a new topic or size loads, the last one is shown dimmed and cannot be submitted.
  const planReady = planMatches(plan, topic) && plan.size === (comp?.team_max === 1 ? 1 : form.max_members);
  const planRoles = plan?.roles ?? [];
  const ownerRoleValid = planReady && planRoles.some((r) => r.key === ownerRole);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!slug) return <div className="mx-auto max-w-lg px-4 py-16"><EmptyState title="Chọn cuộc thi trước" action={<Link className="link" href="/">Xem danh sách cuộc thi</Link>}>Mỗi đội gắn với một cuộc thi cụ thể.</EmptyState></div>;
  if (error) return <div className="mx-auto max-w-lg px-4 py-16"><Note tone="bad">{(error as Error).message}</Note></div>;
  if (comp?.me?.team) {
    return <div className="mx-auto max-w-lg px-4 py-16"><EmptyState title="Bạn đã có đội cho cuộc thi này" action={<Link className="link" href={`/teams/${comp.me.team.id}`}>Mở đội {comp.me.team.name}</Link>} /></div>;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const t = await apiSend<TeamView>("POST", "/api/teams", {
        competition_slug: slug, ...form, idea: form.idea || null, looking_for: form.looking_for || null,
        preferred_work_mode: form.preferred_work_mode,
        topic_key: topic && "key" in topic ? topic.key : null,
        topic_custom: topic && "custom" in topic ? topic.custom.trim() || null : null,
        owner_role: form.use_suggested_roles && ownerRoleValid ? ownerRole : null,
      });
      router.replace(`/teams/${t.id}`);
    } catch (e2) {
      setErr((e2 as Error).message);
      setBusy(false);
    }
  }

  const maxAllowed = comp?.team_max ?? 10;
  return (
    <div className="mx-auto max-w-2xl px-4 pb-16 pt-8">
      <h1 className="text-[24px] font-semibold tracking-tight">Tạo đội</h1>
      {comp && (
        <p className="mt-1 text-[15px] text-ink-2">
          Cho <Link href={`/competitions/${comp.slug}`} className="link">{comp.title}</Link>
          <span className="text-ink-3"> · hạn {formatDeadline(comp.deadline)}{teamSize(comp.team_min, comp.team_max, comp.solo_allowed) ? ` · ${teamSize(comp.team_min, comp.team_max, comp.solo_allowed)}` : ""}</span>
        </p>
      )}
      <Panel className="mt-6 p-5">
        <form onSubmit={submit} className="space-y-4">
          {err && <Note tone="bad">{err}</Note>}
          <Field label="Tên đội" htmlFor="name"><Input id="name" required minLength={2} maxLength={120} value={form.name} onChange={(e) => setForm({ ...formState, name: e.target.value })} /></Field>
          <Field label="Ý tưởng hoặc định hướng" htmlFor="idea" optional hint="Giúp ứng viên hiểu đội muốn làm gì."><Textarea id="idea" rows={3} maxLength={3000} value={form.idea} onChange={(e) => setForm({ ...formState, idea: e.target.value })} /></Field>
          <Field label="Đang tìm người như thế nào" htmlFor="lf" optional><Textarea id="lf" rows={2} maxLength={1000} value={form.looking_for} onChange={(e) => setForm({ ...formState, looking_for: e.target.value })} /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Số thành viên tối đa" htmlFor="max" hint={comp?.team_max ? `Thể lệ: tối đa ${comp.team_max}` : "Thể lệ chưa nêu giới hạn"}>
              <Input id="max" type="number" min={Math.max(1, comp?.team_min ?? 1)} max={maxAllowed} value={form.max_members} onChange={(e) => setForm({ ...formState, max_members: Number(e.target.value) })} />
            </Field>
            <Field label="Hình thức làm việc" htmlFor="wm">
              <Select id="wm" value={form.preferred_work_mode} onChange={(e) => setForm({ ...formState, preferred_work_mode: e.target.value })}>
                <option value="any">Linh hoạt</option><option value="online">Trực tuyến</option><option value="offline">Gặp trực tiếp</option><option value="hybrid">Kết hợp</option>
              </Select>
            </Field>
            <Field label="Ai thấy đội" htmlFor="vis">
              <Select id="vis" value={form.visibility} onChange={(e) => setForm({ ...formState, visibility: e.target.value })}>
                <option value="public">Mọi người</option><option value="members">Chỉ thành viên đội</option>
              </Select>
            </Field>
          </div>
          {comp && comp.team_max !== 1 && (
            <div className="space-y-1.5">
              <TopicPicker stacked topics={comp.topics} options={comp.topic_options} value={known ? picked : null} onChange={setTopic} />
              <p className="text-[13px] text-ink-3">Cả đội thấy, chỉ bạn đổi được. Không thay cho đăng ký với ban tổ chức.</p>
            </div>
          )}
          <Checkbox checked={form.use_suggested_roles} onChange={(e) => setForm({ ...formState, use_suggested_roles: e.target.checked })} label="Bắt đầu với vai trò gợi ý" description="Sửa được sau khi tạo đội." />
          {form.use_suggested_roles && planRoles.length > 0 && (
            <div aria-busy={!planReady} className={`rounded-md border border-line p-3 transition-opacity duration-[var(--motion-reveal)] ${planReady ? "" : "opacity-60"}`}>
              <p className="text-[13px] text-ink-2">{planSummary(plan!)}, tính cả bạn:</p>
              <p className="mb-3 mt-1 text-sm text-ink">{planRoles.map((r) => (r.slots > 1 ? `${r.title} × ${r.slots}` : r.title)).join(" · ")}</p>
              <Field label="Vai trò của bạn" htmlFor="own" optional hint="Đổi được trong trang đội.">
                <Select id="own" value={ownerRoleValid ? ownerRole : ""} disabled={!planReady} onChange={(e) => setOwnerRole(e.target.value)}>
                  <option value="">Chưa chọn</option>
                  {planRoles.map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}
                </Select>
              </Field>
            </div>
          )}
          <div className="flex justify-end"><Button type="submit" loading={busy} disabled={!form.name.trim() || (form.use_suggested_roles && !planReady)}>Tạo đội</Button></div>
        </form>
      </Panel>
    </div>
  );
}

export default function Page() {
  return <RequireLogin>{() => <Suspense><NewTeam /></Suspense>}</RequireLogin>;
}
