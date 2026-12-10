"use client";

import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import useSWR, { useSWRConfig } from "swr";

import { GoogleResult, googleStartHref } from "@/components/google-sign-in";
import { LoadFailed } from "@/components/load-failed";
import { Dialog } from "@/components/overlay";
import { AboutFields, GoalFields, type ProfileDraft, StudyFields } from "@/components/profile-fields";
import { RequireLogin } from "@/components/require-login";
import { useToast } from "@/components/toast";
import { Button, Checkbox, Field, Input, Note, Panel, Select, Skeleton } from "@/components/ui";
import { apiGet, apiSend } from "@/lib/api";
import { useMailAvailable, useMe } from "@/lib/auth";
import type { Profile } from "@/lib/types";

const SECTIONS = [
  { id: "profile", label: "Hồ sơ" },
  { id: "privacy", label: "Quyền riêng tư" },
  { id: "verification", label: "Xác minh sinh viên" },
  { id: "sign-in", label: "Đăng nhập" },
  { id: "data", label: "Dữ liệu & tài khoản" },
];

function Settings() {
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const { data: profile, error: profileError, mutate: reload } = useSWR<Profile>("/api/me/profile");
  const [overrides, setOverrides] = useState<ProfileDraft>({});
  const [saving, setSaving] = useState<string | null>(null);
  const draft: ProfileDraft = profile ? { ...profile, institution_id: profile.institution?.id ?? null, ...overrides } : overrides;
  const set = (p: ProfileDraft) => setOverrides((d) => ({ ...d, ...p }));
  const { data: ids } = useSWR<Identities>("/api/auth/identities");
  const sections = SECTIONS.filter((s) => s.id !== "sign-in" || (ids && showSignIn(ids)));

  async function save(section: string, fields: (keyof ProfileDraft)[]) {
    setSaving(section);
    try {
      const body: Record<string, unknown> = {};
      for (const f of fields) body[f] = draft[f] === "" ? null : draft[f];
      await apiSend("PATCH", "/api/me/profile", body);
      await reload();
      setOverrides({});
      await mutate("/api/auth/me");
      toast("good", "Đã lưu thay đổi.");
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setSaving(null);
    }
  }

  if (!profile) {
    return (
      <div className="mx-auto min-h-[calc(100dvh-3.5rem)] max-w-5xl space-y-4 px-4 pb-16 pt-8 sm:px-6">
        {profileError ? <LoadFailed error={profileError} retry={() => reload()} /> : <><Skeleton className="h-8 w-40" /><Skeleton className="h-72" /></>}
      </div>
    );
  }
  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-4 pb-16 pt-8 sm:px-6 lg:grid-cols-[12rem_1fr]">
      <nav aria-label="Mục cài đặt" className="min-w-0 lg:sticky lg:top-20 lg:self-start">
        <h1 className="mb-3 text-[22px] font-semibold tracking-tight">Cài đặt</h1>
        <ul className="flex gap-1 overflow-x-auto lg:flex-col">
          {sections.map((s) => (
            <li key={s.id}><a href={`#${s.id}`} className="block whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink">{s.label}</a></li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-8">
        <Panel className="scroll-mt-20 p-5" as="section">
          <h2 id="profile" className="scroll-mt-20 text-[17px] font-semibold">Hồ sơ</h2>
          <div className="mt-4 space-y-6">
            <AboutFields draft={draft} set={set} />
            <StudyFields draft={draft} set={set} />
            <GoalFields draft={draft} set={set} />
          </div>
          <div className="mt-5 flex justify-end">
            <Button loading={saving === "profile"} onClick={() => save("profile", ["display_name", "bio", "contact_info", "institution_id", "institution_other", "major", "study_year", "disciplines", "goals", "desired_roles", "work_mode", "weekly_hours", "availability"])}>
              Lưu hồ sơ
            </Button>
          </div>
        </Panel>

        <Panel className="p-5" as="section">
          <h2 id="privacy" className="scroll-mt-20 text-[17px] font-semibold">Quyền riêng tư</h2>
          <div className="mt-4 space-y-4">
            <Field label="Ai có thể xem hồ sơ của bạn" htmlFor="visibility">
              <Select id="visibility" value={draft.visibility ?? "members"} onChange={(e) => set({ visibility: e.target.value as Profile["visibility"] })}>
                <option value="public">Mọi người, kể cả khách chưa đăng nhập</option>
                <option value="members">Thành viên CoNexus đã đăng nhập</option>
                <option value="hidden">Chỉ đồng đội và người đã kết nối</option>
              </Select>
            </Field>
            <Field label="Trạng thái tìm đội" htmlFor="seeking">
              <Select id="seeking" value={draft.seeking_status ?? "open"} onChange={(e) => set({ seeking_status: e.target.value as Profile["seeking_status"] })}>
                <option value="seeking">Đang tích cực tìm đội</option>
                <option value="open">Sẵn sàng nếu có lời mời phù hợp</option>
                <option value="not_looking">Không muốn được đề xuất cho đội nào</option>
              </Select>
            </Field>
            <Checkbox checked={draft.open_to_cross_university ?? true} onChange={(e) => set({ open_to_cross_university: e.target.checked })} label="Sẵn sàng làm việc với sinh viên trường khác" />
            <Checkbox
              checked={draft.personalization_enabled ?? true}
              onChange={(e) => set({ personalization_enabled: e.target.checked })}
              label="Cá nhân hóa gợi ý cuộc thi"
              description="Tắt để chỉ xem danh sách theo thứ tự thời hạn, không dựa trên hồ sơ của bạn."
            />
            <p className="text-[13px] text-ink-3">Thông tin liên hệ không bao giờ hiển thị công khai; chỉ đồng đội và người đã đồng ý kết nối mới thấy.</p>
          </div>
          <div className="mt-5 flex justify-end">
            <Button loading={saving === "privacy"} onClick={() => save("privacy", ["visibility", "seeking_status", "open_to_cross_university", "personalization_enabled"])}>Lưu</Button>
          </div>
        </Panel>

        <StudentVerification profile={profile} />
        <Suspense><SignInMethods /></Suspense>
        <DataSection />
        <BlockedUsers />
      </div>
    </div>
  );
}

function StudentVerification({ profile }: { profile: Profile }) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const mail = useMailAvailable();
  async function start() {
    setBusy(true);
    try {
      const r = await apiSend<{ institution: string; dev_link?: string }>("POST", "/api/me/student-verification", { email });
      if (r.dev_link) console.info("Liên kết xác minh (môi trường phát triển):", r.dev_link);
      setSent(r.institution);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel className="p-5" as="section">
      <h2 id="verification" className="scroll-mt-20 text-[17px] font-semibold">Xác minh sinh viên</h2>
      {profile.student_verified ? (
        <Note tone="good" className="mt-4" title="Đã xác minh qua email sinh viên">
          Hồ sơ của bạn hiển thị dấu <ShieldCheck className="inline size-3.5" aria-hidden /> “Đã xác minh sinh viên”.
        </Note>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-ink-2">
            Không bắt buộc. Nhập email do trường cấp để nhận liên kết xác minh. CoNexus chỉ giữ tên miền; địa chỉ này chỉ dùng để gửi liên kết và bản sao thư được xóa sau 7 ngày.
            Trường chưa hỗ trợ xác minh tự động vẫn dùng hồ sơ tự khai báo bình thường.
          </p>
          {!mail ? (
            <Note>CoNexus hiện chưa gửi được email nên tạm thời chưa xác minh qua email sinh viên được.</Note>
          ) : sent ? (
            <Note tone="good" title={`Đã gửi liên kết tới hộp thư sinh viên (${sent}).`}>Liên kết có hiệu lực 24 giờ.</Note>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <label htmlFor="student-email" className="sr-only">Email sinh viên</label>
              <Input id="student-email" type="email" placeholder="mssv@st.ueh.edu.vn" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Button variant="secondary" loading={busy} disabled={!email.includes("@")} onClick={start}>Gửi liên kết</Button>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

type Identities = {
  has_password: boolean;
  google_available: boolean;
  identities: { provider: string; email: string | null; linked_at: string }[];
};

/** Shown when Google is offered here, or still linked from when it was. */
const showSignIn = (ids: Identities) => ids.google_available || ids.identities.length > 0;

function SignInMethods() {
  const toast = useToast();
  const mail = useMailAvailable();
  const params = useSearchParams();
  const { data, mutate } = useSWR<Identities>("/api/auth/identities");
  const [busy, setBusy] = useState(false);
  if (!data || !showSignIn(data)) return null;
  const linked = data.identities.find((i) => i.provider === "google");

  async function unlink() {
    setBusy(true);
    try {
      await apiSend("DELETE", "/api/auth/identities/google");
      await mutate();
      toast("good", "Đã hủy liên kết Google.");
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="p-5" as="section">
      <h2 id="sign-in" className="scroll-mt-20 text-[17px] font-semibold">Đăng nhập</h2>
      <div className="mt-4 space-y-4">
        <GoogleResult code={params.get("google")} />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium">Google</p>
            <p className="text-[13px] text-ink-3">
              {linked
                ? `Đã liên kết${linked.email ? ` với ${linked.email}` : ""}.`
                : "Liên kết để đăng nhập bằng tài khoản Google. Mật khẩu hiện tại vẫn dùng được."}
            </p>
          </div>
          {linked ? (
            <Button variant="secondary" loading={busy} disabled={!data.has_password} onClick={unlink}>Hủy liên kết</Button>
          ) : (
            <a href={googleStartHref("link")} className="inline-flex h-9 shrink-0 items-center justify-center rounded-md border border-line px-3.5 text-sm font-medium hover:bg-surface-2">
              Liên kết Google
            </a>
          )}
        </div>
        {!data.has_password && mail && (
          <p className="text-[13px] text-ink-3">
            Tài khoản này chưa có mật khẩu nên Google là cách đăng nhập duy nhất. Muốn đặt mật khẩu, dùng{" "}
            <Link href="/forgot-password" className="link">Quên mật khẩu</Link> với email của bạn.
          </p>
        )}
      </div>
    </Panel>
  );
}

function DataSection() {
  const toast = useToast();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const { me } = useMe();
  const passwordless = me?.has_password === false;
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  async function exportData() {
    try {
      const data = await apiGet<unknown>("/api/me/export");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `conexus-du-lieu-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      await apiSend("POST", "/api/me/delete-account", passwordless ? { confirm_email: password } : { password });
      await mutate("/api/auth/me", undefined, { revalidate: true });
      router.replace("/");
      toast("good", "Tài khoản và dữ liệu cá nhân đã được xóa.");
    } catch (e) {
      toast("bad", (e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Panel className="p-5" as="section">
      <h2 id="data" className="scroll-mt-20 text-[17px] font-semibold">Dữ liệu & tài khoản</h2>
      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium">Tải xuống dữ liệu của bạn</p>
          <p className="text-[13px] text-ink-3">Hồ sơ, kỹ năng, bằng chứng, đội, lời mời và thông báo ở dạng JSON.</p>
        </div>
        <Button variant="secondary" onClick={exportData}>Tải xuống</Button>
      </div>
      <div className="mt-5 flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium text-bad">Xóa tài khoản</p>
          <p className="text-[13px] text-ink-3">Xóa vĩnh viễn hồ sơ, kỹ năng, bằng chứng và dữ liệu GitHub đã kết nối. Đội bạn làm trưởng nhóm sẽ chuyển cho thành viên lâu nhất.</p>
        </div>
        <Button variant="danger" onClick={() => setOpen(true)}>Xóa tài khoản</Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Xóa tài khoản vĩnh viễn?"
        description={
          passwordless
            ? "Thao tác này không thể hoàn tác. Nhập email của tài khoản để xác nhận. Nếu bạn đăng nhập bằng Google đã lâu, CoNexus sẽ yêu cầu đăng nhập lại trước."
            : "Thao tác này không thể hoàn tác. Nhập mật khẩu để xác nhận."
        }
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Hủy</Button><Button variant="danger" loading={busy} disabled={!password} onClick={remove}>Xóa vĩnh viễn</Button></>}
      >
        {passwordless ? (
          <Field label="Email tài khoản" htmlFor="del-pw">
            <Input id="del-pw" type="email" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        ) : (
          <Field label="Mật khẩu" htmlFor="del-pw">
            <Input id="del-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
      </Dialog>
    </Panel>
  );
}

function BlockedUsers() {
  const { data, mutate } = useSWR<{ blocked: { user_id: string; display_name: string; handle: string }[] }>("/api/me/blocks");
  if (!data || data.blocked.length === 0) return null;
  return (
    <Panel className="p-5" as="section">
      <h2 className="text-[17px] font-semibold">Người dùng đã chặn</h2>
      <ul className="mt-3 divide-y divide-line">
        {data.blocked.map((b) => (
          <li key={b.user_id} className="flex items-center justify-between py-2 text-sm">
            {b.display_name}
            <Button size="sm" variant="ghost" onClick={() => apiSend("DELETE", `/api/blocks/${b.user_id}`).then(() => mutate())}>Bỏ chặn</Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default function SettingsPage() {
  return <RequireLogin tall>{() => <Settings />}</RequireLogin>;
}
