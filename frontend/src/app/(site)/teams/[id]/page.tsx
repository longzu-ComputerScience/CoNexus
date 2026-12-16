"use client";

import { Crown, Lock, Share2, Unlock } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import useSWR from "swr";

import { useAssistant, useAssistantSubject } from "@/components/assistant/session";
import { TeamVerdict } from "@/components/eligibility-verdict";
import { ReportDialog } from "@/components/hub/actions";
import { failureShown, LoadFailed } from "@/components/load-failed";
import { Confirm, Dialog, Tabs, TabPanel } from "@/components/overlay";
import { ApplicationActions } from "@/components/team/application-actions";
import { TeamChat } from "@/components/team/chat";
import { MemberList } from "@/components/team/members";
import { RecruitmentDialog } from "@/components/team/recruitment";
import { RolesEditor } from "@/components/team/roles-editor";
import { TeamTopic } from "@/components/team/topic";
import { useToast } from "@/components/toast";
import { Badge, Button, EmptyState, Field, Note, SectionTitle, Select, Skeleton, Textarea } from "@/components/ui";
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
  const [leaving, setLeaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const assistant = useAssistant();
  // A team already on screen stays when a refresh fails for a passing reason; a refusal (401, 403, 404) removes it,
  // with every action it offered and the assistant's context.
  const failed = failureShown(error, Boolean(team));
  // A member asks about their own team (the server checks membership again); anyone else about its competition.
  useAssistantSubject(
    !team || failed
      ? null
      : team.viewer.is_member
        ? { kind: "team", teamId: team.id, label: team.name }
        : { kind: "competition", slug: team.competition.slug, label: team.competition.title },
  );

  // "Not found" only when the API says so. Any other failure says what happened and, when it may pass, offers a retry.
  if (failed) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        {error instanceof ApiError && error.status === 404 ? (
          <EmptyState title="Không tìm thấy đội">Đội không tồn tại hoặc chỉ hiển thị với thành viên.</EmptyState>
        ) : (
          <LoadFailed error={error} retry={() => mutate()} />
        )}
      </div>
    );
  }
  if (!team) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-10"><Skeleton className="h-24" /><Skeleton className="h-64" /></div>;

  const { is_member, is_owner } = team.viewer;
  const open = team.recruitment_open && team.members.length < team.max_members;
  async function toggleRecruitment() {
    if (toggling) return;
    setToggling(true);
    try {
      await apiSend("PATCH", `/api/teams/${team!.id}`, { recruitment_open: !team!.recruitment_open });
      await mutate();
      toast("good", team!.recruitment_open ? "Đã đóng tuyển." : "Đã mở tuyển.");
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setToggling(false);
    }
  }
  async function leave() {
    try {
      await apiSend("POST", `/api/teams/${team!.id}/leave`);
      toast("good", alone ? "Bạn đã rời đội và đội đã giải tán." : "Bạn đã rời đội.");
      router.push("/me/teams");
    } catch (e) {
      toast("bad", (e as Error).message);
      throw e;
    }
  }
  // The owner of a team with other members must hand it over first (the server refuses otherwise); the last member
  // leaving disbands the team.
  const alone = team.members.length === 1;
  const leaderRole = team.members.find((m) => m.is_owner)?.team_role_id ?? null;
  const mustTransfer = is_owner && !alone;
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
            <Button variant="secondary" loading={toggling} onClick={toggleRecruitment}>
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
                <TeamTopic team={team} onChanged={() => mutate()} />
                {team.roles.length === 0 ? (
                  <p className="text-sm text-ink-3">Đội chưa khai báo vai trò.{is_owner && " Thêm vai trò để Team Composer gợi ý đúng người."}</p>
                ) : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {team.roles.map((r) => (
                      <li key={r.id} className="rounded-md border border-line bg-surface px-3.5 py-3">
                        <p className="flex items-baseline justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5 font-medium">
                            {r.id === leaderRole && <Crown className="size-3.5 shrink-0 self-center text-accent" role="img" aria-label="Trưởng nhóm đảm nhận vai trò này"><title>Trưởng nhóm đảm nhận vai trò này</title></Crown>}
                            {r.title}
                          </span>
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
                <MemberList team={team} onChanged={() => mutate()} />
              </section>
              {team.eligibility && (
                <section>
                  <SectionTitle>Điều kiện của đội</SectionTitle>
                  <TeamVerdict e={team.eligibility} competitionHref={`/competitions/${team.competition.slug}`} />
                </section>
              )}
              {is_member && <Button variant="ghost" size="sm" onClick={() => setLeaving(true)}>Rời đội</Button>}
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
      {is_member && (
        <Confirm
          open={leaving}
          onOpenChange={setLeaving}
          title={mustTransfer ? "Chuyển quyền trưởng nhóm trước khi rời đội" : "Rời đội này?"}
          description={
            mustTransfer
              ? "Đội vẫn còn thành viên khác. Chọn một người trong danh sách thành viên, mở menu bên cạnh tên họ và chuyển quyền trưởng nhóm; sau đó bạn có thể rời đội."
              : alone
                ? "Bạn là thành viên duy nhất: rời đội sẽ giải tán đội, đóng tuyển và hủy các lời mời đang chờ."
                : "Bạn sẽ không còn xem được trò chuyện và thông tin liên hệ của đội. Bạn có thể xin tham gia lại nếu đội còn tuyển."
          }
          confirmLabel={alone ? "Rời và giải tán đội" : "Rời đội"}
          danger
          onConfirm={mustTransfer ? undefined : leave}
        />
      )}
    </div>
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
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  async function withdraw(a: ApplicationView) {
    if (withdrawing) return;
    setWithdrawing(a.id);
    try {
      await apiSend("POST", `/api/applications/${a.id}/withdraw`);
      toast("good", "Đã thu hồi lời mời.");
      onChanged();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setWithdrawing(null);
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
            <ApplicationActions app={a} kind="review" onDone={onChanged} />
          ) : (
            <Button size="sm" variant="ghost" loading={withdrawing === a.id} disabled={withdrawing !== null} onClick={() => withdraw(a)}>Thu hồi lời mời</Button>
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
