import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReliabilityReporter } from "./reliabilityReporter";

describe("ReliabilityReporter (disabled in self-hosted mode)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("stays a no-op with zero disk writes and zero outbound requests", async () => {
    const homeDir = mkdtempSync(join(tmpdir(), "synara-reliability-"));
    dirs.push(homeDir);
    const fetcher = vi.fn<typeof fetch>();

    const reporter = new ReliabilityReporter({
      homeDir,
      channel: "stable",
      appVersion: "1.0.0",
      platform: "linux",
      fetcher,
    });

    reporter.setEnabled(true);
    reporter.start();
    reporter.track({ code: "backend.spawn_failed" });
    await reporter.flush();
    reporter.dispose();

    expect(fetcher).not.toHaveBeenCalled();
    expect(readdirSync(homeDir)).toEqual([]);
  });
});
