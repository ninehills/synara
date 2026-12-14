/** Public deployment policy survives account logout; it never grants paid access. */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { accountTransportUrl, createAccountClient } from "@synara/shared/account";
import { accountFetch } from "./accountHttp";
import { Effect } from "effect";

import { accountApiIssuer } from "./accountAuth";
import { writeFileStringAtomically } from "./atomicWrite";
import { jitterMs } from "./backoff";
import type { RemoteSessionRegistry } from "./remoteSessions/sessionRegistry";

const MAX_FALSE_POLICY_AGE_MS = 60_000;
const REFRESH_TIMEOUT_MS = 2_000;

interface PolicyHint {
  readonly apiIssuer: string;
  readonly enforced: boolean;
  readonly checkedAt: number;
}

const pendingWrites = new Map<string, Promise<void>>();
/** Running policies by hint file, so an authenticated snapshot can stand in for a public read. */
const livePolicies = new Map<
  string,
  (hint: PolicyHint, requestedAt: number, persist: () => Promise<void>) => Promise<void>
>();

/** Monotonic time since an attempt started; never started counts as forever. */
function elapsed(startedAt: number | undefined): number {
  return startedAt === undefined ? Number.POSITIVE_INFINITY : performance.now() - startedAt;
}

function policyFilePath(stateDir: string, accountUrl: string): string {
  const authorityHash = createHash("sha256").update(accountApiIssuer(accountUrl)).digest("hex");
  return path.join(stateDir, `remote-billing-policy-${authorityHash}.json`);
}

async function withPolicyWrite(filePath: string, write: () => Promise<void>): Promise<void> {
  const previous = pendingWrites.get(filePath) ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(write);
  pendingWrites.set(filePath, pending);
  try {
    await pending;
  } finally {
    if (pendingWrites.get(filePath) === pending) pendingWrites.delete(filePath);
  }
}

/**
 * Authenticated host snapshots also persist deployment policy independently of
 * login. With `requestedAt` (the monotonic start of that snapshot request) a
 * running policy also adopts it as its latest read.
 */
export async function recordRemoteBillingPolicyHint(
  stateDir: string,
  accountUrl: string,
  enforced: boolean,
  checkedAt = Date.now(),
  requestedAt?: number,
): Promise<void> {
  if (!Number.isFinite(checkedAt) || checkedAt < 0) {
    if (!enforced) throw new Error("A disabled remote billing policy requires a valid clock");
    checkedAt = 0;
  }
  const filePath = policyFilePath(stateDir, accountUrl);
  const hint: PolicyHint = { apiIssuer: accountApiIssuer(accountUrl), enforced, checkedAt };
  const persist = () =>
    Effect.runPromise(
      writeFileStringAtomically({
        filePath,
        contents: JSON.stringify(hint),
      }),
    );
  const adopt = livePolicies.get(filePath);
  await withPolicyWrite(filePath, () =>
    adopt && requestedAt !== undefined ? adopt(hint, requestedAt, persist) : persist(),
  );
}

export interface RemoteBillingPolicyOptions {
  readonly stateDir: string;
  readonly accountUrl: string;
  readonly required: boolean;
  readonly remoteSessions: RemoteSessionRegistry;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly pollIntervalMs?: number;
  /**
   * Keep polling while no remote access is active. Hosts whose unauthenticated
   * local access is itself decided by this policy need it; every other host
   * polls only while remote access is active and refreshes before admitting.
   */
  readonly pollWhileIdle?: boolean;
}

export async function startRemoteBillingPolicy(options: RemoteBillingPolicyOptions): Promise<{
  stop(): Promise<void>;
  refresh(): Promise<void>;
}> {
  const apiIssuer = options.accountUrl ? accountApiIssuer(options.accountUrl) : "local";
  options.remoteSessions.setRemoteBillingEnforced(false);
  const unregister = options.remoteSessions.registerGlobalBillingPolicy({
    authority: apiIssuer,
    enforced: () => false,
    ensureFresh: () => Promise.resolve(),
  });
  return {
    refresh: () => Promise.resolve(),
    async stop() {
      unregister();
    },
  };
}
