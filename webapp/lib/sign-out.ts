"use client";
// Signing out, the same from the header menu and the account page: the session ends, and a
// cloud build left as the draft is cleared (shared school computers). Local builds stay.
import { authClient } from "./auth-client";
import { clearCloudDraft } from "./store";

export async function signOut(goTo?: string): Promise<void> {
  try {
    await authClient.signOut();
  } finally {
    clearCloudDraft();
    if (goTo) window.location.assign(goTo);
  }
}
