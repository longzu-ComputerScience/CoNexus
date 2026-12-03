"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";

import { Dialog } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { ApiError, apiSend } from "@/lib/api";
import type { TeamView } from "@/lib/types";

type Draft = {
  target: "team" | "role";
  role_id: string | null;
  draft: string;
  mode: string;
  base: string | null;
  facts: { skills_wanted: string[]; roles_with_gaps: { role: string; skills: string[] }[]; open_slots: number };
};
type Pref = { text: string; required: boolean };

/**
 * Recruitment text for the whole team or one role. The draft is built from the team's skill gaps and the
 * preferences typed here; it is saved only when the leader confirms, and never over a newer edit.
 */
export function RecruitmentDialog({ team, open, onOpenChange, onSaved, initialRole }: { team: TeamView; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void; initialRole?: string | null }) {
  return open ? <Body team={team} onOpenChange={onOpenChange} onSaved={onSaved} initialRole={initialRole ?? null} /> : null;
}

function Body({ team, onOpenChange, onSaved, initialRole }: { team: TeamView; onOpenChange: (o: boolean) => void; onSaved: () => void; initialRole: string | null }) {
  const toast = useToast();
  const [target, setTarget] = useState<string>(initialRole ?? "team");
  const [prefs, setPrefs] = useState<Pref[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"draft" | "save" | null>(null);
  const role = team.roles.find((r) => r.id === target);
  const current = role ? role.notes : team.looking_for;

  async function generate() {
    setBusy("draft");
    try {
      const d = await apiSend<Draft>("POST", `/api/teams/${team.id}/recruitment/draft`, {
        role_id: role?.id ?? null,
        preferences: prefs.filter((p) => p.text.trim().length >= 2).map((p) => ({ text: p.text.trim(), required: p.required })),
      });
      setDraft(d);
      setText(d.draft);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!draft) return;
    setBusy("save");
    try {
      await apiSend("PUT", `/api/teams/${team.id}/recruitment`, { role_id: draft.role_id, text, base: draft.base });
      toast("good", role ? `Đã lưu mô tả cho vai trò ${role.title}.` : "Đã lưu mô tả tuyển của đội.");
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast("bad", e instanceof ApiError && e.code === "changed" ? "Nội dung đã được sửa ở nơi khác. Đóng và mở lại để xem bản mới nhất." : (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      wide
      title="Soạn mô tả tuyển thành viên"
      description="Bản nháp dựa trên kỹ năng đội còn thiếu và các ưu tiên bạn ghi dưới đây. Chỉ lưu khi bạn bấm Lưu."
      footer={
        draft ? (
          <>
            <Button variant="ghost" onClick={() => setDraft(null)}>Bỏ bản nháp</Button>
            {/* The template gives the same text again; only a model can usefully regenerate (it replaces edits). */}
            {draft.mode !== "template" && <Button variant="secondary" loading={busy === "draft"} onClick={generate}>Tạo lại</Button>}
            <Button loading={busy === "save"} disabled={!text.trim()} onClick={save}>Lưu</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Đóng</Button>
            <Button loading={busy === "draft"} onClick={generate}>Tạo bản nháp</Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <Field label="Soạn cho" htmlFor="rec-target">
          <Select id="rec-target" value={target} disabled={Boolean(draft)} onChange={(e) => setTarget(e.target.value)}>
            <option value="team">Cả đội (hiện ở trang tuyển)</option>
            {team.roles.map((r) => <option key={r.id} value={r.id}>Vai trò {r.title}</option>)}
          </Select>
        </Field>
        {current && !draft && <p className="text-[13px] text-ink-3">Đang lưu: “{current}”</p>}

        {!draft && (
          <div>
            <p className="text-sm font-medium text-ink">Điều đội muốn ở ứng viên <span className="font-normal text-ink-3">(không bắt buộc)</span></p>
            <p className="text-[13px] text-ink-3">Chỉ ghi điều đội thật sự cần. Bản nháp không tự thêm yêu cầu nào khác.</p>
            <ul className="mt-2 space-y-2">
              {prefs.map((p, i) => (
                <li key={i} className="flex flex-col gap-2 sm:flex-row">
                  <Input aria-label={`Điều mong muốn ${i + 1}`} placeholder="Ví dụ: trình bày được bằng tiếng Anh" maxLength={200} value={p.text} onChange={(e) => setPrefs(prefs.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                  <Select aria-label={`Mức độ của điều ${i + 1}`} className="sm:w-36" value={p.required ? "required" : "preferred"} onChange={(e) => setPrefs(prefs.map((x, j) => (j === i ? { ...x, required: e.target.value === "required" } : x)))}>
                    <option value="preferred">Ưu tiên</option>
                    <option value="required">Bắt buộc</option>
                  </Select>
                  <Button variant="ghost" aria-label={`Bỏ điều ${i + 1}`} onClick={() => setPrefs(prefs.filter((_, j) => j !== i))}><X className="size-4" /></Button>
                </li>
              ))}
            </ul>
            {prefs.length < 6 && (
              <Button variant="secondary" size="sm" className="mt-2" onClick={() => setPrefs([...prefs, { text: "", required: false }])}><Plus className="size-3.5" /> Thêm điều mong muốn</Button>
            )}
          </div>
        )}

        {draft && (
          <div className="space-y-2">
            {draft.facts.skills_wanted.length > 0 && (
              <p className="text-[13px] text-ink-3">Kỹ năng đội còn thiếu: {draft.facts.skills_wanted.join(", ")}</p>
            )}
            <label htmlFor="rec-text" className="text-sm font-medium text-ink">Bản nháp</label>
            <Textarea id="rec-text" rows={7} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
            <p className="text-[12.5px] text-ink-3">{draft.mode === "template" ? "Soạn theo mẫu từ dữ liệu của đội." : "Mô hình AI viết lại từ dữ liệu của đội; hãy đọc lại trước khi lưu."} {text.length}/1000</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}
