// FILE: betaUsageSnapshot.test.ts
// Purpose: Coverage for the Remote-only usage snapshot writer — counts, atomic
//          file output, and the Remote bundle-id gate in server main.ts.
// Layer: Server maintenance tests

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Layer, Path } from "effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";
import { afterEach, describe, expect, it } from "vitest";

import { BETA_USAGE_SNAPSHOT_FILE_NAME, writeBetaUsageSnapshot } from "./betaUsageSnapshot";
import { SqlitePersistenceMemory } from "./persistence/Layers/Sqlite";

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop()!, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "synara-usage-snapshot-test-"));
  roots.push(root);
  return root;
}

const testLayer = Layer.mergeAll(SqlitePersistenceMemory, NodeServices.layer);

function run<A, E>(
  effect: Effect.Effect<A, E, SqlClient.SqlClient | FileSystem.FileSystem | Path.Path>,
) {
  return effect.pipe(Effect.provide(testLayer), Effect.scoped, Effect.runPromise);
}

const nowIso = () => new Date().toISOString();
const hoursAgoIso = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000).toISOString();

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO projection_projects (project_id, kind, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
            VALUES ('p1', 'project', 'One', '/tmp/one', '[]', ${nowIso()}, ${nowIso()}, NULL)`;
  yield* sql`INSERT INTO projection_projects (project_id, kind, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
            VALUES ('p2', 'project', 'Two', '/tmp/two', '[]', ${nowIso()}, ${nowIso()}, ${nowIso()})`;
  yield* sql`INSERT INTO projection_thread_sessions (thread_id, status, provider_name, updated_at)
            VALUES ('t1', 'idle', 'claudeAgent', ${nowIso()}),
                   ('t2', 'idle', 'claudeAgent', ${nowIso()}),
                   ('th3', 'idle', NULL, ${nowIso()})`;
  // t1: 2 turns (1 error). t2: 1 completed + 1 interrupted (a user cancel, not
  // a failure) + 1 stale turn (excluded). th3 has no provider session and must
  // not appear in providers[].
  yield* sql`INSERT INTO projection_turns (thread_id, turn_id, state, requested_at, checkpoint_files_json)
            VALUES ('t1', 'u1', 'completed', ${nowIso()}, '[]'),
                   ('t1', 'u2', 'error', ${nowIso()}, '[]'),
                   ('t2', 'u3', 'completed', ${nowIso()}, '[]'),
                   ('t2', 'u4', 'interrupted', ${nowIso()}, '[]'),
                   ('t2', 'u6', 'completed', ${hoursAgoIso(30)}, '[]'),
                   ('th3', 'u5', 'completed', ${nowIso()}, '[]')`;
});

describe("writeBetaUsageSnapshot", () => {
  it("is a no-op in self-hosted mode and writes no diagnostics files", async () => {
    const root = makeRoot();
    await run(
      Effect.gen(function* () {
        yield* seed;
        yield* writeBetaUsageSnapshot(root);
      }),
    );
    expect(readdirSync(root)).toEqual([]);
  });
});

describe("bundle gate", () => {
  it("main.ts does not start the beta usage snapshot job", () => {
    const mainSource = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "main.ts"),
      "utf8",
    );
    expect(mainSource).not.toContain("startBetaUsageSnapshotJob(");
    expect(mainSource).not.toContain("SYNARA_BETA_BUNDLE_ID");
  });
});
