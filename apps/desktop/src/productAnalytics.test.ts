import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProductAnalytics } from "./productAnalytics";

describe("ProductAnalytics (disabled in self-hosted mode)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("remains disabled with zero disk writes and zero outbound requests", async () => {
    const homeDir = mkdtempSync(join(tmpdir(), "synara-product-analytics-"));
    dirs.push(homeDir);
    const fetcher = vi.fn<typeof fetch>();

    const analytics = new ProductAnalytics({
      homeDir,
      channel: "stable",
      appVersion: "1.0.0",
      platform: "linux",
      defaultEnabled: true,
      fetcher,
    });

    analytics.initialize();
    expect(analytics.getState()).toEqual({ enabled: false });
    expect(analytics.setEnabled(true)).toEqual({ enabled: false });
    expect(analytics.setEnabled(false)).toEqual({ enabled: false });

    const listener = vi.fn();
    const unsubscribe = analytics.onChange(listener);
    analytics.start();
    analytics.track({ event: "app.open", outcome: "succeeded" });
    analytics.trackReliability({ code: "backend.spawn_failed" });
    await analytics.flush();
    unsubscribe();
    analytics.dispose();

    expect(listener).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(readdirSync(homeDir)).toEqual([]);
  });
});
