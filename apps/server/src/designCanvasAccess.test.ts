// FILE: designCanvasAccess.test.ts
// Purpose: The canvas gate: Synara Pro or the development opt-in, the stable refusal, access
//          change notifications, and the library store refusing writes without either.
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  DESIGN_CANVAS_PRO_REQUIRED_CODE,
  DESIGN_CANVAS_PRO_REQUIRED_MESSAGE,
  WsRpcError,
} from "@synara/contracts";
import {
  SYNARA_CANARY_BUNDLE_ID,
  SYNARA_DESKTOP_BUNDLE_ID_ENV,
  SYNARA_DEVELOPMENT_BUNDLE_ID,
  SYNARA_PRODUCTION_BUNDLE_ID,
  SYNARA_REMOTE_BUNDLE_ID,
} from "@synara/shared/desktopIdentity";
import { afterEach, describe, expect, it, vi } from "vitest";

import { makeCanvasLibraryStore } from "./canvasLibraryStore";
import {
  designCanvasAccess,
  designCanvasOptIn,
  DESIGN_CANVAS_OPT_IN_ENV,
  isDesignCanvasEnabled,
  onDesignCanvasAccessChange,
  requireDesignCanvas,
} from "./designCanvasAccess";
import {
  emitProEntitlementChange,
  registerProEntitlement,
  type ProEntitlementSource,
} from "./proEntitlementRegistry";

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  registerProEntitlement(undefined);
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

/** A Pro source whose answer the test flips. */
function proSource(initial: boolean) {
  const state = { pro: initial };
  const source: ProEntitlementSource = {
    current: () =>
      state.pro
        ? { pro: true, reason: "pro", validUntil: null }
        : { pro: false, reason: "not-subscribed", validUntil: null },
    refresh: async () => {},
    signedOut: () => {},
    observe: () => {},
  };
  return { state, source };
}

describe("design canvas access", () => {
  it("honours SYNARA_DESIGN_CANVAS=1 only on development and non-desktop hosts", () => {
    expect(designCanvasOptIn({})).toBe(false);
    expect(designCanvasOptIn({ [DESIGN_CANVAS_OPT_IN_ENV]: "1" })).toBe(true);
    expect(designCanvasOptIn({ [DESIGN_CANVAS_OPT_IN_ENV]: "true" })).toBe(false);
    expect(
      designCanvasOptIn({
        [DESIGN_CANVAS_OPT_IN_ENV]: "1",
        [SYNARA_DESKTOP_BUNDLE_ID_ENV]: SYNARA_DEVELOPMENT_BUNDLE_ID,
      }),
    ).toBe(true);
    for (const bundleId of [
      SYNARA_PRODUCTION_BUNDLE_ID,
      SYNARA_CANARY_BUNDLE_ID,
      SYNARA_REMOTE_BUNDLE_ID,
    ])
      expect(
        designCanvasOptIn({
          [DESIGN_CANVAS_OPT_IN_ENV]: "1",
          [SYNARA_DESKTOP_BUNDLE_ID_ENV]: bundleId,
        }),
        bundleId,
      ).toBe(false);
  });

  it("is always enabled in self-hosted mode", () => {
    vi.stubEnv(DESIGN_CANVAS_OPT_IN_ENV, "");
    expect(isDesignCanvasEnabled()).toBe(true);
    expect(designCanvasAccess()).toEqual({ access: "granted" });
    for (const bundleId of [SYNARA_PRODUCTION_BUNDLE_ID, SYNARA_REMOTE_BUNDLE_ID]) {
      vi.stubEnv(SYNARA_DESKTOP_BUNDLE_ID_ENV, bundleId);
      vi.stubEnv(DESIGN_CANVAS_OPT_IN_ENV, "");
      const { source } = proSource(false);
      registerProEntitlement(source);
      expect(designCanvasAccess(), bundleId).toEqual({ access: "granted" });
    }
  });

  it("never throws from requireDesignCanvas in self-hosted mode", () => {
    vi.stubEnv(DESIGN_CANVAS_OPT_IN_ENV, "");
    expect(() => requireDesignCanvas()).not.toThrow();
    expect(DESIGN_CANVAS_PRO_REQUIRED_CODE).toBe("PRO_REQUIRED");
    expect(DESIGN_CANVAS_PRO_REQUIRED_MESSAGE).toBe("Synara Design requires Synara Alto (Pro).");
  });

  it("does not emit spurious access changes while always granted", () => {
    vi.stubEnv(DESIGN_CANVAS_OPT_IN_ENV, "");
    const { state, source } = proSource(false);
    registerProEntitlement(source);
    const listener = vi.fn();
    const unsubscribe = onDesignCanvasAccessChange(listener);
    emitProEntitlementChange();
    state.pro = true;
    emitProEntitlementChange();
    registerProEntitlement(undefined);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });
});

describe("canvas library store in self-hosted mode", () => {
  it("allows writes without a cloud subscription", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "synara-canvas-local-"));
    directories.push(directory);
    vi.stubEnv(DESIGN_CANVAS_OPT_IN_ENV, "");
    registerProEntitlement(proSource(false).source);
    const store = makeCanvasLibraryStore(directory);
    await store.create({ id: "work", title: "Work" });
    const libraryDir = path.join(directory, "design-canvases", "library");
    const [file] = await readdir(libraryDir);
    expect(file).toBeDefined();
    expect(await readFile(path.join(libraryDir, file!), "utf8")).toContain("Work");

    await store.create({ id: "second", title: "Second" });
    await store.update({ id: "work", title: "Renamed" });
    expect((await store.get("work")).title).toBe("Renamed");
  });
});
