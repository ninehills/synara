// FILE: gitAttribution.ts
// Purpose: The optional "Created with Synara" footer appended to the description of a
//          pull request Synara creates.
// Layer: Git text helpers (pure)
// Exports: PULL_REQUEST_ATTRIBUTION_FOOTER, appendPullRequestAttribution

export const PULL_REQUEST_ATTRIBUTION_FOOTER = "";

export function appendPullRequestAttribution(body: string): string {
  return body;
}
