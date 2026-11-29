import { VerifyPage } from "@/components/verify";

export default function VerifyStudentPage() {
  return <VerifyPage endpoint="/api/me/student-verification/confirm" success="Đã xác minh tư cách sinh viên" />;
}
