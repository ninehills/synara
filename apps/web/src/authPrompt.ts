// FILE: authPrompt.ts
// Purpose: Renders a lightweight pairing-code sign-in screen when a browser hits `/`
//          against an authenticated server without an active session cookie.

export interface AuthPromptDependencies {
  readonly fetch: typeof globalThis.fetch;
  readonly reload: () => void;
  readonly getRoot: () => HTMLElement | null;
}

const DEFAULT_DEPENDENCIES: AuthPromptDependencies = {
  fetch: (input, init) => globalThis.fetch(input, init),
  reload: () => window.location.reload(),
  getRoot: () => document.getElementById("root"),
};

export function renderAuthPrompt(
  dependencies: AuthPromptDependencies = DEFAULT_DEPENDENCIES,
): void {
  const root = dependencies.getRoot();
  if (!root) return;

  document.title = "Sign in · Synara";
  root.innerHTML = "";

  const main = document.createElement("main");
  main.style.cssText =
    "min-height:100dvh;box-sizing:border-box;display:grid;place-items:center;padding:calc(24px + env(safe-area-inset-top, 0px)) 20px calc(24px + env(safe-area-inset-bottom, 0px));background:#10110f;color:#f3f0e8;font-family:'DM Sans',system-ui,-apple-system,sans-serif";

  const section = document.createElement("section");
  section.style.cssText =
    "position:relative;width:min(100%,440px);border:1px solid #373a34;border-radius:16px;background:#171915;padding:clamp(24px,6vw,36px);box-shadow:0 18px 48px rgba(0,0,0,0.45)";

  const eyebrow = document.createElement("p");
  eyebrow.textContent = "SYNARA REMOTE ACCESS";
  eyebrow.style.cssText =
    "margin:0 0 12px;color:#d6ff55;font:600 12px/1.2 'Geist Mono',ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase";

  const title = document.createElement("h1");
  title.tabIndex = -1;
  title.textContent = "Enter pairing code";
  title.style.cssText =
    "margin:0;color:#fffdf7;font-size:28px;font-weight:600;line-height:1.15;letter-spacing:-.03em";

  const description = document.createElement("p");
  description.textContent =
    "Open Settings → Connections → Local Network on your desktop to scan a QR code or generate a 12-character pairing code.";
  description.style.cssText = "margin:12px 0 0;color:#b8bbb2;font-size:14px;line-height:1.55";

  const form = document.createElement("form");
  form.noValidate = true;
  form.style.cssText = "margin-top:22px;display:flex;flex-direction:column;gap:12px";

  const label = document.createElement("label");
  label.htmlFor = "synara-pairing-code";
  label.textContent = "Pairing code or access token";
  label.style.cssText = "font-size:13px;font-weight:500;color:#d7dad2";

  const input = document.createElement("input");
  input.id = "synara-pairing-code";
  input.name = "credential";
  input.type = "text";
  input.autocomplete = "one-time-code";
  input.autocapitalize = "off";
  input.spellcheck = false;
  input.placeholder = "XXXX-XXXX-XXXX";
  input.style.cssText =
    "width:100%;box-sizing:border-box;border:1px solid #3c4038;border-radius:10px;background:#10110f;color:#fffdf7;padding:12px 14px;font:500 16px/1.3 'Geist Mono',ui-monospace,monospace;letter-spacing:.06em;outline:none";

  const errorBox = document.createElement("p");
  errorBox.setAttribute("role", "alert");
  errorBox.style.cssText =
    "margin:0;min-height:20px;color:#ff8a80;font-size:13px;line-height:1.4;display:none";

  const button = document.createElement("button");
  button.type = "submit";
  button.textContent = "Connect";
  button.style.cssText =
    "width:100%;border:none;border-radius:10px;background:#d6ff55;color:#10110f;padding:12px 16px;font-size:15px;font-weight:600;cursor:pointer";

  const setError = (message: string | null) => {
    if (!message) {
      errorBox.textContent = "";
      errorBox.style.display = "none";
      return;
    }
    errorBox.textContent = message;
    errorBox.style.display = "block";
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const credential = input.value.trim();
    if (!credential) {
      setError("Enter a pairing code or access token.");
      input.focus();
      return;
    }

    setError(null);
    button.disabled = true;
    button.textContent = "Connecting…";
    input.disabled = true;

    void dependencies
      .fetch("/api/auth/bootstrap", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential }),
      })
      .then(async (response) => {
        if (response.ok) {
          dependencies.reload();
          return;
        }
        const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
        const message =
          typeof payload?.error === "string" && payload.error.trim().length > 0
            ? payload.error.trim()
            : "Invalid or expired pairing code.";
        setError(message);
      })
      .catch(() => {
        setError("Could not reach the Synara server. Check your connection and try again.");
      })
      .finally(() => {
        button.disabled = false;
        button.textContent = "Connect";
        input.disabled = false;
      });
  });

  form.append(label, input, errorBox, button);
  section.append(eyebrow, title, description, form);
  main.append(section);
  root.append(main);
  input.focus();
}

export async function shouldRenderBrowserAuthPrompt(
  fetchImpl: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init),
): Promise<boolean> {
  try {
    const response = await fetchImpl("/api/auth/session", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return false;
    const payload = (await response.json().catch(() => null)) as {
      authenticated?: unknown;
      authRequired?: unknown;
    } | null;
    return payload?.authRequired === true && payload.authenticated !== true;
  } catch {
    return false;
  }
}
