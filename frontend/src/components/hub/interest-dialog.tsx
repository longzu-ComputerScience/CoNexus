"use client";

import { useState } from "react";
import useSWR from "swr";

import { Dialog } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Button, Field, Select, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import type { CompetitionDetail, Role } from "@/lib/types";

export type Interest = NonNullable<NonNullable<CompetitionDetail["me"]>["interest"]>;

/**
 * The three ways to take part. "pool" is the one way into the teammate list: it is saved as `seeking_team` with
 * `visible_in_pool: true`; the other two are saved with `visible_in_pool: false`.
 */
type Choice = "pool" | "interested" | "not_seeking";

export const INTEREST_OPTIONS: { value: Choice; label: string; hint: string }[] = [
  { value: "pool", label: "Tham gia danh sách tìm đội", hint: "Đội đang tuyển có thể thấy và mời bạn" },
  { value: "interested", label: "Chỉ quan tâm", hint: "Nhận nhắc hạn và cập nhật, không hiện trong danh sách tìm đội." },
  { value: "not_seeking", label: "Không còn tìm đội", hint: "" },
];

/** Statuses the API lets into the teammate pool (`visible_in_pool` is kept only for these). */
export const POOL_STATUSES = ["seeking_team", "open_to_invites"];

/** What the dialog opens on: what was saved, or nothing chosen yet (a status this dialog does not offer included). */
function savedChoice(i: Interest | null): Choice | null {
  if (!i) return null;
  if (inPool(i)) return "pool";
  return i.status === "interested" || i.status === "not_seeking" ? i.status : null;
}

/** The saved interest puts this person in the competition's teammate pool. */
export function inPool(i: Interest | null | undefined): boolean {
  return Boolean(i?.visible_in_pool && POOL_STATUSES.includes(i.status));
}

type Visibility = "public" | "members" | "hidden";

/**
 * Who can see the person's profile (Cài đặt → Quyền riêng tư). Choosing "Tham gia danh sách tìm đội" puts them in the list,
 * but the server shows each entry only to people allowed to see that profile; undefined while unknown.
 */
export function useProfileVisibility(): Visibility | undefined {
  return useSWR<{ visibility: Visibility }>("/api/me/profile").data?.visibility;
}

/** Who will find the person in the list, given their profile visibility: joining alone does not decide it. */
export function poolAudience(v: Visibility | undefined): string {
  if (v === "hidden")
    return "Hồ sơ của bạn đang chỉ hiện với đồng đội và người đã kết nối, nên người khác chưa thấy bạn trong danh sách dù bạn đã tham gia.";
  if (v === "public" || v === "members") return "Thành viên đã đăng nhập xem được hồ sơ của bạn sẽ thấy bạn trong danh sách.";
  return "Ai thấy bạn trong danh sách còn tùy quyền xem hồ sơ trong Cài đặt.";
}

export const PRIVACY_SETTINGS = "/settings#privacy";

/**
 * How the person takes part in a competition on CoNexus, and whether teams may find them: nothing reaches the teammate
 * pool until they choose "Tham gia danh sách tìm đội" and press "Lưu". Opens on what was saved, with nothing chosen for
 * someone who never saved. The server keeps its rules (a confirmed e-mail to be listed, who may see a profile);
 * `onSaved` receives what it stored, or null when the interest was removed.
 */
export function InterestDialog({
  slug,
  current,
  emailVerified,
  onClose,
  onSaved,
}: {
  slug: string;
  current: Interest | null;
  emailVerified: boolean;
  onClose: () => void;
  onSaved: (saved: Interest | null) => void;
}) {
  const toast = useToast();
  const visibility = useProfileVisibility();
  // Opt-in: nothing is chosen for someone who never saved; a saved choice is shown as saved.
  const [choice, setChoice] = useState<Choice | null>(() => savedChoice(current));
  const [roles, setRoles] = useState<string[]>(current?.desired_roles ?? []);
  const [note, setNote] = useState(current?.note ?? "");
  const [saving, setSaving] = useState(false);
  const { data: roleList } = useSWR<{ items: Role[] }>("/api/roles");
  const joining = choice === "pool";
  const roleName = (key: string) => roleList?.items.find((x) => x.key === key)?.name ?? key;

  async function save() {
    if (!choice) return;
    setSaving(true);
    try {
      const saved = await apiSend<{ status: string; visible_in_pool: boolean }>("PUT", `/api/competitions/${slug}/interest`, {
        status: joining ? "seeking_team" : choice, visible_in_pool: joining, desired_roles: roles, note: note || null,
      });
      onSaved({ status: saved.status, visible_in_pool: saved.visible_in_pool, desired_roles: roles, note: note || null });
      // What was chosen, and separately who will actually see it.
      toast(
        "good",
        saved.visible_in_pool
          ? `Đã tham gia danh sách tìm đội. ${poolAudience(visibility)}`
          : "Đã lưu. Bạn không hiển thị trong danh sách tìm đội.",
      );
      onClose();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    setSaving(true);
    try {
      await apiSend("DELETE", `/api/competitions/${slug}/interest`);
      onSaved(null);
      toast("good", "Đã bỏ quan tâm.");
      onClose();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      scrollBody
      onOpenChange={(o) => !o && onClose()}
      title="Bạn muốn tham gia thế nào?"
      description="Đây không phải đăng ký dự thi với ban tổ chức. CoNexus chỉ dùng thông tin này để giúp bạn tìm đồng đội."
      footer={
        <>
          {current && <Button variant="ghost" onClick={clear} disabled={saving}>Bỏ quan tâm</Button>}
          <Button onClick={save} loading={saving} disabled={!choice}>Lưu</Button>
        </>
      }
    >
      <fieldset className="space-y-2">
        <legend className="sr-only">Cách tham gia</legend>
        {INTEREST_OPTIONS.map((o) => {
          // Being listed needs a confirmed e-mail (the API refuses it otherwise).
          const locked = o.value === "pool" && !emailVerified;
          const hint = locked ? `${o.hint}. Cần xác nhận email trước.` : o.hint;
          return (
            <div key={o.value}>
              <label
                className={`flex gap-3 rounded-md border px-3 py-2.5 ${choice === o.value ? "border-brand bg-brand-soft" : "border-line"} ${locked ? "cursor-not-allowed opacity-70" : "cursor-pointer"}`}
              >
                <input
                  type="radio"
                  name="status"
                  value={o.value}
                  checked={choice === o.value}
                  disabled={locked}
                  onChange={() => setChoice(o.value)}
                  className="mt-1 accent-[var(--brand-strong)]"
                />
                <span>
                  <span className="block text-sm font-medium">{o.label}</span>
                  {hint && <span className="block text-[13px] text-ink-3">{hint}</span>}
                </span>
              </label>
              {o.value === "pool" && joining && (
                // What people see in the list: right under the choice that puts the person there.
                <div className="mt-3 mb-4 space-y-4 pl-3">
                  <p id="pool-audience" className={`text-[13px] ${visibility === "hidden" ? "text-accent" : "text-ink-3"}`}>
                    Người xem thấy tên, chuyên ngành và kỹ năng công khai, không thấy thông tin liên hệ. {poolAudience(visibility)}{" "}
                    <a href={PRIVACY_SETTINGS} className="link whitespace-nowrap">Quyền xem hồ sơ</a>
                  </p>
                  <Field label="Vai trò bạn muốn đảm nhận" htmlFor="roles" optional>
                    <Select
                      id="roles"
                      value=""
                      onChange={(e) => e.target.value && !roles.includes(e.target.value) && roles.length < 4 && setRoles([...roles, e.target.value])}
                    >
                      <option value="">Chọn vai trò…</option>
                      {roleList?.items.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                    </Select>
                  </Field>
                  {roles.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {roles.map((r) => (
                        <button key={r} type="button" onClick={() => setRoles(roles.filter((x) => x !== r))} className="rounded-sm bg-surface-2 px-2 py-1 text-[13px] hover:bg-surface-3" aria-label={`Bỏ vai trò ${roleName(r)}`}>
                          {roleName(r)} ×
                        </button>
                      ))}
                    </div>
                  )}
                  <Field label="Lời nhắn ngắn" htmlFor="note" optional hint="Ví dụ: ý tưởng bạn muốn làm hoặc khung giờ rảnh.">
                    <Textarea id="note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
                  </Field>
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
    </Dialog>
  );
}
