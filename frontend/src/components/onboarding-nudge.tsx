"use client";

import Link from "next/link";

import { useMe } from "@/lib/auth";

/** Shown where suggestions would be, when there are none because the profile is not set up yet. */
export function OnboardingNudge() {
  const { me } = useMe();
  if (!me || me.onboarded) return null;
  return (
    <p className="mt-6 rounded-md border border-line bg-surface px-4 py-3 text-sm text-ink-2">
      Hoàn thiện <Link className="link" href="/onboarding">hồ sơ và kỹ năng</Link> để nhận gợi ý cuộc thi phù hợp với bạn.
    </p>
  );
}
