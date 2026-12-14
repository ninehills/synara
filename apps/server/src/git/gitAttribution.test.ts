import { describe, expect, it } from "vitest";

import { appendPullRequestAttribution, PULL_REQUEST_ATTRIBUTION_FOOTER } from "./gitAttribution.ts";

describe("appendPullRequestAttribution", () => {
  it("returns descriptions unchanged in self-hosted mode", () => {
    expect(PULL_REQUEST_ATTRIBUTION_FOOTER).toBe("");
    expect(appendPullRequestAttribution("## Summary\n- Fix the bug\n\n")).toBe(
      "## Summary\n- Fix the bug\n\n",
    );
    expect(appendPullRequestAttribution("")).toBe("");
    expect(appendPullRequestAttribution("  \n")).toBe("  \n");
    expect(appendPullRequestAttribution("This was created with Synara today.")).toBe(
      "This was created with Synara today.",
    );
  });
});
