// Product-consent host execution snapshots, frozen once per completed UTC day.
// Reuses the former Beta turn grouping; health diagnostics remain a separate owner.
import {
  HOST_USAGE_MAX_COUNTER,
  HOST_USAGE_MAX_ROWS,
  HOST_USAGE_MAX_TURNS,
  HOST_USAGE_RECEIPT_DAYS,
  type HostUsageRow,
  type HostUsageSnapshot,
} from "@synara/contracts/hostUsage";
import {
  HOST_USAGE_DAY_MS,
  HOST_USAGE_DIRECTORY,
  HOST_USAGE_POLICY_FILE,
  HOST_USAGE_RECEIPTS_FILE,
  HOST_USAGE_SETTLE_MS,
} from "@synara/shared/hostUsage";
import { usageTurnCategories } from "@synara/shared/usageAnalytics";
import { Effect, FileSystem, Path } from "effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";
import { writeFileStringAtomically } from "./atomicWrite";

interface TurnRow {
  state: string;
  provider: string | null;
  model: string | null;
  effort: string | null;
  interactionMode: string | null;
  runtimeMode: string | null;
  origin: string | null;
  durationMs: number | null;
  usage: string | null;
}
const OUTCOMES = { completed: "succeeded", error: "failed", interrupted: "cancelled" } as const;
const TOKEN_FIELDS = [
  ["inputTokens", "inputSamples", "inputTokens"],
  ["outputTokens", "outputSamples", "outputTokens"],
  ["cachedInputTokens", "cachedInputSamples", "cacheReadInputTokens"],
] as const;
const validCount = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= HOST_USAGE_MAX_COUNTER;

/** A field is measured only when every entry provides it; an explicit zero remains measured. */
function tokenMeasurements(raw: string | null) {
  const result: {
    inputTokens: number | null;
    outputTokens: number | null;
    cachedInputTokens: number | null;
    truncated: boolean;
  } = { inputTokens: null, outputTokens: null, cachedInputTokens: null, truncated: false };
  if (!raw) return result;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return result;
    const entries = Object.values(parsed);
    if (entries.length > 64) return { ...result, truncated: true };
    if (entries.length === 0) return result;
    for (const [field, , key] of TOKEN_FIELDS) {
      let sum = 0;
      let measured = true;
      for (const entry of entries) {
        const value =
          entry && typeof entry === "object" && !Array.isArray(entry)
            ? (entry as Record<string, unknown>)[key]
            : undefined;
        if (!validCount(value) || !validCount(sum + value)) {
          measured = false;
          break;
        }
        sum += value;
      }
      if (measured) result[field] = sum;
    }
  } catch {
    /* Missing/corrupt usage never becomes a measured zero. */
  }
  return result;
}

/** Bounded, finite grouping with independent token denominators and explicit truncation. */
function aggregateTurns(turns: readonly TurnRow[]) {
  const groups = new Map<string, { row: HostUsageRow; overflow: Set<string> }>();
  let tokenTruncatedTurns = 0;
  let cappedMeasurements = 0;
  for (const turn of turns) {
    const outcome = OUTCOMES[turn.state as keyof typeof OUTCOMES];
    if (!outcome) continue;
    const dimensions = { ...usageTurnCategories(turn), outcome };
    const key = Object.values(dimensions).join("|");
    let group = groups.get(key);
    if (!group) {
      if (groups.size >= HOST_USAGE_MAX_ROWS) continue;
      group = {
        row: {
          ...dimensions,
          turns: 0,
          durationMs: 0,
          durationSamples: 0,
          inputTokens: 0,
          inputSamples: 0,
          outputTokens: 0,
          outputSamples: 0,
          cachedInputTokens: 0,
          cachedInputSamples: 0,
        },
        overflow: new Set(),
      };
      groups.set(key, group);
    }
    const row = group.row as { -readonly [Key in keyof HostUsageRow]: HostUsageRow[Key] };
    row.turns += 1;
    const add = (
      field: "durationMs" | "inputTokens" | "outputTokens" | "cachedInputTokens",
      samples: "durationSamples" | "inputSamples" | "outputSamples" | "cachedInputSamples",
      value: number | null,
    ) => {
      if (value === null || !validCount(value) || group!.overflow.has(field)) return;
      if (!validCount(row[field] + value)) {
        row[field] = 0;
        row[samples] = 0;
        group!.overflow.add(field);
        cappedMeasurements += 1;
      } else {
        row[field] += value;
        row[samples] += 1;
      }
    };
    add(
      "durationMs",
      "durationSamples",
      turn.durationMs === null ? null : Math.round(turn.durationMs),
    );
    const tokens = tokenMeasurements(turn.usage);
    if (tokens.truncated) tokenTruncatedTurns += 1;
    for (const [field, samples] of TOKEN_FIELDS) add(field, samples, tokens[field]);
  }
  const rows = [...groups.values()].map(({ row }) => row);
  return {
    rows,
    includedTurns: rows.reduce((n, row) => n + row.turns, 0),
    tokenTruncatedTurns,
    cappedMeasurements,
  };
}

/** Disabled in self-hosted mode. */
export const writeHostUsageSnapshots = (_homeDir: string, _now = Date.now()) => Effect.void;

/** Disabled in self-hosted mode. */
export const startHostUsageSnapshotJob = (_homeDir: string) => Effect.void;
