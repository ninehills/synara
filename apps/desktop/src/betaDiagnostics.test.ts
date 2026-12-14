import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BETA_DIAGNOSTICS_ENDPOINT,
  BetaDiagnostics,
  resolveBetaDiagnosticsEndpoint,
  sanitizeBetaDiagnosticsPayload,
} from "./betaDiagnostics";

describe("BetaDiagnostics (disabled in self-hosted mode)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("exposes an empty diagnostics endpoint and ignores overrides", () => {
    expect(BETA_DIAGNOSTICS_ENDPOINT).toBe("");
    expect(resolveBetaDiagnosticsEndpoint({})).toBe("");
    expect(
      resolveBetaDiagnosticsEndpoint({
        SYNARA_BETA_DIAGNOSTICS_URL: "https://diagnostics.example.test",
      }),
    ).toBe("");
  });

  it("stays disabled as a no-op with zero disk writes and zero network requests", async () => {
    const homeDir = mkdtempSync(join(tmpdir(), "synara-beta-diag-"));
    dirs.push(homeDir);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const diagnostics = new BetaDiagnostics({
      homeDir,
      appVersion: "1.0.0",
      platform: "linux",
      arch: "x64",
    });

    expect(diagnostics.isCollecting()).toBe(false);
    expect(diagnostics.hasInstallPending()).toBe(false);

    diagnostics.start();
    expect(diagnostics.track("app.start", { kind: "lifecycle" })).toBeUndefined();
    expect(
      diagnostics.trackIssue("main", { code: "backend.exit_before_ready", reason: "crash" }),
    ).toBeNull();
    expect(diagnostics.getReportStatus("any-id")).toBe("unavailable");
    diagnostics.recordActivity({ activity: "browser.open", phase: "started" });
    diagnostics.trackError("main", new Error("boom"));
    diagnostics.maybeTrackDailyUsage();
    await diagnostics.flush();
    await diagnostics.dispose();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readdirSync(homeDir)).toEqual([]);
  });

  it("keeps payload sanitization helper operational", () => {
    expect(
      sanitizeBetaDiagnosticsPayload({
        kind: "lifecycle",
        durationMs: 42,
        osVersion: "15.3.1",
        locale: "en-US",
      }),
    ).toEqual({
      kind: "lifecycle",
      durationMs: 42,
      osVersion: "15.3",
      locale: "en",
    });
  });
});
