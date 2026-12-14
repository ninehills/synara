import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchRemoteAnnouncementFeed, selectRemoteAnnouncement } from "./feed";

const notice = {
  id: "update-2026",
  title: "Update available",
  message: "Install the current version over your existing app.",
  url: "https://example.com/docs/desktop-and-updates",
  expiresAt: "2030-01-01T00:00:00Z",
  channels: ["production"],
  minVersion: "1.7.5",
  maxVersion: "1.8.0",
};
const feed = (item: unknown) => ({ schemaVersion: 1, announcements: [item] });
const select = (
  value: unknown,
  channel = "production" as const,
  version = "1.7.5",
  seen: readonly string[] = [],
) => selectRemoteAnnouncement(value, channel, version, seen, Date.parse("2026-01-01T00:00:00Z"));

afterEach(() => vi.unstubAllGlobals());

describe("remote announcement feed", () => {
  it("targets only unseen, unexpired notices within the specified channel and version range", () => {
    expect(select(feed(notice))?.id).toBe(notice.id);
    expect(select(feed(notice), "production", "1.8.0")?.id).toBe(notice.id);
    expect(select(feed(notice), "production", "1.8.1")).toBeNull();
    expect(select(feed(notice), "production", "1.7.4")).toBeNull();
    expect(
      selectRemoteAnnouncement(feed(notice), "beta", "1.7.5", [], Date.parse("2026-01-01")),
    ).toBeNull();
    expect(select(feed(notice), "production", "1.7.5", [notice.id])).toBeNull();
    expect(select(feed({ ...notice, expiresAt: "2025-01-01T00:00:00Z" }))).toBeNull();
  });

  it("rejects unsafe links and malformed or oversized content", () => {
    for (const url of [
      "javascript:alert(1)",
      "http://example.com/",
      "https://example.com:8443/",
      "https://user@example.com/",
    ]) {
      expect(select(feed({ ...notice, url }))).toBeNull();
    }
    expect(select(feed({ ...notice, title: "x".repeat(101) }))).toBeNull();
    expect(select(feed({ ...notice, minVersion: "bad" }))).toBeNull();
    expect(select({ schemaVersion: 2, announcements: [notice] })).toBeNull();
    expect(select({ schemaVersion: 1, announcements: Array(21).fill(notice) })).toBeNull();
  });

  it("returns an empty feed without making network requests", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    await expect(fetchRemoteAnnouncementFeed(signal)).resolves.toEqual({
      schemaVersion: 1,
      announcements: [],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
