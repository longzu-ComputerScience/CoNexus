"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";

import { Tabs, TabPanel } from "@/components/overlay";
import { RequireLogin } from "@/components/require-login";
import { useToast } from "@/components/toast";
import { Badge, Button, Field, Input, Note, Panel, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { verificationPending } from "@/lib/auth";
import { timeAgo } from "@/lib/format";
import type { Me } from "@/lib/types";

/** Meta does not allow reading posts automatically: the sender pastes the text, the link stays for the moderator. */
const FACEBOOK = /^https?:\/\/(?:[a-z0-9-]+\.)*(?:facebook\.com|fb\.com|fb\.me|fb\.watch)\/\S+$/i;

type Sub = { id: string; url: string | null; title: string | null; state: string; classification: string; error: string | null; competition: { slug: string; title: string; publication_state: string } | null; submitted_at: string };

const STATE: Record<string, string> = {
  fetched: "Đang xử lý", resolved: "Đã ghi nhận", needs_review: "Chờ kiểm duyệt", skipped: "Không phải cuộc thi", failed: "Không đọc được",
};

function Submit({ me }: { me: Me }) {
  const toast = useToast();
  const [mode, setMode] = useState("url");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [post, setPost] = useState("");
  const [busy, setBusy] = useState(false);
  const { data, mutate } = useSWR<{ items: Sub[] }>("/api/me/submissions", { refreshInterval: 5000 });

  async function submit() {
    setBusy(true);
    try {
      await apiSend("POST", "/api/submissions", mode === "url" ? { url } : { text, title: title || null, posted_at: post || null });
      toast("good", "Đã nhận. Trạng thái xử lý hiện ở danh sách bên dưới sau ít phút.");
      setUrl(""); setText(""); setTitle(""); setPost("");
      mutate();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="text-[26px] font-semibold tracking-tight">Gửi thông tin cuộc thi</h1>
      <p className="mt-1 text-[15px] text-ink-2">
        Biết một cuộc thi chưa có trên CoNexus? Gửi liên kết thông báo chính thức hoặc dán nội dung bạn được phép chia sẻ.
        Thông tin từ cộng đồng luôn được kiểm duyệt trước khi hiển thị.
      </p>
      {verificationPending(me) && <Note tone="warn" className="mt-4">Bạn cần xác nhận email trước khi gửi.</Note>}
      <Panel className="mt-6 p-5">
        <Tabs value={mode} onValueChange={setMode} items={[{ value: "url", label: "Liên kết" }, { value: "text", label: "Dán nội dung" }]}>
          <TabPanel value="url">
            <Field label="Liên kết tới thông báo" htmlFor="url" hint="Trang của trường, CLB, ban tổ chức hoặc nền tảng cuộc thi. Với bài đăng Facebook, dán liên kết rồi chép nội dung bài sang.">
              <Input id="url" type="url" placeholder="https://" value={url} onChange={(e) => {
                const v = e.target.value.trim();
                if (!FACEBOOK.test(v)) return setUrl(e.target.value);
                setPost(v); setUrl(""); setMode("text");
              }} />
            </Field>
          </TabPanel>
          <TabPanel value="text">
            <div className="space-y-4">
              {post && (
                <Note>
                  CoNexus không tự đọc Facebook, vì vậy bạn chép nội dung bài đăng vào ô bên dưới. Liên kết được giữ lại để người duyệt đối chiếu.{" "}
                  <button type="button" className="link" onClick={() => setPost("")}>Bỏ liên kết</button>
                </Note>
              )}
              <Field label="Tên cuộc thi" htmlFor="t" optional><Input id="t" maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
              <Field label="Nội dung thông báo" htmlFor="body" hint="Tối thiểu 80 ký tự. Nên có thời hạn, đối tượng và cách đăng ký."><Textarea id="body" rows={8} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
            </div>
          </TabPanel>
        </Tabs>
        <div className="mt-4 flex justify-end">
          <Button loading={busy} disabled={verificationPending(me) || (mode === "url" ? !/^https?:\/\//.test(url) : text.trim().length < 80)} onClick={submit}>Gửi</Button>
        </div>
      </Panel>
      {data && data.items.length > 0 && (
        <section className="mt-8">
          <h2 className="text-[17px] font-semibold">Bạn đã gửi</h2>
          <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface">
            {data.items.map((s) => (
              <li key={s.id} className="px-4 py-3 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 truncate font-medium">{s.title ?? s.url ?? "Nội dung đã dán"}</span>
                  <Badge tone={s.state === "resolved" ? "good" : s.state === "failed" || s.state === "skipped" ? "neutral" : "brand"}>{STATE[s.state] ?? s.state}</Badge>
                </p>
                <p className="text-[13px] text-ink-3">
                  {timeAgo(s.submitted_at)}
                  {s.competition && <> · <Link className="link" href={`/competitions/${s.competition.slug}`}>{s.competition.title}</Link>{s.competition.publication_state !== "published" && " (chờ duyệt)"}</>}
                  {s.error && <> · {s.error}</>}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function Page() {
  return <RequireLogin>{(me) => <Submit me={me} />}</RequireLogin>;
}
