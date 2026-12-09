"use client";

import { useState } from "react";

import { useToast } from "@/components/toast";
import { apiSend } from "@/lib/api";
import { PosterThumb } from "./cover-image";
import { Button, Field, Input, Select } from "./ui";

export type ImageRecord = {
  url: string;
  alt: string | null;
  source_url?: string | null;
  origin: string | null;
  rights?: string | null;
  rights_basis?: string | null;
  assessment?: { kind: string; reasons: string[] } | null;
};

const KIND_LABEL: Record<string, string> = {
  likely_poster: "Nhiều khả năng là poster",
  possible_poster: "Có thể là poster",
  event_photo: "Có vẻ là ảnh chụp sự kiện",
  ai_generated: "Ảnh tạo bằng AI",
  site_default: "Ảnh chung của website",
  unknown: "Chưa đủ tín hiệu",
};

function basisLabel(b: string): string {
  if (b === "organizer") return "ban tổ chức tự cung cấp";
  if (b === "moderator") return "người kiểm duyệt ghi nhận quyền";
  if (b.startsWith("source_policy:")) return `quyền đã ghi nhận cho cả nguồn ${b.slice(14)}`;
  return b;
}

const RIGHTS_LABEL: Record<string, string> = {
  organizer_provided: "Ban tổ chức cung cấp",
  permission_granted: "Đã được phép sử dụng",
  unreviewed: "Chưa duyệt, chỉ người kiểm duyệt thấy",
};

/**
 * Cover image of a competition. A public URL is not a licence: a moderator publishes an image only with a basis on
 * record, and an organizer can only provide their own material. Images found on source pages arrive as unreviewed
 * candidates and are never shown publicly until approved here.
 */
export function ImagePanel({
  record,
  endpoint,
  mode,
  onSaved,
}: {
  record: ImageRecord | null;
  endpoint: string;
  mode: "moderator" | "organizer";
  onSaved: () => void;
}) {
  const toast = useToast();
  const [url, setUrl] = useState(record?.url ?? "");
  const [alt, setAlt] = useState(record?.alt ?? "");
  const [rights, setRights] = useState(mode === "organizer" ? "organizer_provided" : "permission_granted");
  const [busy, setBusy] = useState(false);
  const candidate = record?.rights === "unreviewed";

  async function save(image: object | null, ok: string) {
    setBusy(true);
    try {
      await apiSend("PATCH", endpoint, { image });
      toast("good", ok);
      onSaved();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const valid = /^https:\/\/\S+\.\S+\/\S+$/.test(url.trim()) && alt.trim().length >= 3;
  return (
    <section aria-labelledby="cover-title" className="space-y-3">
      <div>
        <h3 id="cover-title" className="text-sm font-semibold">Ảnh bìa</h3>
        <p className="mt-0.5 text-[13px] text-ink-3">
          {mode === "organizer"
            ? "Poster chính thức do ban tổ chức sở hữu, đường dẫn https công khai. Không dùng ảnh của bên thứ ba."
            : "Chỉ hiển thị khi đã có cơ sở sử dụng. Ảnh tìm thấy trên trang nguồn chỉ là đề xuất; một URL công khai không đồng nghĩa với quyền sử dụng lại."}
        </p>
      </div>
      {record && (
        <div className="grid gap-3 sm:grid-cols-[220px_1fr]">
          <div className="overflow-hidden rounded-md border border-line">
            <PosterThumb image={{ url: record.url, alt: record.alt ?? "Ảnh bìa" }} className="h-48 w-full" />
          </div>
          <dl className="space-y-1 text-[13px]">
            {record.rights && <div><dt className="inline text-ink-3">Trạng thái: </dt><dd className="inline">{RIGHTS_LABEL[record.rights] ?? record.rights}</dd></div>}
            {record.rights_basis && <div><dt className="inline text-ink-3">Cơ sở: </dt><dd className="inline">{basisLabel(record.rights_basis)}</dd></div>}
            {candidate && record.assessment && (
              <div><dt className="inline text-ink-3">Đánh giá từ địa chỉ ảnh: </dt><dd className="inline">{KIND_LABEL[record.assessment.kind] ?? record.assessment.kind}{record.assessment.reasons.length > 0 && <span className="text-ink-3"> ({record.assessment.reasons.join("; ")})</span>}</dd></div>
            )}
            {record.source_url && (
              <div className="min-w-0"><dt className="inline text-ink-3">Tìm thấy tại: </dt><dd className="inline break-all"><a className="link" href={record.source_url} target="_blank" rel="noopener noreferrer">{record.source_url}</a></dd></div>
            )}
            {candidate && <dd className="text-accent">Kiểm tra ảnh đúng là poster của kỳ thi này (không phải logo, ảnh báo chí hay ảnh kỳ trước) và đã có cho phép trước khi duyệt.</dd>}
          </dl>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Đường dẫn ảnh (https)" htmlFor={`img-url-${mode}`}>
          <Input id={`img-url-${mode}`} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/poster.jpg" inputMode="url" />
        </Field>
        <Field label="Mô tả ảnh (cho người dùng trình đọc màn hình)" htmlFor={`img-alt-${mode}`}>
          <Input id={`img-alt-${mode}`} value={alt} onChange={(e) => setAlt(e.target.value)} placeholder="Poster cuộc thi …" maxLength={300} />
        </Field>
      </div>
      {mode === "moderator" && (
        <Field label="Cơ sở sử dụng" htmlFor="img-rights">
          <Select id="img-rights" value={rights} onChange={(e) => setRights(e.target.value)}>
            <option value="permission_granted">Đã được ban tổ chức / chủ sở hữu cho phép</option>
            <option value="organizer_provided">Ban tổ chức gửi trực tiếp cho CoNexus</option>
          </Select>
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!valid}
          loading={busy}
          onClick={() => save({ url: url.trim(), alt: alt.trim(), rights, source_url: record?.source_url ?? null }, candidate ? "Đã duyệt ảnh bìa." : "Đã lưu ảnh bìa.")}
        >
          {candidate && url.trim() === record?.url ? "Duyệt và hiển thị" : "Lưu ảnh bìa"}
        </Button>
        {record && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => save(null, candidate ? "Đã bỏ ảnh đề xuất." : "Đã gỡ ảnh bìa.")}>
            {candidate ? "Bỏ ảnh đề xuất" : "Gỡ ảnh"}
          </Button>
        )}
      </div>
    </section>
  );
}
