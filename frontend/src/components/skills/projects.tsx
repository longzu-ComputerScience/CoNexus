"use client";

import { ArrowUpRight, FileCode2, FolderGit2, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { LoadFailed } from "@/components/load-failed";
import { Confirm, Dialog } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Button, Field, Input, Skeleton, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";

export type Project = { id: string; title: string; description: string | null; url: string | null; user_role: string | null; team_size: number | null; source: string; is_hidden: boolean; started_on: string | null; ended_on: string | null };

export const EMPTY: Omit<Project, "id" | "source"> = { title: "", description: "", url: "", user_role: "", team_size: null, is_hidden: false, started_on: null, ended_on: null };

export function Projects({ projects, error, refused, retry, editing, setEditing, onChanged, onFound }: { projects?: Project[]; error?: unknown; refused: boolean; retry: () => unknown; editing: Partial<Project> | null; setEditing: (p: Partial<Project> | null) => void; onChanged: () => Promise<unknown>; onFound: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const saving = useRef<{ dismissed: boolean } | null>(null);
  const [removing, setRemoving] = useState<Project | null>(null);
  if (refused && removing) setRemoving(null);
  function closeEditor() {
    if (saving.current) saving.current.dismissed = true;
    setEditing(null);
  }
  async function save() {
    if (!editing?.title || editing.title.length < 2 || saving.current) return;
    const attempt = { dismissed: false };
    saving.current = attempt;
    setBusy(true);
    const body = { ...EMPTY, ...editing, url: editing.url || null, description: editing.description || null, user_role: editing.user_role || null };
    delete (body as Partial<Project>).id;
    delete (body as Partial<Project>).source;
    try {
      const r = editing.id
        ? await apiSend<Project>("PATCH", `/api/me/projects/${editing.id}`, body)
        : await apiSend<Project & { suggestions: number }>("POST", "/api/me/projects", body);
      toast("good", "Đã lưu dự án.");
      if (!attempt.dismissed) setEditing(null);
      await onChanged();
      // The skills its description names are decided right away, while the project is fresh in mind.
      if (!attempt.dismissed && "suggestions" in r && r.suggestions) onFound();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      saving.current = null;
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="projects">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id="projects" className="text-[20px] font-semibold tracking-tight text-ink">Dự án</h2>
        <Button size="sm" variant="secondary" disabled={refused} onClick={() => setEditing({ ...EMPTY })}><Plus className="size-4" /> Thêm dự án</Button>
      </div>
      {!projects && (error ? <LoadFailed error={error} retry={retry} /> : (
        <div role="status" aria-busy="true" aria-label="Đang tải dự án"><Skeleton className="h-40 rounded-xl" /></div>
      ))}
      {projects?.length === 0 && (
        <button type="button" onClick={() => setEditing({ ...EMPTY })} className="w-full rounded-xl border-2 border-dashed border-line-strong px-5 py-8 text-center transition-colors hover:border-brand hover:bg-surface">
          <span className="block font-medium text-ink">Kể về một dự án bạn đã làm</span>
          <span className="mt-1 block text-sm text-ink-3">Bài tập lớn, đồ án hay sản phẩm cá nhân đều được. CoNexus sẽ tìm kỹ năng trong phần mô tả.</span>
        </button>
      )}
      {projects && projects.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
          {projects.map((p) => {
            const Icon = p.source === "github" ? FolderGit2 : FileCode2;
            return (
              <li key={p.id} className="flex items-start gap-3 p-3.5">
                <span aria-hidden className="graph-project mt-0.5 grid size-9 shrink-0 place-items-center rounded-[10px]"><Icon className="size-[18px]" /></span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium break-words text-ink">{p.url ? <a href={p.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{p.title} <ArrowUpRight aria-hidden className="inline size-3.5 text-ink-3" /></a> : p.title}</p>
                  {p.user_role && <p className="text-[13px] text-ink-2">{p.user_role}</p>}
                  {p.description && <p className="mt-0.5 line-clamp-2 break-words text-[13px] leading-relaxed text-ink-3">{p.description}</p>}
                </div>
                {p.source === "manual" && (
                  <div className="-mr-1.5 -mt-1 flex shrink-0">
                    <button type="button" onClick={() => setEditing(p)} className="grid size-9 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label={`Sửa ${p.title}`}><Pencil className="size-4" /></button>
                    <button type="button" onClick={() => setRemoving(p)} className="grid size-9 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-bad" aria-label={`Xóa ${p.title}`}><Trash2 className="size-4" /></button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Confirm open={Boolean(removing)} onOpenChange={(o) => !o && setRemoving(null)} title={`Xóa “${removing?.title ?? ""}”?`} description="Kỹ năng chỉ thấy trong dự án này cũng sẽ biến mất khỏi bản đồ." confirmLabel="Xóa dự án" danger
        onConfirm={() => apiSend("DELETE", `/api/me/projects/${removing!.id}`).then(onChanged, (e) => { toast("bad", (e as Error).message); throw e; })} />
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && closeEditor()} title={editing?.id ? "Sửa dự án" : "Thêm dự án"} wide
        footer={<><Button variant="ghost" onClick={closeEditor}>Hủy</Button><Button optimistic aria-disabled={busy || undefined} aria-busy={busy || undefined}
          disabled={!busy && (!editing?.title || editing.title.length < 2)} onClick={save}>{busy && <Loader2 aria-hidden className="size-4 animate-spin" />}Lưu</Button></>}>
        {editing && (
          <div className="space-y-4">
            <Field label="Tên dự án" htmlFor="p-title"><Input id="p-title" maxLength={200} value={editing.title ?? ""} onChange={(e) => setEditing({ ...editing, title: e.target.value })} /></Field>
            <Field label="Vai trò của bạn" htmlFor="p-role" optional><Input id="p-role" maxLength={120} placeholder="Ví dụ: phụ trách nghiên cứu thị trường và thuyết trình" value={editing.user_role ?? ""} onChange={(e) => setEditing({ ...editing, user_role: e.target.value })} /></Field>
            <Field label="Mô tả" htmlFor="p-desc" optional hint="Bạn đã làm gì, dùng công cụ/phương pháp nào, kết quả ra sao."><Textarea id="p-desc" rows={4} maxLength={5000} value={editing.description ?? ""} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <Field label="Liên kết" htmlFor="p-url" optional><Input id="p-url" type="url" placeholder="https://" value={editing.url ?? ""} onChange={(e) => setEditing({ ...editing, url: e.target.value })} /></Field>
              <Field label="Số người" htmlFor="p-size" optional><Input id="p-size" type="number" min={1} max={50} value={editing.team_size ?? ""} onChange={(e) => setEditing({ ...editing, team_size: e.target.value ? Number(e.target.value) : null })} /></Field>
            </div>
          </div>
        )}
      </Dialog>
    </section>
  );
}

