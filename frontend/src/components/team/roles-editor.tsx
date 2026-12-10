"use client";

import { Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { Confirm, Dialog } from "@/components/overlay";
import { SkillPicker } from "@/components/profile-fields";
import { useToast } from "@/components/toast";
import { Button, Input, Select, Textarea } from "@/components/ui";
import { ApiError, apiSend } from "@/lib/api";
import type { Role, TeamView } from "@/lib/types";

type Draft = { id: string | null; title: string; role_key: string | null; slots: number; notes: string; skills: { skill_id: number; name: string; importance: string }[] };

export const IMPORTANCE_LABEL: Record<string, string> = { critical: "Bắt buộc", important: "Quan trọng", nice: "Nên có" };

export function RolesEditor(props: { team: TeamView; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  // Mounting on open seeds the draft from the latest saved roles.
  return props.open ? <RolesEditorBody {...props} /> : null;
}

function RolesEditorBody({ team, open, onOpenChange, onSaved }: { team: TeamView; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: templates } = useSWR<{ items: Role[] }>("/api/roles");
  const [roles, setRoles] = useState<Draft[]>(() => team.roles.map((r) => ({ id: r.id, title: r.title, role_key: r.role_key, slots: r.slots, notes: r.notes ?? "", skills: r.skills.map((s) => ({ skill_id: s.skill_id, name: s.name ?? String(s.skill_id), importance: s.importance })) })));
  const [busy, setBusy] = useState(false);
  // Roles someone holds or applied for, returned by the server when the edit would remove them.
  const [inUse, setInUse] = useState<{ title: string; members: number; pending_applications: number }[] | null>(null);

  const update = (i: number, patch: Partial<Draft>) => setRoles((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function applyTemplate(i: number, key: string) {
    const t = templates?.items.find((x) => x.key === key);
    if (!t) return update(i, { role_key: null });
    update(i, { role_key: key, title: roles[i].title || t.name, skills: t.skills.map((s) => ({ skill_id: s.skill_id, name: s.name, importance: s.importance })) });
  }

  // Roles keep their id, so the people holding them and the applications for them stay attached.
  async function save(confirmRemovals = false) {
    setBusy(true);
    try {
      await apiSend("PUT", `/api/teams/${team.id}/roles`, {
        roles: roles.filter((r) => r.title.trim()).map((r) => ({ id: r.id, title: r.title.trim(), role_key: r.role_key, slots: r.slots, notes: r.notes.trim() || null, skills: r.skills.map((s) => ({ skill_id: s.skill_id, importance: s.importance })) })),
        version: team.roles_version ?? null,
        confirm_removals: confirmRemovals,
      });
      toast("good", "Đã lưu vai trò.");
      setInUse(null);
      onOpenChange(false);
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.code === "roles_in_use" && !confirmRemovals) {
        setInUse((e.details as { roles: { title: string; members: number; pending_applications: number }[] }).roles);
        return;
      }
      if (e instanceof ApiError && e.code === "roles_changed") onSaved();
      toast("bad", (e as Error).message);
      if (confirmRemovals) throw e;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} wide title="Vai trò và kỹ năng cần tuyển"
      description="Mỗi người đảm nhận một vai trò chính. Mức “Bắt buộc” được tính trọng số cao nhất khi gợi ý ứng viên."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Hủy</Button><Button loading={busy} onClick={() => save()}>Lưu vai trò</Button></>}>
      <div className="space-y-4">
        {roles.map((r, i) => (
          <fieldset key={i} className="rounded-md border border-line p-3">
            <legend className="sr-only">Vai trò {i + 1}</legend>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input aria-label="Tên vai trò" placeholder="Tên vai trò" value={r.title} onChange={(e) => update(i, { title: e.target.value })} />
              <Select aria-label="Mẫu vai trò" className="sm:w-56" value={r.role_key ?? ""} onChange={(e) => applyTemplate(i, e.target.value)}>
                <option value="">Không dùng mẫu</option>
                {templates?.items.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
              </Select>
              <Input aria-label="Số người" type="number" min={1} max={10} className="sm:w-20" value={r.slots} onChange={(e) => update(i, { slots: Math.max(1, Number(e.target.value)) })} />
              <Button variant="ghost" onClick={() => setRoles(roles.filter((_, j) => j !== i))} aria-label={`Xóa vai trò ${r.title}`}><Trash2 className="size-4" /></Button>
            </div>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {r.skills.map((s, k) => (
                <li key={s.skill_id} className="flex items-center gap-1 rounded-sm bg-surface-2 py-0.5 pl-2 pr-1 text-[13px]">
                  {s.name}
                  <select aria-label={`Mức độ cần ${s.name}`} className="bg-transparent text-[12px] text-ink-3" value={s.importance}
                    onChange={(e) => update(i, { skills: r.skills.map((x, m) => (m === k ? { ...x, importance: e.target.value } : x)) })}>
                    {Object.entries(IMPORTANCE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <button aria-label={`Bỏ ${s.name}`} className="rounded p-0.5 text-ink-3 hover:text-ink" onClick={() => update(i, { skills: r.skills.filter((_, m) => m !== k) })}><X className="size-3.5" /></button>
                </li>
              ))}
            </ul>
            <Textarea
              aria-label={`Ghi chú tuyển cho vai trò ${r.title || i + 1}`}
              placeholder="Ghi chú tuyển, không bắt buộc. Ví dụ: ưu tiên người từng thuyết trình bằng tiếng Anh."
              className="mt-2"
              rows={2}
              maxLength={1000}
              value={r.notes}
              onChange={(e) => update(i, { notes: e.target.value })}
            />
            <div className="mt-2">
              <SkillPicker exclude={r.skills.map((s) => s.skill_id)} onPick={(s) => update(i, { skills: [...r.skills, { skill_id: s.id, name: s.name_vi ?? s.name, importance: "important" }] })} />
            </div>
          </fieldset>
        ))}
        {roles.length < 10 && (
          <Button variant="secondary" size="sm" onClick={() => setRoles([...roles, { id: null, title: "", role_key: null, slots: 1, notes: "", skills: [] }])}><Plus className="size-3.5" /> Thêm vai trò</Button>
        )}
      </div>
      <Confirm
        open={inUse !== null}
        onOpenChange={(o) => !o && setInUse(null)}
        danger
        title="Bỏ vai trò đang có người?"
        confirmLabel="Bỏ vai trò và lưu"
        onConfirm={() => save(true)}
        description={`${(inUse ?? [])
          .map((r) => `${r.title} (${[r.members && `${r.members} người đảm nhận`, r.pending_applications && `${r.pending_applications} đơn đang chờ`].filter(Boolean).join(", ")})`)
          .join("; ")}. Người đảm nhận sẽ chưa có vai trò; đơn đang chờ vẫn giữ nhưng không gắn vai trò.`}
      />
    </Dialog>
  );
}
