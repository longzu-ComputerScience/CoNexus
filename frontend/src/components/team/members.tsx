"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, Crown, Loader2, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Confirm } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Avatar } from "@/components/ui";
import { apiSend } from "@/lib/api";
import type { TeamMemberView, TeamView } from "@/lib/types";

type Pending = { kind: "owner" | "remove"; member: TeamMemberView } | null;

const ITEM =
  "flex cursor-pointer items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-ink-2 outline-none " +
  "data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink data-[disabled]:cursor-default data-[disabled]:opacity-50";

/**
 * Members with their role and contact. The owner's actions sit behind one small button per row, so the name, role
 * and contact keep the row's width (a native select sized itself to its longest option and squeezed them). Assigning
 * a role applies at once and can be changed back; handing over the team or removing someone is asked first.
 */
export function MemberList({ team, onChanged }: { team: TeamView; onChanged: () => unknown }) {
  const toast = useToast();
  const { is_member, is_owner } = team.viewer;
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  async function assign(m: TeamMemberView, roleId: string) {
    if (busy || (m.team_role_id ?? "") === roleId) return;
    setBusy(m.user_id);
    try {
      await apiSend("POST", `/api/teams/${team.id}/member-role`, { user_id: m.user_id, team_role_id: roleId || null });
      await onChanged();
      toast("good", roleId ? `Đã gán vai trò cho ${m.display_name}.` : `${m.display_name} chưa được phân vai trò.`);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function confirmPending() {
    if (!pending) return;
    const { kind, member: m } = pending;
    try {
      if (kind === "owner") await apiSend("POST", `/api/teams/${team.id}/transfer`, { user_id: m.user_id });
      else await apiSend("POST", `/api/teams/${team.id}/remove-member`, { user_id: m.user_id });
      toast("good", kind === "owner" ? `${m.display_name} là trưởng nhóm mới.` : `${m.display_name} không còn trong đội.`);
      await onChanged();
    } catch (e) {
      toast("bad", (e as Error).message);
      throw e;
    }
  }

  return (
    <>
      <ul className="space-y-4">
        {team.members.map((m) => (
          <li key={m.user_id} className="flex items-start gap-3">
            <Avatar name={m.display_name} size={36} />
            <div className="min-w-0 flex-1 text-sm">
              <p className="[overflow-wrap:anywhere]">
                <Link href={`/u/${m.handle}`} className="font-medium hover:underline">{m.display_name}</Link>
                {m.is_owner && <Crown className="ml-1 inline size-3.5 align-[-2px] text-accent" aria-label="Trưởng nhóm" />}
              </p>
              <p className="text-[13px] text-ink-3">{m.role_title ?? "Chưa phân vai trò"}</p>
              {m.contact && <p className="whitespace-pre-line text-[13px] text-ink-2 [overflow-wrap:anywhere]">{m.contact}</p>}
            </div>
            {is_owner && (team.roles.length > 0 || !m.is_owner) && (
              <Menu.Root modal={false}>
                <Menu.Trigger
                  disabled={busy === m.user_id}
                  aria-label={`Thao tác với ${m.display_name}`}
                  className="-mr-1.5 grid size-8 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand data-[state=open]:bg-surface-2 data-[state=open]:text-ink"
                >
                  {busy === m.user_id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <MoreHorizontal className="size-4" aria-hidden />}
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content align="end" sideOffset={4} collisionPadding={12} className="z-50 min-w-56 max-w-[min(20rem,calc(100vw-24px))] rounded-md border border-line bg-surface p-1 shadow-pop animate-in">
                    {team.roles.length > 0 && (
                      <>
                        <Menu.Label className="px-2.5 pb-1 pt-1.5 text-[12px] font-medium text-ink-3">Vai trò</Menu.Label>
                        <Menu.RadioGroup value={m.team_role_id ?? ""} onValueChange={(v) => assign(m, v)}>
                          {team.roles.map((r) => (
                            <Menu.RadioItem key={r.id} value={r.id} className={ITEM}>
                              <span className="grid size-4 shrink-0 place-items-center">
                                <Menu.ItemIndicator><Check className="size-4 text-brand" aria-hidden /></Menu.ItemIndicator>
                              </span>
                              <span className="min-w-0 flex-1 truncate">{r.title}</span>
                              <span className="tabular text-[12px] text-ink-3">{r.filled}/{r.slots}</span>
                            </Menu.RadioItem>
                          ))}
                          <Menu.RadioItem value="" className={ITEM}>
                            <span className="grid size-4 shrink-0 place-items-center">
                              <Menu.ItemIndicator><Check className="size-4 text-brand" aria-hidden /></Menu.ItemIndicator>
                            </span>
                            Chưa phân vai trò
                          </Menu.RadioItem>
                        </Menu.RadioGroup>
                      </>
                    )}
                    {!m.is_owner && (
                      <>
                        {team.roles.length > 0 && <Menu.Separator className="my-1 h-px bg-line" />}
                        <Menu.Item className={ITEM} onSelect={() => setPending({ kind: "owner", member: m })}>Chuyển quyền trưởng nhóm…</Menu.Item>
                        <Menu.Item className={`${ITEM} text-bad data-[highlighted]:bg-bad-soft data-[highlighted]:text-bad`} onSelect={() => setPending({ kind: "remove", member: m })}>
                          Mời rời đội…
                        </Menu.Item>
                      </>
                    )}
                  </Menu.Content>
                </Menu.Portal>
              </Menu.Root>
            )}
          </li>
        ))}
      </ul>
      {is_member && <p className="mt-3 text-[12px] text-ink-3">Thông tin liên hệ chỉ hiển thị giữa các thành viên trong đội.</p>}
      <Confirm
        open={pending !== null}
        onOpenChange={(o) => !o && setPending(null)}
        title={pending?.kind === "owner" ? `Chuyển quyền trưởng nhóm cho ${pending.member.display_name}?` : `Mời ${pending?.member.display_name ?? ""} rời đội?`}
        description={
          pending?.kind === "owner"
            ? `${pending.member.display_name} sẽ duyệt thành viên, chỉnh vai trò và mở hoặc đóng tuyển. Bạn ở lại đội với tư cách thành viên và không tự lấy lại quyền được.`
            : `${pending?.member.display_name ?? ""} sẽ không còn xem được trò chuyện và thông tin liên hệ của đội, và sẽ nhận thông báo. Họ có thể xin tham gia lại nếu đội còn tuyển.`
        }
        confirmLabel={pending?.kind === "owner" ? "Chuyển quyền" : "Mời rời đội"}
        danger={pending?.kind === "remove"}
        onConfirm={confirmPending}
      />
    </>
  );
}
