import type { CompetitionStatus, Deadline } from "./types";

const TZ = "Asia/Ho_Chi_Minh";

export function todayVN(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

export function formatDate(iso: string | null | undefined, opts: { weekday?: boolean } = {}): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const base = `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
  if (!opts.weekday) return base;
  const wd = new Intl.DateTimeFormat("vi-VN", { weekday: "short", timeZone: "UTC" }).format(date);
  return `${wd}, ${base}`;
}

export function formatDeadline(d: Deadline | null): string {
  if (!d) return "Chưa xác định";
  return d.time ? `${d.time} · ${formatDate(d.date)}` : formatDate(d.date);
}

export function daysUntil(iso: string): number {
  const today = todayVN();
  const a = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const b = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

export function relativeDeadline(d: Deadline | null): string | null {
  if (!d) return null;
  const n = daysUntil(d.date);
  if (n < 0) return null;
  if (n === 0) return "Hạn hôm nay";
  if (n === 1) return "Còn 1 ngày";
  return `Còn ${n} ngày`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso));
}

export function timeAgo(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "vừa xong";
  if (diff < 3600) return `${Math.floor(diff / 60)} phút trước`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} giờ trước`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} ngày trước`;
  return formatDateTime(iso);
}

export function formatVND(v: number | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (v === 0) return "Miễn phí";
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tỷ đồng`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} triệu đồng`;
  return `${v.toLocaleString("vi-VN")} đồng`;
}

/** solo: one person may also enter alone although a team needs `min` (>= 3) people ("cá nhân hoặc nhóm 3–5"). */
export function teamSize(min: number | null, max: number | null, solo = false): string | null {
  if (min === null && max === null) return null;
  if (max === 1) return "Cá nhân";
  if (min === 1 && !max) return "Cá nhân hoặc nhóm";
  const range = min && max && min !== max ? `${min}–${max} người` : min && max ? `${max} người` : max ? `tối đa ${max} người` : `tối thiểu ${min} người`;
  if (solo && min && min > 1) return `Cá nhân hoặc ${range}`;
  return range.charAt(0).toUpperCase() + range.slice(1);
}

export const STATUS_LABEL: Record<CompetitionStatus, string> = {
  open: "Đang mở đăng ký",
  closing_soon: "Sắp hết hạn",
  upcoming: "Sắp mở",
  closed: "Đã đóng đăng ký",
  ended: "Đã kết thúc",
  unknown: "Chưa rõ thời hạn",
  cancelled: "Đã hủy",
  postponed: "Tạm hoãn",
};

export const MODE_LABEL: Record<string, string> = {
  online: "Trực tuyến",
  offline: "Trực tiếp",
  hybrid: "Kết hợp",
  unknown: "Chưa rõ hình thức",
  any: "Linh hoạt",
};

export const SUPPORT_LABEL: Record<string, string> = {
  self_reported: "Tự khai báo",
  mentioned: "Được nhắc đến",
  in_project: "Có trong dự án",
  used: "Đã sử dụng",
  demonstrated: "Có minh chứng",
};

export const SUPPORT_RANK: Record<string, number> = {
  self_reported: 1, mentioned: 2, in_project: 3, used: 4, demonstrated: 5,
};

export const STRENGTH_TO_SUPPORT: Record<string, string> = {
  claimed: "self_reported", mentioned: "mentioned", present_in_project: "in_project", used_by_user: "used",
  demonstrated: "demonstrated",
};

export const SOURCE_LABEL: Record<string, string> = {
  self_reported: "Tự khai báo",
  project_description: "Mô tả dự án",
  cv: "CV",
  portfolio: "Portfolio",
  github_manifest: "Thư viện trong repo",
  github_config: "Cấu hình repo",
  github_language: "Ngôn ngữ của repo",
  github_code: "Mã nguồn (import)",
  github_contribution: "Đóng góp GitHub",
};

export const DOMAIN_LABEL: Record<string, string> = {
  software: "Phần mềm", ai_data: "AI & dữ liệu", engineering: "Kỹ thuật", design: "Thiết kế",
  business: "Kinh doanh", finance: "Tài chính", marketing: "Marketing", research: "Nghiên cứu",
  communication: "Truyền thông", science: "Khoa học", management: "Quản lý", other: "Khác",
};

export const GOAL_LABEL: Record<string, string> = {
  learning: "Học hỏi", portfolio: "Làm portfolio", awards: "Giành giải", research: "Nghiên cứu",
  startup: "Khởi nghiệp", networking: "Mở rộng kết nối",
};

export const DISCIPLINE_LABEL: Record<string, string> = {
  technology: "Công nghệ", ai_data: "AI & dữ liệu", engineering: "Kỹ thuật", business: "Kinh doanh",
  finance: "Tài chính", marketing: "Marketing", design: "Thiết kế", research: "Nghiên cứu",
  communication: "Truyền thông", science: "Khoa học tự nhiên", law: "Luật", health: "Y – Dược",
  education: "Sư phạm", other: "Khác",
};

export const CATEGORY_LABEL: Record<string, string> = {
  hackathon: "Hackathon", programming: "Lập trình", ai_data: "AI & dữ liệu", case_study: "Giải case",
  startup: "Khởi nghiệp", business: "Kinh doanh", marketing: "Marketing", finance: "Tài chính", design: "Thiết kế",
  research: "Nghiên cứu", science: "Khoa học", engineering: "Kỹ thuật", communication: "Truyền thông",
  social_impact: "Tác động xã hội", other: "Khác",
};

export const FIELD_LABEL: Record<string, string> = {
  title: "Tên cuộc thi", organizer_name: "Đơn vị tổ chức", registration_deadline: "Hạn đăng ký",
  registration_opens_on: "Mở đăng ký", event_starts_on: "Bắt đầu", event_ends_on: "Kết thúc",
  team_size: "Quy mô đội", participation_mode: "Hình thức", venue_city: "Địa điểm", venue_detail: "Địa điểm cụ thể",
  target_participants: "Đối tượng", cross_university: "Đội liên trường", fee_vnd: "Lệ phí", fee_text: "Lệ phí",
  entry_forms: "Biểu mẫu theo đối tượng", overview: "Tổng quan", deliverables: "Bài dự thi", judging_criteria: "Tiêu chí chấm",
  prize_text: "Giải thưởng", prize_total_vnd: "Tổng giải thưởng", registration_url: "Link đăng ký",
  rules_url: "Thể lệ", categories: "Lĩnh vực", disciplines: "Chuyên ngành", geographic_scope: "Phạm vi",
  official_url: "Trang chính thức",
};

export function formatFieldValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (field === "registration_deadline" && typeof v === "object") {
    const d = v as { date: string; time: string | null };
    return formatDeadline({ date: d.date, time: d.time ? d.time.slice(0, 5) : null });
  }
  if (field === "team_size" && typeof v === "object") {
    const t = v as { min: number | null; max: number | null; solo?: boolean };
    return teamSize(t.min, t.max, t.solo) ?? "—";
  }
  if (field.endsWith("_on") && typeof v === "string") return formatDate(v);
  if ((field === "fee_vnd" || field === "prize_total_vnd") && typeof v === "number") return formatVND(v) ?? "—";
  if (field === "participation_mode" && typeof v === "string") return MODE_LABEL[v] ?? v;
  if (field === "cross_university" && typeof v === "string")
    return v === "allowed" ? "Cho phép" : v === "same_institution_only" ? "Cùng một trường" : "Chưa rõ";
  if (field === "categories" && Array.isArray(v)) return v.map((x) => CATEGORY_LABEL[x] ?? x).join(", ");
  if (field === "entry_forms" && Array.isArray(v)) return v.map((f) => f.label).join(" · ");
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const last = parts[parts.length - 1] ?? "";
  const first = parts.length > 1 ? parts[0] : "";
  return ((first[0] ?? "") + (last[0] ?? "")).toUpperCase() || "?";
}
