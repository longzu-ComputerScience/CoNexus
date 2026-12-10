import { permanentRedirect } from "next/navigation";

/** The privacy summary grew into the full policy at /privacy; old links keep working. */
export default function OldPrivacyPage() {
  permanentRedirect("/privacy");
}
