"use client";

import { Crown, Lock, Share2, Unlock } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import useSWR from "swr";

import { useAssistant, useAssistantSubject } from "@/components/assistant/session";
import { VERDICT } from "@/components/eligibility-verdict";
import { ReportDialog } from "@/components/hub/actions";
import { Dialog, Tabs, TabPanel } from "@/components/overlay";
import { TeamChat } from "@/components/team/chat";
import { RecruitmentDialog } from "@/components/team/recruitment";
import { RolesEditor } from "@/components/team/roles-editor";
import { useToast } from "@/components/toast";
import { Avatar, Badge, Button, EmptyState, Field, Note, SectionTitle, Select, Skeleton, Textarea } from "@/components/ui";
import { ApiError, apiSend } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { formatDeadline, timeAgo } from "@/lib/format";
import type { ApplicationView, TeamView } from "@/lib/types";

const Composer = dynamic(() => import("@/components/team/composer").then((m) => m.Composer), {
  loading: () => <Skeleton className="h-[480px]" />,
});

function TeamPage() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const { loggedIn } = useMe();
  const { data: team, error, mutate } = useSWR<TeamView>(`/api/teams/${id}`);
  const [tab, setTab] = useState(params.get("tab") ?? "overview");
  const [joinOpen, setJoinOpen] = useState(false);
  const [rolesOpen, setRolesOpen] = useState(false);
  const [recruitOpen, setRecruitOpen] = useState(params.get("recruit") === "1");
  const [report, setReport] = useState(false);
  const assistant = useAssistant();
  // A member asks about their own team (the server checks membership again); anyone else about its competition.
  useAssistantSubject(
    !team ? null : team.viewer.is_member ? { kind: "team", teamId: team.id, label: team.name } : { kind: "competition", slug: team.competition.slug, label: team.competition.title },
  );

  if (error) return <div className="mx-auto max-w-lg px-4 py-16"><EmptyState title="Không tìm thấy đội">{(error as ApiError).status === 404 ? "Đội không tồn tại hoặc chỉ hiển thị với thành viên." : (error as Error).message}</EmptyState></div>;
  if (!team) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-10"><Skeleton className="h-24" /><Skeleton className="h-64" /></div>;

  const { is_member, is_owner } = team.viewer;
  const open = team.recruitment_open && team.members.length < team.max_members;
  async function act(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
      toast("good", ok);
      mutate();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }
  const tabs = [
    { value: "overview", label: "Tổng quan" },
    ...(is_member ? [{ value: "chat", label: "Trò chuyện", count: team.viewer.chat_unread || undefined }] : []),
    ...(is_member ? [{ value: "composer", label: "Team Composer" }] : []),
    ...(is_owner ? [{ value: "applications", label: "Ứng viên", count: team.pending?.length }] : []),
  ];

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6">
      <p className="text-[13px] text-ink-3">
        Đội thi cho <Link className="hover:text-ink hover:underline" href={`/competitions/${team.competition.slug}`}>{team.competition.title}</Link>
        {team.competition.deadline && <> · hạn {formatDeadline(team.competition.deadline)}</>}
      </p>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight">{team.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-2">
            <span className="tabular">{team.members.length}/{team.max_members} thành viên</span>
            {team.status === "complete" ? <Badge tone="good">Đã đủ thành viên</Badge> : open ? <Badge tone="brand">Đang tuyển</Badge> : <Badge>Đóng tuyển</Badge>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!is_member && open && (loggedIn ? <Button onClick={() => setJoinOpen(true)}>Xin tham gia</Button> : <Link className="link self-center text-sm" href={`/login?next=/teams/${team.id}`}>Đăng nhập để xin tham gia</Link>)}
          {team.visibility === "public" && (
            <Button variant="secondary" onClick={() => navigator.clipboard.writeText(`${location.origin}/r/${team.slug}`).then(() => toast("good", "Đã sao chép liên kết tuyển thành viên."))}>
              <Share2 className="size-4" /> Chia sẻ
            </Button>
          )}
          {is_owner && (
            <Button variant="secondary" onClick={() => act(() => apiSend("PATCH", `/api/teams/${team.id}`, { recruitment_open: !team.recruitment_open }), team.recruitment_open ? "Đã đóng tuyển." : "Đã mở tuyển.")}>
              {team.recruitment_open ? <><Lock className="size-4" /> Đóng tuyển</> : <><Unlock className="size-4" /> Mở tuyển</>}
            </Button>
          )}
        </div>
      </div>

      {/* Manual activation: the chat polls and Team Composer computes, so arrow keys should not open them in passing. */}
      <Tabs value={tab} onValueChange={setTab} items={tabs} activation="manual" className="mt-6">
        {is_member && (
          <TabPanel value="chat">
            <div className="max-w-3xl">
              <TeamChat teamId={team.id} onRead={() => mutate()} />
            </div>
          </TabPanel>
        )}
        <TabPanel value="overview">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="space-y-8">
              {(team.idea || team.looking_for) && (
                <section>
                  <SectionTitle>Ý tưởng</SectionTitle>
                  {team.idea && <p className="whitespace-pre-line text-[15px] leading-relaxed">{team.idea}</p>}
                  {team.looking_for && <p className="mt-2 text-sm text-ink-2"><span className="text-ink-3">Đang tìm: </span>{team.looking_for}</p>}
                </section>
              )}
              <section>
                <SectionTitle
                  action={
                    is_owner && (
                      <div className="flex gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setRecruitOpen(true)}>Soạn mô tả tuyển</Button>
                        <Button size="sm" variant="secondary" onClick={() => setRolesOpen(true)}>Chỉnh vai trò</Button>
                      </div>
                    )
                  }
                >
                  Vai trò cần có
                </SectionTitle>
                {team.roles.length === 0 ? (
                  <p className="text-sm text-ink-3">Đội chưa khai báo vai trò.{is_owner && " Thêm vai trò để Team Composer gợi ý đúng người."}</p>
                ) : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {team.roles.map((r) => (
                      <li key={r.id} className="rounded-md border border-line bg-surface px-3.5 py-3">
                        <p className="flex items-baseline justify-between gap-2">
                          <span className="font-medium">{r.title}</span>
                          <span className="tabular text-[13px] text-ink-3">{r.filled}/{r.slots}</span>
                        </p>
                        <p className="mt-1 text-[13px] text-ink-3">{r.skills.map((s) => s.name).filter(Boolean).join(" · ")}</p>
                        {r.notes && <p className="mt-1.5 whitespace-pre-line text-[13px] text-ink-2">{r.notes}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
            <aside className="space-y-8">
              <section>
                <SectionTitle>Thành viên</SectionTitle>
                <ul className="space-y-3">
                  {team.members.map((m) => (
                    <li key={m.user_id} className="flex items-start gap-3">
                      <Avatar name={m.display_name} size={36} />
                      <div className="min-w-0 flex-1 text-sm">
                        <Link href={`/u/${m.handle}`} className="font-medium hover:underline">{m.display_name}</Link>
                        {m.is_owner && <Crown className="ml-1 inline size-3.5 text-accent" aria-label="Trưởng nhóm" />}
                        <p className="text-[13px] text-ink-3">{m.role_title ?? "Chưa phân vai trò"}</p>
                        {m.contact && <p className="text-[13px] text-ink-2">{m.contact}</p>}
                      </div>
                      {is_owner && !m.is_owner && (
                        <Select aria-label={`Thao tác với ${m.display_name}`} className="h-8 w-auto text-[12px]" value="" onChange={(e) => {
                          const v = e.target.value;
                          if (v === "remove" && confirm(`Mời ${m.display_name} rời đội?`)) act(() => apiSend("POST", `/api/teams/${team.id}/remove-member`, { user_id: m.user_id }), "Đã cập nhật thành viên.");
                          if (v === "owner" && confirm(`Chuyển quyền trưởng nhóm cho ${m.display_name}?`)) act(() => apiSend("POST", `/api/teams/${team.id}/transfer`, { user_id: m.user_id }), "Đã chuyển quyền trưởng nhóm.");
                          if (v.startsWith("role:")) act(() => apiSend("POST", `/api/teams/${team.id}/member-role`, { user_id: m.user_id, team_role_id: v.slice(5) }), "Đã gán vai trò.");
                        }}>
                          <option value="">Thao tác…</option>
                          {team.roles.map((r) => <option key={r.id} value={`role:${r.id}`}>Gán: {r.title}</option>)}
                          <option value="owner">Chuyển trưởng nhóm</option>
                          <option value="remove">Mời rời đội</option>
                        </Select>
                      )}
                    </li>
                  ))}
                </ul>
                {is_member && (
                  <p className="mt-3 text-[12px] text-ink-3">Thông tin liên hệ chỉ hiển thị giữa các thành viên trong đội.</p>
                )}
              </section>
              {team.eligibility && <TeamEligibility e={team.eligibility} />}
              {is_member && (
                <Button variant="ghost" size="sm" onClick={() => confirm("Rời đội này?") && act(() => apiSend("POST", `/api/teams/${team.id}/leave`).then(() => router.push("/me/teams")), "Bạn đã rời đội.")}>
                  Rời đội
                </Button>
              )}
              {!is_member && loggedIn && <Button variant="ghost" size="sm" onClick={() => setReport(true)}>Báo cáo đội này</Button>}
            </aside>
          </div>
        </TabPanel>
        <TabPanel value="composer">
          {tab === "composer" && is_member && (
            <>
              <p className="mb-3 text-[13px] text-ink-3">
                <button type="button" className="link" onClick={() => assistant.openWith("Đội của mình còn thiếu kỹ năng gì?")}>Hỏi trợ lý</button> về kỹ năng đội còn thiếu và cách tuyển thêm.
              </p>
              <Composer team={team} onInvited={() => mutate()} />
            </>
          )}
        </TabPanel>
        <TabPanel value="applications"><Applications team={team} onChanged={() => mutate()} /></TabPanel>
      </Tabs>

      <JoinDialog team={team} open={joinOpen} onOpenChange={setJoinOpen} onDone={() => mutate()} />
      {is_owner && <RolesEditor team={team} open={rolesOpen} onOpenChange={setRolesOpen} onSaved={() => mutate()} />}
      {is_owner && <RecruitmentDialog team={team} open={recruitOpen} onOpenChange={setRecruitOpen} onSaved={() => mutate()} />}
      <ReportDialog open={report} onOpenChange={setReport} targetType="team" targetId={team.id} />
    </div>
  );
}

function TeamEligibility({ e }: { e: NonNullable<TeamView["eligibility"]> }) {
  const v = VERDICT[e.status];
  return (
    <section>
      <SectionTitle>Điều kiện của đội</SectionTitle>
      <p className={`flex items-center gap-1.5 text-sm font-medium ${v.tone}`}><v.Icon className="size-4" aria-hidden />
        {e.status === "eligible" ? "Đội đủ điều kiện tham gia" : e.status === "ineligible" ? "Đội không đủ điều kiện tham gia" : v.personal}
      </p>
      <ul className="mt-2 space-y-1 text-[13px] text-ink-2">
        {e.rules.map((r, i) => <li key={i}>{r.status === "met" ? "✓" : r.status === "not_met" ? "✕" : "?"} {r.message}</li>)}
      </ul>
    </section>
  );
}

function JoinDialog({ team, open, onOpenChange, onDone }: { team: TeamView; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const toast = useToast();
  const [role, setRole] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    try {
      await apiSend("POST", `/api/teams/${team.id}/join-requests`, { role_id: role || null, message: message || null });
      toast("good", "Đã gửi yêu cầu. Trưởng nhóm sẽ phản hồi trong mục Lời mời.");
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Xin tham gia ${team.name}`} description="Trưởng nhóm sẽ thấy hồ sơ công khai và lời nhắn của bạn. Thông tin liên hệ chỉ chia sẻ khi bạn được nhận."
      footer={<Button loading={busy} onClick={send}>Gửi yêu cầu</Button>}>
      <div className="space-y-4">
        {team.roles.length > 0 && (
          <Field label="Vai trò muốn đảm nhận" htmlFor="jr" optional>
            <Select id="jr" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Chưa chọn</option>
              {team.roles.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Lời nhắn" htmlFor="jm" optional><Textarea id="jm" rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function Applications({ team, onChanged }: { team: TeamView; onChanged: () => void }) {
  const toast = useToast();
  const pending = team.pending ?? [];
  async function act(a: ApplicationView, action: "accept" | "decline" | "withdraw") {
    try {
      await apiSend("POST", `/api/applications/${a.id}/${action}`);
      toast("good", action === "accept" ? `${a.user.display_name} đã vào đội.` : "Đã cập nhật.");
      onChanged();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }
  if (pending.length === 0) return <EmptyState title="Chưa có yêu cầu hay lời mời đang chờ">Dùng Team Composer để tìm và mời ứng viên phù hợp.</EmptyState>;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
      {pending.map((a) => (
        <li key={a.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 text-sm">
            <p>
              <Link href={`/u/${a.user.handle}`} className="font-medium hover:underline">{a.user.display_name}</Link>
              <span className="text-ink-3"> · {a.direction === "request" ? "xin tham gia" : "đã được mời"}{a.role ? ` · ${a.role}` : ""} · {timeAgo(a.created_at)}</span>
            </p>
            {a.message && <p className="text-[13px] text-ink-2">“{a.message}”</p>}
          </div>
          {a.direction === "request" ? (
            <div className="flex gap-2">
              <Button size="sm" onClick={() => act(a, "accept")}>Nhận vào đội</Button>
              <Button size="sm" variant="ghost" onClick={() => act(a, "decline")}>Từ chối</Button>
            </div>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => act(a, "withdraw")}>Thu hồi lời mời</Button>
          )}
        </li>
      ))}
      <li className="px-4 py-2"><Note tone="info">Thành viên chỉ vào đội khi cả hai bên đồng ý. Nếu đội đầy trước khi ai đó chấp nhận, lời mời còn lại tự động bị hủy.</Note></li>
    </ul>
  );
}

export default function Page() {
  return <Suspense><TeamPage /></Suspense>;
}
