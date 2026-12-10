import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import type { CompetitionDetail } from "../src/lib/types";
import { api, staffLogin } from "./helpers";

type Detail = { id: string; slug: string; opens_on: string | null; entry_forms: { label: string; url: string }[]; status: string };

/**
 * Registration forms live in the "Mở đăng ký" milestone, inside a disclosure. The header button scrolls there and
 * opens it; the disclosure is a native button, so the keyboard toggles it. Synthetic forms are set on an open
 * competition of the isolated E2E database through the moderator API, and the competition is restored afterwards.
 */
test("the header button opens the registration forms inside the registration milestone", async ({ page, request }) => {
  await staffLogin(request, "admin@example.com"); // admin powers come from the staff portal session only
  const list = await api<{ items: { slug: string }[] }>(request, "GET", "/api/competitions?page_size=50");
  let target: Detail | null = null;
  for (const item of list.items) {
    const d = await api<Detail>(request, "GET", `/api/competitions/${item.slug}`);
    if (d.status === "open") { target = d; break; }
  }
  expect(target, "an open competition in the E2E fixtures").toBeTruthy();
  const c = target!;
  const opens = new Date(Date.now() - 5 * 86400_000).toISOString().slice(0, 10);
  const forms = [
    { label: "Sinh viên đăng ký tại đây", url: "https://example.com/form-sinh-vien" },
    { label: "Cựu sinh viên đăng ký tại đây", url: "https://example.com/form-cuu-sinh-vien" },
  ];
  await api(request, "PATCH", `/api/admin/competitions/${c.id}`, { entry_forms: forms, registration_opens_on: opens });
  try {
    await page.goto(`/competitions/${c.slug}`);
    const disclosure = page.getByRole("button", { name: "Biểu mẫu đăng ký theo đối tượng (2)" });
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    // Inside the "Mở đăng ký" milestone of the timeline, not a separate section.
    const milestone = page.getByRole("listitem").filter({ hasText: "Mở đăng ký" });
    await expect(milestone.getByRole("button", { name: /Biểu mẫu đăng ký/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Biểu mẫu theo đối tượng" })).toHaveCount(0);

    await page.getByRole("link", { name: "Chọn biểu mẫu đăng ký" }).click();
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    await expect(disclosure).toBeFocused();
    await expect(page).toHaveURL(/#registration-forms$/);
    const link = page.getByRole("link", { name: "Sinh viên đăng ký", exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", forms[0].url);
    await expect(link).toHaveAttribute("target", "_blank");

    await disclosure.press("Enter");
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await expect(link).toBeHidden();
    await disclosure.press("Space");
    await expect(link).toBeVisible();

    const axe = await new AxeBuilder({ page }).include('section[aria-labelledby="timeline"]').withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

    // A link to the anchor opens the forms on arrival too.
    await page.goto(`/competitions/${c.slug}#registration-forms`);
    await expect(page.getByRole("button", { name: /Biểu mẫu đăng ký theo đối tượng/ })).toHaveAttribute("aria-expanded", "true");
  } finally {
    await api(request, "PATCH", `/api/admin/competitions/${c.id}`, { entry_forms: c.entry_forms, registration_opens_on: c.opens_on });
  }
});

test("registration routes by distinct form count, date availability, and competition status", async ({ page, request }) => {
  await staffLogin(request, "admin@example.com"); // admin powers come from the staff portal session only
  const c = await api<CompetitionDetail>(request, "GET", "/api/competitions/startup-challenge-2027");
  const endpoint = `/api/admin/competitions/${c.id}`;
  const url = "https://example.com/register";
  const form = { label: "Sinh viên đăng ký tại đây", url };
  const alumni = { label: "Cựu sinh viên đăng ký tại đây", url };
  const rules = "https://example.com/rules";
  const dateAfter = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
  const direct = page.getByRole("link", { name: "Đăng ký với ban tổ chức" });
  const chooser = page.getByRole("link", { name: "Chọn biểu mẫu đăng ký" });
  const anchor = page.locator("#registration-forms");
  async function edit(fields: object) {
    await api(request, "PATCH", endpoint, fields);
    await page.goto(`/competitions/${c.slug}`);
  }
  try {
    await edit({ registration_opens_on: null, registration_deadline: null, entry_forms: [], registration_url: url, rules_url: rules });
    await expect(direct).toHaveAttribute("href", url);
    await expect(direct).toHaveAttribute("target", "_blank");
    await expect(anchor).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Thời gian" })).toHaveCount(0);

    await edit({ entry_forms: [form], registration_url: null });
    await expect(direct).toHaveAttribute("href", url);
    await expect(direct).toHaveAccessibleDescription("Sinh viên đăng ký");
    await expect(anchor).toHaveCount(0);

    await edit({ entry_forms: [form, alumni] });
    await expect(direct).toHaveAccessibleDescription("Sinh viên đăng ký / Cựu sinh viên đăng ký");
    await expect(chooser).toHaveCount(0);

    await edit({ entry_forms: [form, { ...alumni, url: "https://example.com/alumni" }] });
    await chooser.press("Enter");
    const disclosure = anchor.getByRole("button");
    await expect(disclosure).toBeFocused();
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    await expect(anchor.locator("..")).toContainText("Đăng ký");
    await expect(page.getByText("Sắp tới", { exact: false })).toHaveCount(0);

    await edit({ registration_deadline: { date: dateAfter(10) } });
    await expect(anchor.locator("..")).toContainText("Hạn đăng ký");
    await edit({ registration_deadline: { date: dateAfter(-3) } });
    await expect(chooser).toHaveCount(0);
    await expect(anchor).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Xem thể lệ", exact: true })).toBeVisible();

    await edit({ registration_deadline: { date: dateAfter(10) }, entry_forms: [], registration_url: rules });
    await expect(direct).toHaveCount(0);
    await expect(chooser).toHaveCount(0);

    await api(request, "POST", `${endpoint}/state`, { lifecycle_flag: "cancelled" });
    await edit({ entry_forms: [form] });
    await expect(direct).toHaveCount(0);
    await expect(anchor).toHaveCount(0);
    await expect(page.locator('[aria-current="step"]')).toHaveCount(0);
  } finally {
    await api(request, "POST", `${endpoint}/state`, { lifecycle_flag: "none" });
    await api(request, "PATCH", endpoint, {
      registration_opens_on: c.opens_on, registration_deadline: c.deadline, entry_forms: c.entry_forms,
      registration_url: c.registration_url, rules_url: c.rules_url,
    });
  }
});
