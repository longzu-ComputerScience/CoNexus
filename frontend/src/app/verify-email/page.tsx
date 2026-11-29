import { VerifyPage } from "@/components/verify";

export default function VerifyEmailPage() {
  return <VerifyPage endpoint="/api/auth/verify-email" success="Email đã được xác nhận." />;
}
