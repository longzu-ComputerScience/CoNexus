import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Logo } from "@/components/brand";
import { ButtonLink } from "@/components/ui";
import { formatDeadline, teamSize } from "@/lib/format";
import { serverGet } from "@/lib/server-api";
import type { TeamView } from "@/lib/types";

export async function generateMetadata(props: PageProps<"/r/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const t = await serverGet<TeamView>(`/api/r/${encodeURIComponent(slug)}`).catch(() => null);
  if (!t) return { title: "Không tìm thấy" };
  const roles = t.roles.map((r) => r.title).join(", ");
  return {
    title: `${t.name} đang tuyển thành viên`,
    description: `${t.competition.title}${roles ? ` · Cần: ${roles}` : ""}`,
    openGraph: { title: `${t.name} đang tuyển thành viên`, description: t.competition.title },
  };
}

/** Public, shareable recruitment page (safe to post in groups): no contact details are ever shown. */
export default async function RecruitmentPage(props: PageProps<"/r/[slug]">) {
  const { slug } = await props.params;
  const t = await serverGet<TeamView>(`/api/r/${encodeURIComponent(slug)}`);
  if (!t) notFound();
  const open = t.recruitment_open && t.members.length < t.max_members;
  const openRoles = t.roles.filter((r) => r.filled < r.slots);
  return (
    <div className="mx-auto max-w-2xl px-4 pb-16 pt-10">
      <p className="text-[13px] text-ink-3">Tuyển thành viên cho</p>
      <Link href={`/competitions/${t.competition.slug}`} className="text-[15px] font-medium text-brand-ink hover:underline">{t.competition.title}</Link>
      <p className="tabular text-[13px] text-ink-3">Hạn đăng ký {formatDeadline(t.competition.deadline)}{teamSize(t.competition.team_min, t.competition.team_max, t.competition.solo_allowed) ? ` · ${teamSize(t.competition.team_min, t.competition.team_max, t.competition.solo_allowed)}` : ""}</p>
      <h1 className="mt-5 text-[30px] font-semibold tracking-tight">{t.name}</h1>
      <p className="mt-1 text-sm text-ink-2">{t.members.length}/{t.max_members} thành viên · {open ? "đang tuyển" : "đã đủ người hoặc đóng tuyển"}</p>
      {t.idea && <p className="mt-5 whitespace-pre-line text-[15px] leading-relaxed">{t.idea}</p>}
      {openRoles.length > 0 && (
        <section className="mt-6">
          <h2 className="text-[17px] font-semibold">Vai trò đang cần</h2>
          <ul className="mt-3 space-y-2">
            {openRoles.map((r) => (
              <li key={r.id} className="rounded-md border border-line bg-surface px-4 py-3">
                <p className="font-medium">{r.title} <span className="text-[13px] font-normal text-ink-3">· còn {r.slots - r.filled} chỗ</span></p>
                {r.skills.length > 0 && <p className="mt-0.5 text-[13px] text-ink-2">{r.skills.map((s) => s.name).filter(Boolean).join(" · ")}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {t.looking_for && <p className="mt-5 text-sm text-ink-2"><span className="text-ink-3">Đội mong muốn: </span>{t.looking_for}</p>}
      {open && (
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <ButtonLink href={t.viewer.logged_in ? `/teams/${t.id}` : `/register?next=/teams/${t.id}`} size="lg">Xem đội và xin tham gia</ButtonLink>
          <span className="text-[13px] text-ink-3">Thông tin liên hệ chỉ chia sẻ khi hai bên đồng ý.</span>
        </div>
      )}
      <div className="mt-14 flex items-center gap-2 border-t border-line pt-5 text-[13px] text-ink-3">
        <Logo className="h-4 w-auto text-ink-2" /> <span>Tìm cuộc thi và đồng đội liên trường</span>
      </div>
    </div>
  );
}
