// FILE: betaUsageSnapshot.ts
// Purpose: Computes the anonymous last-24h usage snapshot for Synara Remote.
// Layer: Server maintenance task — runs only on Remote desktop builds.
//
// The desktop main process cannot reach the projection database, so the server
// writes counts to <home>/diagnostics/usage-snapshot.json and the main
// process relays them as one `usage.daily` diagnostics event per UTC day.
// Only fixed health counts are written. Model/effort/token usage belongs to the
// product-consent pipeline in hostUsageSnapshot.ts. Never thread titles,
// paths, prompts, or provider payloads.

import { Effect, Path } from "effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { writeFileStringAtomically } from "./atomicWrite";

export const BETA_USAGE_SNAPSHOT_FILE_NAME = "usage-snapshot.json";
export const BETA_USAGE_SNAPSHOT_INTERVAL_MS = 6 * 60 * 60 * 1000;
const BETA_USAGE_SNAPSHOT_WINDOW_MS = 24 * 60 * 60 * 1000;

interface CountRow {
  readonly n: number;
}

/** Disabled in self-hosted mode. */
export const writeBetaUsageSnapshot = (_homeDir: string) => Effect.void;

/** Disabled in self-hosted mode. */
export const startBetaUsageSnapshotJob = (_homeDir: string) => Effect.void;
