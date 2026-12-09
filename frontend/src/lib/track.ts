"use client";

/**
 * First-party, privacy-preserving usage events (see backend conexus/analytics.py). The visit id is random per browser
 * tab (sessionStorage), never tied to a person, and only lets the server count one view per tab per day. Sending is
 * fire-and-forget: a failure is ignored and the page never waits for it.
 */
type EventName = "competition_view" | "registration_click" | "rules_click" | "search";

function visitId(): string | undefined {
  try {
    let v = sessionStorage.getItem("cx-visit");
    if (!v) {
      v = crypto.randomUUID().replaceAll("-", "");
      sessionStorage.setItem("cx-visit", v);
    }
    return v;
  } catch {
    return undefined;
  }
}

export function track(name: EventName, competition?: string, props?: Record<string, unknown>): void {
  try {
    if (navigator.webdriver) return; // automated browsers (test runners, scrapers) are not visitors
    void fetch("/api/events", {
      method: "POST",
      keepalive: true, // survives navigating away to the organiser's site
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Requested-With": "conexus" },
      body: JSON.stringify({ name, competition, visit: visitId(), props }),
    }).catch(() => undefined);
  } catch {
    /* analytics must never break the page */
  }
}
