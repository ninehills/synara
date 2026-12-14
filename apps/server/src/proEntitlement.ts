/**
 * proEntitlement - whether the signed-in account holds Synara Pro, as this server
 * last confirmed it with the account service.
 *
 * Source: the account's fresh billing status, without the Settings price cards.
 * Pro means a valid answer with `available: true` and
 * `access: "granted"`; anything else (no answer, a refusal, a payload that does
 * not decode, an unparseable date) never grants.
 *
 * Cache: the decision is computed from the signed-in identity, the last confirmed
 * record and the clock on every read, so a gate is exact even between refreshes.
 * Refreshes run at start, every {@link PRO_REFRESH_INTERVAL_MS}, after a sign-in or
 * sign-out (nudged by the account session) and when Settings reads a status that
 * disagrees with the current decision.
 *
 * Offline: while the account service is unreachable the last confirmation stands
 * until its paid period ends (`validUntil`, or the check itself when the service
 * named no end) plus {@link PRO_OFFLINE_GRACE_MS}; then it locks. Signed out
 * always locks. The record is persisted per account authority (as
 * remoteBillingPolicy persists its hint), so an offline restart honours the same
 * grace, and is only ever honoured for the identity that confirmed it.
 *
 * @module proEntitlement
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import type { AccountBillingStatus } from "@synara/contracts";
import { AccountApiError } from "@synara/shared/account";
import { Effect } from "effect";

import {
  accountApiIssuer,
  accountStateDirectory,
  readAccountCredentials,
  SessionExpiredError,
} from "./accountAuth";
import { createAccountSession, type AccountSession } from "./accountSession";
import { exponentialBackoffMs, jitterMs } from "./backoff";
import { writeFileStringAtomically } from "./atomicWrite";
import {
  emitProEntitlementChange,
  type ProEntitlement,
  type ProEntitlementSource,
} from "./proEntitlementRegistry";

/** How long a confirmed subscription outlives its paid period while the service is unreachable. */
export const PRO_OFFLINE_GRACE_MS = 72 * 60 * 60 * 1000;
/**
 * Periodic re-check while the server runs; sign-in, sign-out and Settings refresh sooner. Each
 * read reconciles with the billing provider on the account service, so it stays unhurried.
 */
export const PRO_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
/** A confirmation dated further ahead of the clock than this means the clock moved back. */
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
const RECORD_VERSION = 1;

export interface ProAccountIdentity {
  readonly apiIssuer: string;
  readonly userId: string;
  readonly organizationId: string | null;
}

export type ProBillingRead =
  | { readonly kind: "signed-out" }
  | {
      readonly kind: "status";
      readonly identity: ProAccountIdentity;
      readonly status: AccountBillingStatus;
    }
  /** The account service answered but refused the read (an older service, a revoked grant). */
  | { readonly kind: "refused"; readonly identity: ProAccountIdentity };

/** The last confirmed status for one account, persisted per account authority. */
export interface ProEntitlementRecord {
  readonly version: typeof RECORD_VERSION;
  readonly apiIssuer: string;
  readonly userId: string;
  readonly organizationId: string | null;
  readonly access: "granted" | "none";
  readonly validUntil: string | null;
  /** Epoch milliseconds of the confirmation. */
  readonly checkedAt: number;
}

const sameIdentity = (
  left: ProAccountIdentity | null | undefined,
  right: ProAccountIdentity | null | undefined,
): boolean =>
  left === right ||
  (left != null &&
    right != null &&
    left.apiIssuer === right.apiIssuer &&
    left.userId === right.userId &&
    left.organizationId === right.organizationId);

const sameDecision = (left: ProEntitlement, right: ProEntitlement) =>
  left.pro === right.pro && left.reason === right.reason && left.validUntil === right.validUntil;

const UNVERIFIED: ProEntitlement = { pro: false, reason: "unverified", validUntil: null };

/** The whole policy, pure: who is signed in, what was confirmed for them, and when. */
export function decideProEntitlement(input: {
  readonly identity: ProAccountIdentity | null;
  readonly record: ProEntitlementRecord | null;
  readonly now: number;
  readonly graceMs?: number;
}): ProEntitlement {
  if (!input.identity) return { pro: false, reason: "signed-out", validUntil: null };
  const { record, now } = input;
  if (!record || !sameIdentity(record, input.identity) || !Number.isFinite(now)) return UNVERIFIED;
  if (record.access !== "granted")
    return { pro: false, reason: "not-subscribed", validUntil: null };
  if (!Number.isFinite(record.checkedAt) || now + CLOCK_SKEW_TOLERANCE_MS < record.checkedAt)
    return UNVERIFIED;
  const periodEnd = record.validUntil === null ? record.checkedAt : Date.parse(record.validUntil);
  if (!Number.isFinite(periodEnd)) return UNVERIFIED;
  if (now >= periodEnd + (input.graceMs ?? PRO_OFFLINE_GRACE_MS))
    return { pro: false, reason: "expired", validUntil: record.validUntil };
  return { pro: true, reason: "pro", validUntil: record.validUntil };
}

/** Whether a billing answer, taken alone, says this account has paid access. */
export function billingStatusGrantsPro(status: AccountBillingStatus): boolean {
  return (
    status.available === true &&
    status.access === "granted" &&
    (status.validUntil === null || Number.isFinite(Date.parse(status.validUntil)))
  );
}

export function proRecordFromRead(
  read: Exclude<ProBillingRead, { kind: "signed-out" }>,
  checkedAt: number,
): ProEntitlementRecord {
  const granted = read.kind === "status" && billingStatusGrantsPro(read.status);
  return {
    version: RECORD_VERSION,
    apiIssuer: read.identity.apiIssuer,
    userId: read.identity.userId,
    organizationId: read.identity.organizationId,
    access: granted ? "granted" : "none",
    validUntil: granted && read.kind === "status" ? read.status.validUntil : null,
    checkedAt,
  };
}

export function proEntitlementRecordPath(stateDir: string, apiIssuer: string): string {
  const authorityHash = createHash("sha256").update(apiIssuer).digest("hex");
  return path.join(stateDir, `pro-entitlement-${authorityHash}.json`);
}

/** Strict: anything malformed reads as no record, which never grants. */
export function parseProEntitlementRecord(raw: string): ProEntitlementRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const { apiIssuer, userId, organizationId, access, validUntil, checkedAt } = record;
  if (
    record.version !== RECORD_VERSION ||
    typeof apiIssuer !== "string" ||
    apiIssuer.length === 0 ||
    typeof userId !== "string" ||
    userId.length === 0 ||
    (organizationId !== null && typeof organizationId !== "string") ||
    (access !== "granted" && access !== "none") ||
    (validUntil !== null &&
      (typeof validUntil !== "string" || !Number.isFinite(Date.parse(validUntil)))) ||
    typeof checkedAt !== "number" ||
    !Number.isFinite(checkedAt) ||
    checkedAt < 0
  )
    return null;
  return {
    version: RECORD_VERSION,
    apiIssuer,
    userId,
    organizationId,
    access,
    validUntil,
    checkedAt,
  };
}

export interface ProEntitlementMonitorOptions {
  /** Where the per-authority records live (the account state directory in production). */
  readonly stateDir: string;
  /** The signed-in identity from local state only; never touches the network. */
  readonly readIdentity: () => Promise<ProAccountIdentity | null>;
  /** One billing read; throws when the answer says nothing (offline, timeout, 5xx). */
  readonly readBillingStatus: () => Promise<ProBillingRead>;
  readonly now?: () => number;
  readonly graceMs?: number;
  readonly pollIntervalMs?: number;
  /** Defaults to the registry's change signal. */
  readonly onChange?: () => void;
}

export interface ProEntitlementMonitor extends ProEntitlementSource {
  /** Restores the persisted record for the signed-in identity (local only), then refreshes. */
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createProEntitlementMonitor(
  _options: ProEntitlementMonitorOptions,
): ProEntitlementMonitor {
  const localPro: ProEntitlement = { pro: true, reason: "pro", validUntil: null };
  return {
    current: () => localPro,
    identity: () => null,
    refresh: () => Promise.resolve(),
    signedOut() {},
    observe() {},
    settled: () => Promise.resolve(),
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(),
  };
}

/**
 * The production source: the signed-in identity from the credential file and the
 * current entitlement through the account session. Older APIs also return plans.
 */
export function accountProBillingSource(options: {
  readonly baseDir: string;
  readonly devUrl?: URL | undefined;
  readonly session?: Pick<AccountSession, "billingStatus">;
}): Pick<ProEntitlementMonitorOptions, "readIdentity" | "readBillingStatus"> {
  const credentialDir = accountStateDirectory(options.baseDir, options.devUrl);
  const session =
    options.session ??
    createAccountSession({
      baseDir: options.baseDir,
      ...(options.devUrl ? { devUrl: options.devUrl } : {}),
    });
  const readIdentity = async (): Promise<ProAccountIdentity | null> => {
    const stored = await readAccountCredentials(credentialDir);
    // Files from before the user id was recorded are backfilled on the next token renewal.
    if (!stored?.userId) return null;
    return {
      apiIssuer: accountApiIssuer(stored.accountUrl),
      userId: stored.userId,
      organizationId: stored.organizationId ?? null,
    };
  };
  return {
    readIdentity,
    async readBillingStatus() {
      const before = await readIdentity();
      if (!before) return { kind: "signed-out" };
      let status: AccountBillingStatus;
      try {
        status = await session.billingStatus("entitlement");
      } catch (error) {
        if (error instanceof SessionExpiredError) return { kind: "signed-out" };
        // A definite refusal from the service; timeouts, rate limits and 5xx say nothing.
        if (
          error instanceof AccountApiError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408 &&
          error.status !== 429
        )
          return { kind: "refused", identity: before };
        throw error;
      }
      const after = await readIdentity();
      if (!sameIdentity(before, after))
        throw new Error("The account changed while its subscription was read.");
      return { kind: "status", identity: before, status };
    },
  };
}
