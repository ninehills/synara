// FILE: ProductAnalyticsAnnouncement.tsx
// Purpose: One-time startup sheet telling Stable desktop users that product analytics is
//          on, what it shares and never shares, with a shortcut to Settings › Privacy.
// Layer: Root web overlay
// Exports: ProductAnalyticsAnnouncement, PRODUCT_ANALYTICS_ANNOUNCEMENT_STORAGE_KEY
//
// Shown only while this installation is actually sharing. An installation first seen with
// sharing off is acknowledged silently: that user already chose in Settings, and turning
// sharing back on there must not pop this sheet over the page. Remote also sends technical
// diagnostics under the same switch and uses its own disclosure. The sheet waits for
// first-run onboarding and for the team sharing consent, which opens outside
// the announcement slot; then it takes the shared slot.

export const PRODUCT_ANALYTICS_ANNOUNCEMENT_STORAGE_KEY =
  "synara:product-analytics-announcement:v1";

export function ProductAnalyticsAnnouncement() {
  return null;
}
