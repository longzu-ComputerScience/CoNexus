"use client";

import { X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import useSWR, { useSWRConfig } from "swr";

import { safeNext } from "@/components/auth-shell";
import { GoalFields, type ProfileDraft, SkillPicker, StudyFields } from "@/components/profile-fields";
import { RequireLogin } from "@/components/require-login";
import { useToast } from "@/components/toast";
import { Button, Note, Select, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import type { Profile, SkillRef, SkillSummary } from "@/lib/types";

const STEPS = ["Học tập", "Mục tiêu", "Kỹ năng"];

function Wizard() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const { data: profile } = useSWR<Profile>("/api/me/profile");
  const { data: skills, mutate: reloadSkills } = useSWR<{ skills: SkillSummary[] }>("/api/me/skills");
  const [step, setStep] = useState(0);
  const [overrides, setOverrides] = useState<ProfileDraft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cv, setCv] = useState("");

  const draft: ProfileDraft = profile ? { ...profile, institution_id: profile.institution?.id ?? null, ...overrides } : overrides;
  const set = (p: ProfileDraft) => setOverrides((d) => ({ ...d, ...p }));

  async function saveProfile() {
    const body = {
      institution_id: draft.institution_id ?? null, institution_other: draft.institution_other ?? null,
      major: draft.major || null, study_year: draft.study_year ?? null, disciplines: draft.disciplines ?? [],
      goals: draft.goals ?? [], desired_roles: draft.desired_roles ?? [], work_mode: draft.work_mode ?? "any",
      weekly_hours: draft.weekly_hours ?? null, ...(draft.availability ? { availability: draft.availability } : {}),
    };
    await apiSend("PATCH", "/api/me/profile", body);
  }

  async function next() {
    setError(null);
    if (step === 0 && !(draft.major || (draft.disciplines ?? []).length)) {
      setError("Hãy cho biết chuyên ngành hoặc chọn ít nhất một lĩnh vực.");
      return;
    }
    setBusy(true);
    try {
      await saveProfile();
      if (step < 2) setStep(step + 1);
      else {
        await apiSend("POST", "/api/me/onboarding/complete");
        await mutate("/api/auth/me");
        toast("good", "Hồ sơ đã sẵn sàng.");
        router.replace(safeNext(params.get("next"), "/"));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function addSkill(s: SkillRef, level = "unspecified") {
    try {
      await apiSend("POST", "/api/me/skills", { skill_id: s.id, self_level: level });
      reloadSkills();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }

  async function extract() {
    setBusy(true);
    try {
      const r = await apiSend<{ suggestions: number }>("POST", "/api/me/skills/extract", { text: cv, source: "cv" });
      toast("good", r.suggestions ? `Tìm thấy ${r.suggestions} kỹ năng gợi ý — xác nhận trong Hồ sơ năng lực.` : "Chưa nhận ra kỹ năng nào trong đoạn này.");
      setCv("");
      reloadSkills();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const mine = (skills?.skills ?? []).filter((s) => s.sources.includes("self_reported"));

  return (
    <div className="mx-auto max-w-2xl px-4 pb-16 pt-8">
      <ol className="flex gap-2" aria-label="Các bước">
        {STEPS.map((s, i) => (
          <li key={s} className="flex-1">
            <div className={`h-1 rounded-full ${i <= step ? "bg-brand" : "bg-surface-3"}`} />
            <p className={`mt-1.5 text-[13px] ${i === step ? "font-medium text-ink" : "text-ink-3"}`} aria-current={i === step ? "step" : undefined}>
              {i + 1}. {s}
            </p>
          </li>
        ))}
      </ol>
      <h1 className="mt-6 text-[24px] font-semibold tracking-tight">
        {step === 0 ? "Bạn đang học ở đâu?" : step === 1 ? "Bạn muốn tham gia cuộc thi thế nào?" : "Bạn có những kỹ năng nào?"}
      </h1>
      <p className="mt-1 text-[15px] text-ink-2">
        {step === 0 && "Thông tin này dùng để kiểm tra điều kiện tham gia và gợi ý cuộc thi. Năm học không bắt buộc."}
        {step === 1 && "Giúp CoNexus gợi ý đội và người có cùng mục tiêu, lịch làm việc phù hợp."}
        {step === 2 && "Thêm vài kỹ năng bạn tự tin. Bạn có thể bổ sung bằng chứng từ dự án hoặc GitHub sau — GitHub không bắt buộc."}
      </p>
      <div className="mt-6 rounded-lg border border-line bg-surface p-5">
        {error && <Note tone="bad" className="mb-4">{error}</Note>}
        {step === 0 && <StudyFields draft={draft} set={set} />}
        {step === 1 && <GoalFields draft={draft} set={set} />}
        {step === 2 && (
          <div className="space-y-5">
            <SkillPicker onPick={(s) => addSkill(s)} exclude={mine.map((m) => m.skill.id)} />
            {mine.length > 0 && (
              <ul className="divide-y divide-line rounded-md border border-line">
                {mine.map((s) => (
                  <li key={s.skill.id} className="flex items-center gap-3 px-3 py-2">
                    <span className="flex-1 text-sm">{s.skill.name_vi ?? s.skill.name}</span>
                    <label className="sr-only" htmlFor={`lvl-${s.skill.id}`}>Mức độ</label>
                    <Select
                      id={`lvl-${s.skill.id}`}
                      className="h-8 w-auto text-[13px]"
                      value={s.self_level ?? "unspecified"}
                      onChange={(e) => apiSend("PATCH", `/api/me/skills/${s.skill.id}`, { self_level: e.target.value }).then(() => reloadSkills())}
                    >
                      <option value="unspecified">Mức độ…</option>
                      <option value="beginner">Mới bắt đầu</option>
                      <option value="intermediate">Đã làm dự án</option>
                      <option value="advanced">Thành thạo</option>
                    </Select>
                    <button
                      onClick={() => apiSend("PATCH", `/api/me/skills/${s.skill.id}`, { rejected: true }).then(() => reloadSkills())}
                      className="rounded p-1 text-ink-3 hover:text-ink"
                      aria-label={`Bỏ ${s.skill.name}`}
                    >
                      <X className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <details className="rounded-md border border-line px-3 py-2.5">
              <summary className="cursor-pointer text-sm font-medium">Gợi ý kỹ năng từ CV hoặc mô tả dự án</summary>
              <p className="mt-2 text-[13px] text-ink-3">
                Dán nội dung (không cần định dạng). CoNexus chỉ lưu câu chứa kỹ năng làm bằng chứng, không lưu toàn văn.
              </p>
              <Textarea rows={5} className="mt-2" value={cv} onChange={(e) => setCv(e.target.value)} maxLength={30000} aria-label="Nội dung CV" />
              <Button size="sm" variant="secondary" className="mt-2" disabled={cv.trim().length < 20} loading={busy} onClick={extract}>Tìm kỹ năng</Button>
            </details>
          </div>
        )}
      </div>
      <div className="mt-5 flex items-center justify-between">
        {step > 0 ? <Button variant="ghost" onClick={() => setStep(step - 1)}>Quay lại</Button> : <span />}
        <Button onClick={next} loading={busy} size="lg">{step < 2 ? "Tiếp tục" : "Hoàn tất"}</Button>
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  return <RequireLogin>{() => <Suspense><Wizard /></Suspense>}</RequireLogin>;
}
