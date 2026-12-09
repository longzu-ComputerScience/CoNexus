"use client";

import { useToast } from "@/components/toast";

export const KIND: Record<string, string> = {
  duplicate_candidate: "Có thể trùng", field_conflict: "Mâu thuẫn thông tin", low_confidence: "Cần xác nhận là cuộc thi",
  submission: "Đóng góp", organizer_claim: "Yêu cầu BTC", report: "Báo cáo", extraction_failed: "Lỗi trích xuất",
};

/** Run an admin mutation with a toast for the outcome. */
export function useAction() {
  const toast = useToast();
  return async (fn: () => Promise<unknown>, ok: string, after?: () => void) => {
    try {
      await fn();
      toast("good", ok);
      after?.();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  };
}
