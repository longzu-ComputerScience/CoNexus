"use client";

import clsx from "clsx";
import { FileUp } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { useSWRConfig } from "swr";

import { LoaderMark } from "@/components/brand";
import { useToast } from "@/components/toast";
import { Button, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { DISCIPLINE_LABEL } from "@/lib/format";
import { SkillInfo } from "./info";

type FieldSuggestion = { field: string; suggested: unknown; display: string; current: unknown; evidence: string; conflict: boolean };
const FIELD_NAME: Record<string, string> = { institution_id: "Trường", major: "Ngành học", study_year: "Năm học", disciplines: "Lĩnh vực học" };

function shown(field: string, v: unknown, display?: string): string {
  if (v === null || v === undefined) return "Chưa có";
  if (field === "disciplines" && Array.isArray(v)) return v.map((x) => DISCIPLINE_LABEL[x] ?? x).join(", ");
  if (field === "study_year") return `Năm ${v}`;
  if (field === "institution_id") return display ?? String(v);
  return String(v);
}

/** Fields read from the CV, previewed side by side with the profile. Nothing changes until the person applies. */
function ProfileSuggestions({ items, next, onDone }: { items: FieldSuggestion[]; next?: string; onDone: () => void }) {
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const [chosen, setChosen] = useState<Record<string, boolean>>(() => Object.fromEntries(items.map((i) => [i.field, !i.conflict])));
  const [saving, setSaving] = useState(false);
  async function apply() {
    const body = Object.fromEntries(items.filter((i) => chosen[i.field]).map((i) => [i.field, i.suggested]));
    setSaving(true);
    try {
      await apiSend("PATCH", "/api/me/profile", body);
      toast("good", "Đã cập nhật hồ sơ.");
      await Promise.all([mutate("/api/me/profile"), mutate("/api/me/profile/suggestions")]);
      onDone();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div>
      <p className="pb-1 text-sm text-ink-2">Chọn thông tin bạn muốn đưa vào hồ sơ.</p>
      <ul className="divide-y divide-line">
        {items.map((i) => (
          <li key={i.field} className="flex gap-3 py-3 text-sm">
            <input
              type="checkbox"
              id={`sugg-${i.field}`}
              className="mt-1 size-4 accent-[var(--brand)]"
              checked={chosen[i.field] ?? false}
              onChange={(e) => setChosen({ ...chosen, [i.field]: e.target.checked })}
            />
            <label htmlFor={`sugg-${i.field}`} className="min-w-0 flex-1">
              <span className="text-ink-3">{FIELD_NAME[i.field] ?? i.field}: </span>
              <span className="font-medium text-ink">{shown(i.field, i.suggested, i.display)}</span>
              {i.conflict && <span className="block text-[13px] text-accent">Khác với hồ sơ hiện tại ({shown(i.field, i.current)}). Chỉ thay khi bạn chọn.</span>}
              <span className="mt-0.5 block line-clamp-2 text-[13px] text-ink-3">Trong CV: “{i.evidence}”</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button size="sm" loading={saving} disabled={!Object.values(chosen).some(Boolean)} onClick={apply}>Áp dụng các mục đã chọn</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>{next ?? "Giữ nguyên hồ sơ"}</Button>
      </div>
    </div>
  );
}

/**
 * A CV or portfolio, as a PDF or pasted text. What it finds goes to the review (`onFound`); profile fields it read are
 * settled here first, when there are any.
 */
export function CvImport({ onChanged, onFound }: { onChanged: () => Promise<unknown>; onFound: () => void }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [fields, setFields] = useState<FieldSuggestion[]>([]);
  const [foundSkills, setFoundSkills] = useState(0);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const errorId = useId();
  const importing = useRef(false);
  const file = useRef<HTMLInputElement>(null);
  async function done(r: { suggestions: number; profile_suggestions?: FieldSuggestion[] }) {
    const found = r.profile_suggestions ?? [];
    setFields(found);
    setFoundSkills(r.suggestions);
    await onChanged();
    if (r.suggestions && !found.length) onFound();
    else if (!r.suggestions && !found.length) toast("bad", "Chưa nhận ra kỹ năng nào. Thử phần mô tả dự án hoặc kinh nghiệm trong CV.");
  }
  async function submitText() {
    if (importing.current || text.trim().length < 20) return;
    importing.current = true;
    setFileError(null);
    setBusy(true);
    try {
      const r = await apiSend<{ suggestions: number; profile_suggestions?: FieldSuggestion[] }>("POST", "/api/me/skills/extract", { text, source: "cv" });
      setText("");
      await done(r);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      importing.current = false;
      setBusy(false);
    }
  }
  async function upload(f: File) {
    if (importing.current) return;
    importing.current = true;
    setBusy(true);
    setFileError(null);
    try {
      if (f.size > 2_000_000) {
        setFileError("Tệp tối đa 2 MB.");
        return;
      }
      if (await f.slice(0, 5).text() !== "%PDF-") {
        setFileError("Chỉ hỗ trợ tệp PDF.");
        return;
      }
      const fd = new FormData();
      fd.append("file", f);
      const r = await apiSend<{ suggestions: number; profile_suggestions?: FieldSuggestion[] }>("POST", "/api/me/skills/extract-file", fd);
      await done(r);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      importing.current = false;
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }
  if (fields.length > 0) {
    return <ProfileSuggestions key={fields.map((f) => f.field).join()} items={fields} next={foundSkills ? `Xem ${foundSkills} kỹ năng tìm thấy` : undefined} onDone={() => { setFields([]); if (foundSkills) onFound(); }} />;
  }
  return (
    <div className="space-y-4">
      <input ref={file} type="file" aria-disabled={busy || undefined} aria-invalid={fileError ? true : undefined} aria-describedby={fileError ? errorId : undefined}
        accept="application/pdf" className="peer sr-only" id="cv-file"
        onClick={(e) => { if (importing.current) e.preventDefault(); }}
        onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <label
        htmlFor="cv-file"
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) upload(f);
        }}
        className={clsx("flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-brand", over ? "border-brand bg-brand-soft" : "border-line-strong hover:border-brand hover:bg-surface-2")}
      >
        {busy ? <LoaderMark className="size-8" /> : <FileUp aria-hidden className="size-7 text-brand-ink" />}
        <span className="mt-1 font-medium text-ink">{busy ? "Đang đọc…" : "Chọn tệp PDF"}</span>
        <span className="text-[13px] text-ink-3">{busy ? "Việc này thường mất vài giây" : "hoặc kéo thả vào đây, tối đa 2 MB"}</span>
      </label>
      {fileError && <p id={errorId} role="alert" className="text-sm text-bad">{fileError}</p>}
      <div className="space-y-2">
        <Textarea rows={4} placeholder="Hoặc dán nội dung CV, portfolio" aria-label="Nội dung CV" value={text} onChange={(e) => setText(e.target.value)} maxLength={30000} />
        {text.trim() && <Button size="sm" optimistic aria-disabled={busy || undefined} aria-busy={busy || undefined}
          disabled={text.trim().length < 20} onClick={submitText}>Tìm kỹ năng</Button>}
      </div>
      <div className="flex items-center justify-between gap-2 text-[13px] text-ink-3">
        <p>CoNexus không lưu tệp của bạn.</p>
        <SkillInfo label="Quyền riêng tư khi nhập CV" text="Quyền riêng tư">
          <p>Chỉ những câu có nhắc đến kỹ năng được giữ lại để bạn xác nhận. CoNexus cũng có thể đề xuất trường, ngành và năm học, bạn chọn mục nào được áp dụng.</p>
          <Link className="link mt-2 inline-block" href="/privacy">Chính sách bảo mật</Link>
        </SkillInfo>
      </div>
    </div>
  );
}
