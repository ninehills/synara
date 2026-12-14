// FILE: GlobalAccountDialogs.tsx
// Purpose: Mounts the single sign-in and onboarding dialogs and sequences them:
// any successful auth with a null profile flows straight into onboarding, which
// stays up (required) until the profile write succeeds. Also catches a session
// recovered out-of-band (reconnect after a dropped completeSso) that has no
// profile yet. While the first-run tour is open it owns both steps (sign-in and
// profile are embedded there), so the modal waits for it to close.
// Layer: Web account feature (rendered once from the root route).

export function GlobalAccountDialogs() {
  return null;
}
