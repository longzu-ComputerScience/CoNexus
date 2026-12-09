import "server-only";

import { atLeast, currentUser } from "./server-auth";

/** For admin-only pages inside the portal (the portal layout already requires moderator). */
export async function isAdmin(): Promise<boolean> {
  return atLeast(await currentUser(), "admin");
}
