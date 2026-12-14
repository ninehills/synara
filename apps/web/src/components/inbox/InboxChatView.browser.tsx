import "../../index.css";

import { CHAT_SURFACE_HEADER_HEIGHT_PX } from "@synara/shared/desktopChrome";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type CSSProperties } from "react";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

import { useSyncDesktopTopBarTrafficLightGutterZoom } from "~/hooks/useDesktopTopBarGutter";
import { AppShellTopStrip } from "../AppShellTopStrip";
import { SidebarLeadingControlsDock } from "../SidebarHeaderNavigationControls";
import { SidebarProvider, useSidebar } from "../ui/sidebar";
import {
  InboxChatView,
  type InboxChatRowView,
  type InboxRunningView,
  type InboxWaitingView,
} from "./InboxChatView";

vi.mock("~/env", () => ({ isElectron: true }));

function nativeDragRegionAt(container: HTMLElement, x: number, y: number) {
  let region = "";
  for (const element of container.querySelectorAll<HTMLElement>("*")) {
    const appRegion = getComputedStyle(element).getPropertyValue("app-region");
    if (appRegion !== "drag" && appRegion !== "no-drag") continue;
    const bounds = element.getBoundingClientRect();
    if (x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom) {
      region = appRegion;
    }
  }
  return region;
}

function InboxRailShell({
  rows = [],
  running = [],
  waiting = [],
  onOpenPage,
}: {
  readonly rows?: readonly InboxChatRowView[];
  readonly running?: readonly InboxRunningView[];
  readonly waiting?: readonly InboxWaitingView[];
  readonly onOpenPage: () => void;
}) {
  const { open } = useSidebar();
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  const [route, setRoute] = useState<HTMLDivElement | null>(null);
  return (
    <SidebarLeadingControlsDock routeColumn={route} railSlot={rail}>
      <div className="flex min-h-0 shrink-0 flex-col">
        <AppShellTopStrip />
        <div className="flex min-h-0 flex-1">
          <div ref={setRail} className="flex shrink-0" style={{ width: "var(--app-rail-width)" }} />
          <div
            className="app-rail-panel"
            style={{ width: open ? 272 : 0, flexShrink: 0 }}
            data-slot="sidebar"
            data-side="left"
            data-state={open ? "expanded" : "collapsed"}
          />
        </div>
      </div>
      <div ref={setRoute} className="relative flex h-svh min-h-0 min-w-0 flex-1">
        <InboxChatView
          rows={rows}
          running={running}
          waiting={waiting}
          nowMs={Date.parse("2026-12-14T12:00:00.000Z")}
          placeholder={null}
          hasEarlier={false}
          loadingEarlier={false}
          onLoadEarlier={() => {}}
          onOpen={() => {}}
          onOpenPage={onOpenPage}
          replyTarget={null}
          onReply={() => {}}
          onClearReply={() => {}}
          onSend={async () => true}
        />
      </div>
    </SidebarLeadingControlsDock>
  );
}

function DesktopInboxShell({
  rows = [],
  running = [],
  waiting = [],
  onOpenPage,
}: {
  readonly rows?: readonly InboxChatRowView[];
  readonly running?: readonly InboxRunningView[];
  readonly waiting?: readonly InboxWaitingView[];
  readonly onOpenPage: () => void;
}) {
  useSyncDesktopTopBarTrafficLightGutterZoom();
  return (
    <SidebarProvider
      defaultOpen={false}
      data-sidebar-layout="rail"
      style={{ "--app-top-strip-height": `${CHAT_SURFACE_HEADER_HEIGHT_PX}px` } as CSSProperties}
    >
      <InboxRailShell rows={rows} running={running} waiting={waiting} onOpenPage={onOpenPage} />
    </SidebarProvider>
  );
}

const SAMPLE_ROWS: readonly InboxChatRowView[] = [
  { kind: "day", key: "day:2026-12-14", at: "2026-12-14T11:30:00.000Z" },
  {
    kind: "message",
    key: "msg:1",
    face: { kind: "provider", provider: "codex" },
    title: "Fix Inbox header layout",
    host: null,
    outcome: "completed",
    needsYou: false,
    recap: "Updated InboxChatView to use RouteSurfaceHeader so the title clears traffic lights.",
    at: "2026-12-14T11:45:00.000Z",
    unread: true,
    filesChanged: 2,
    durationMs: 92_000,
  },
];

const SAMPLE_WAITING: readonly InboxWaitingView[] = [
  {
    key: "waiting:1",
    face: { kind: "provider", provider: "claudeAgent" },
    title: "Release v2.2.0-s",
    host: null,
    kind: "approval",
  },
];

describe("InboxChatView header layout", () => {
  it("clears macOS traffic lights and docked navigation controls without overlap", async () => {
    await page.viewport(1280, 800);
    const root = document.documentElement;
    const previousRuntime = root.getAttribute("data-runtime");
    const platform = vi.spyOn(window.navigator, "platform", "get").mockReturnValue("MacIntel");
    root.setAttribute("data-runtime", "electron");

    const onOpenPage = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await render(
      <QueryClientProvider client={client}>
        <DesktopInboxShell onOpenPage={onOpenPage} />
      </QueryClientProvider>,
    );
    try {
      const header = view.container.querySelector<HTMLElement>(".inbox-chat header")!;
      const pill = view.container.querySelector<HTMLElement>(".inbox-chat__pill")!;
      const badge = page.getByText("Beta", { exact: true }).element();
      const toggle = page.getByRole("button", { name: "Toggle thread sidebar" }).element();
      const forward = page.getByRole("button", { name: "Forward", exact: true }).element();
      const openPage = page.getByRole("button", { name: "Open the Inbox page" });

      await expect.element(openPage).toBeVisible();
      expect(Math.round(header.getBoundingClientRect().height)).toBe(CHAT_SURFACE_HEADER_HEIGHT_PX);

      await expect
        .poll(() => {
          const toggleRect = toggle.getBoundingClientRect();
          const forwardRect = forward.getBoundingClientRect();
          const pillRect = pill.getBoundingClientRect();
          const badgeRect = badge.getBoundingClientRect();
          return {
            toggleClearsTrafficLights: toggleRect.left >= 89,
            pillClearsForward: pillRect.left > forwardRect.right,
            badgeAfterPill: badgeRect.left >= pillRect.right,
            alignedVertically: Math.abs(pillRect.top + pillRect.height / 2 - 22) < 2,
          };
        })
        .toEqual({
          toggleClearsTrafficLights: true,
          pillClearsForward: true,
          badgeAfterPill: true,
          alignedVertically: true,
        });

      const badgeRect = badge.getBoundingClientRect();
      const openPageRect = openPage.element().getBoundingClientRect();
      expect(
        nativeDragRegionAt(
          view.container,
          (badgeRect.right + openPageRect.left) / 2,
          header.getBoundingClientRect().top + header.getBoundingClientRect().height / 2,
        ),
      ).toBe("drag");
      expect(
        nativeDragRegionAt(
          view.container,
          openPageRect.left + openPageRect.width / 2,
          openPageRect.top + openPageRect.height / 2,
        ),
      ).toBe("no-drag");

      await userEvent.click(openPage.element());
      expect(onOpenPage).toHaveBeenCalledOnce();

      root.setAttribute("data-macos-fullscreen", "");
      await expect
        .poll(() => pill.getBoundingClientRect().left - forward.getBoundingClientRect().right)
        .toBeGreaterThan(0);
    } finally {
      await view.unmount();
      client.clear();
      platform.mockRestore();
      root.removeAttribute("data-macos-fullscreen");
      if (previousRuntime === null) root.removeAttribute("data-runtime");
      else root.setAttribute("data-runtime", previousRuntime);
    }
  });

  it("keeps header, waiting cards, and messages aligned when messages exist", async () => {
    await page.viewport(1280, 800);
    const root = document.documentElement;
    const previousRuntime = root.getAttribute("data-runtime");
    const platform = vi.spyOn(window.navigator, "platform", "get").mockReturnValue("MacIntel");
    root.setAttribute("data-runtime", "electron");

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await render(
      <QueryClientProvider client={client}>
        <DesktopInboxShell rows={SAMPLE_ROWS} waiting={SAMPLE_WAITING} onOpenPage={() => {}} />
      </QueryClientProvider>,
    );
    try {
      const header = view.container.querySelector<HTMLElement>(".inbox-chat header")!;
      const pill = view.container.querySelector<HTMLElement>(".inbox-chat__pill")!;
      const forward = page.getByRole("button", { name: "Forward", exact: true }).element();
      const waitingSection = view.container.querySelector<HTMLElement>(".inbox-waiting")!;
      const message = view.container.querySelector<HTMLElement>(".inbox-message")!;

      await expect.element(page.getByText("Fix Inbox header layout")).toBeVisible();
      await expect
        .poll(() => {
          const headerRect = header.getBoundingClientRect();
          const pillRect = pill.getBoundingClientRect();
          const forwardRect = forward.getBoundingClientRect();
          const waitingRect = waitingSection.getBoundingClientRect();
          const messageRect = message.getBoundingClientRect();
          return {
            headerHeight: Math.round(headerRect.height),
            pillClearsForward: pillRect.left > forwardRect.right,
            waitingBelowHeader: waitingRect.top >= headerRect.bottom,
            messageBelowWaiting: messageRect.top >= waitingRect.bottom,
          };
        })
        .toEqual({
          headerHeight: CHAT_SURFACE_HEADER_HEIGHT_PX,
          pillClearsForward: true,
          waitingBelowHeader: true,
          messageBelowWaiting: true,
        });
    } finally {
      await view.unmount();
      client.clear();
      platform.mockRestore();
      root.removeAttribute("data-macos-fullscreen");
      if (previousRuntime === null) root.removeAttribute("data-runtime");
      else root.setAttribute("data-runtime", previousRuntime);
    }
  });
});
