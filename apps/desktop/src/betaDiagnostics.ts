// FILE: betaDiagnostics.ts
// Purpose: Diagnostics queue for Synara Remote desktop builds. The "Beta" names
//          are historical (the retired Synara Beta app introduced this queue).
// Layer: Desktop telemetry (runs only when the baked build flavor is "remote" and
// follows the user's usage-sharing switch).
//
// Privacy contract (also documented in docs/diagnostics.md):
// - Only the fixed event names and payload fields declared in BetaDiagnosticsEvent
//   are ever written. There is no generic "metadata" bag.
// - Every flavor sends technical categories and numeric frames only. Neither regex
//   redaction nor a flavor label is permission to send work content or raw dumps.
// - The install id is a random UUID generated on first launch of a Remote
//   install; it identifies an install, not a person.
// - Stable/production builds never construct this object, so the stable binary
//   has no live diagnostics code path.

import {
  DESKTOP_RENDERER_ERROR_MESSAGE_MAX_LENGTH,
  DESKTOP_RENDERER_ERROR_STACK_MAX_LENGTH,
  type DesktopUpdateState,
  type DesktopUpdateFailureReason,
  type DesktopDiagnosticReportStatus,
  type ProviderKind,
} from "@synara/contracts";
import {
  diagnosticErrorFingerprint,
  sanitizeDiagnosticCrash,
  sanitizeDesktopUpdateFailureReason,
  sanitizeDiagnosticError,
} from "@synara/shared/diagnosticsRedaction";

export const BETA_DIAGNOSTICS_ENDPOINT = "";
export const BETA_DIAGNOSTICS_ENDPOINT_ENV = "SYNARA_BETA_DIAGNOSTICS_URL";

const USAGE_COUNT_MAX = 100_000;

export const DIAGNOSTICS_MESSAGE_MAX_LENGTH = DESKTOP_RENDERER_ERROR_MESSAGE_MAX_LENGTH;
export const DIAGNOSTICS_STACK_MAX_LENGTH = DESKTOP_RENDERER_ERROR_STACK_MAX_LENGTH;
export const DIAGNOSTICS_LOG_TAIL_MAX_LENGTH = 16 * 1024;
export const DIAGNOSTICS_LOG_TAIL_MAX_LINES = 200;

type DiagnosticMemoryCounters = {
  readonly mainRssMb: number;
  readonly rendererRssMb: number;
  readonly gpuRssMb: number;
  readonly utilityRssMb: number;
};

/**
 * Allowlist of event names. Adding an event means extending this union and the
 * payload type below — there is deliberately no free-form field.
 */
export type BetaDiagnosticsEventName =
  | "app.start"
  | "app.exit"
  | "app.error"
  | "app.renderer-crash"
  | "app.child-process-crash"
  | "update.check"
  | "update.available"
  | "update.downloaded"
  | "update.installed"
  | "update.error"
  | "usage.daily"
  // Historical name: Remote's one-time first-launch event (outcome "fresh").
  | "beta.installed";

/** Finished turns of the last 24h sharing one set of fixed categories. */
/** One provider's anonymous 24h counts inside a usage.daily event. */
export interface BetaUsageProviderEntry {
  readonly provider: ProviderKind;
  readonly threads: number;
  readonly turns: number;
  readonly turnsFailed: number;
}

export type BetaDiagnosticsPayload =
  | {
      readonly kind: "lifecycle";
      readonly durationMs?: number;
      /** Major.minor OS version (e.g. "15.3"); app.start only. */
      readonly osVersion?: string | undefined;
      /** Primary language subtag (e.g. "en"); app.start only. */
      readonly locale?: string | undefined;
    }
  | {
      readonly kind: "crash";
      readonly processType: string;
      readonly reason: string;
      /** Legacy input only; the technical serializer always drops this field. */
      readonly logTail?: string | undefined;
    }
  | {
      readonly kind: "error";
      readonly source: "main" | "renderer";
      readonly message: string;
      readonly stack?: string | undefined;
      readonly fingerprint: string;
    }
  | {
      readonly kind: "update";
      readonly outcome: "ok" | "error";
      readonly durationMs?: number;
      readonly targetVersion?: string;
      readonly errorContext?: "check" | "download" | "install";
      readonly reason?: DesktopUpdateFailureReason;
      /** Legacy local input only; never retained or transmitted. */
      readonly message?: string;
    }
  | {
      readonly kind: "usage";
      /** Accepted only to scrub old callers; never serialized by the diagnostics sender. */
      readonly providers?: readonly BetaUsageProviderEntry[];
      readonly projects: number;
      readonly activeThreads: number;
    }
  | {
      readonly kind: "beta";
      readonly outcome: "fresh";
    };

export type DiagnosticsFlavor = "remote";

export interface BetaDiagnosticsEvent {
  readonly v: 1;
  readonly id: string;
  readonly ts: string;
  readonly installId: string;
  readonly appVersion: string;
  readonly flavor: DiagnosticsFlavor;
  readonly platform: string;
  readonly arch: string;
  readonly event: BetaDiagnosticsEventName;
  readonly payload: BetaDiagnosticsPayload;
}

const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Usage counts are floored, non-negative, and capped — never free text. */
const clampUsageCount = (value: unknown): number => {
  const count = typeof value === "number" ? Math.floor(value) : Number.NaN;
  if (!Number.isFinite(count) || count < 0) return 0;
  return Math.min(count, USAGE_COUNT_MAX);
};

/** Major.minor only: "15.3.1" -> "15.3", "10.0.22621" -> "10.0". */
const sanitizeOsVersion = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const match = /^(\d+)(?:\.(\d+))?/.exec(value);
  return match ? (match[2] ? `${match[1]}.${match[2]}` : match[1]!) : undefined;
};

/** app.getLocale() -> primary language subtag ("en-US" -> "en"). */
const sanitizeLocale = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const primary = value.split("-")[0]?.toLowerCase();
  return primary && /^[a-z]{2,3}$/.test(primary) ? primary : undefined;
};

const BETA_OUTCOMES_BY_EVENT: Partial<Record<BetaDiagnosticsEventName, ReadonlySet<string>>> = {
  "beta.installed": new Set(["fresh"]),
};

/**
 * Reconstruct technical payloads for every flavor. The optional home argument is kept for callers;
 * error descriptions, file/function names and log tails never reach the queue.
 */
export function sanitizeBetaDiagnosticsPayload(
  payload: BetaDiagnosticsPayload,
  _homeDir?: string,
  event?: BetaDiagnosticsEventName,
): BetaDiagnosticsPayload {
  if (payload.kind === "lifecycle") {
    const osVersion = sanitizeOsVersion(payload.osVersion);
    const locale = sanitizeLocale(payload.locale);
    return {
      kind: "lifecycle",
      ...(isFiniteNonNegative(payload.durationMs) ? { durationMs: payload.durationMs } : {}),
      ...(osVersion ? { osVersion } : {}),
      ...(locale ? { locale } : {}),
    };
  }
  if (payload.kind === "crash") return { kind: "crash", ...sanitizeDiagnosticCrash(payload) };
  if (payload.kind === "error") {
    const source = payload.source === "renderer" ? "renderer" : "main";
    const technical = sanitizeDiagnosticError({
      source,
      message: typeof payload.message === "string" ? payload.message : "",
      ...(typeof payload.stack === "string" ? { stack: payload.stack } : {}),
    });
    return {
      kind: "error",
      source,
      ...technical,
      fingerprint: diagnosticErrorFingerprint({ source, ...technical }),
    };
  }
  if (payload.kind === "update") {
    const reason = sanitizeDesktopUpdateFailureReason(payload.reason);
    return {
      kind: "update",
      outcome: payload.outcome === "error" ? "error" : "ok",
      ...(isFiniteNonNegative(payload.durationMs) ? { durationMs: payload.durationMs } : {}),
      ...(typeof payload.targetVersion === "string" &&
      /^[0-9]+\.[0-9]+\.[0-9]+(?:-(?:beta|remote|canary)\.[0-9]+)?$/.test(payload.targetVersion)
        ? { targetVersion: payload.targetVersion }
        : {}),
      ...(payload.errorContext === "check" ||
      payload.errorContext === "download" ||
      payload.errorContext === "install"
        ? { errorContext: payload.errorContext }
        : {}),
      ...(event === "update.error" && payload.outcome === "error" && reason ? { reason } : {}),
    };
  }
  if (payload.kind === "usage") {
    return {
      kind: "usage",
      projects: clampUsageCount(payload.projects),
      activeThreads: clampUsageCount(payload.activeThreads),
    };
  }
  // kind === "beta" (the install event); queued records with a retired outcome lose it and drop.
  const allowedOutcomes = event === undefined ? undefined : BETA_OUTCOMES_BY_EVENT[event];
  return {
    kind: "beta",
    ...(allowedOutcomes?.has(payload.outcome) ? { outcome: payload.outcome } : {}),
  };
}

export function resolveBetaDiagnosticsEndpoint(_env: NodeJS.ProcessEnv): string {
  return "";
}

// Telemetry disabled in self-hosted mode.
export class BetaDiagnostics {
  readonly installId = "00000000-0000-0000-0000-000000000000";

  constructor(_input: {
    readonly homeDir: string;
    readonly appVersion: string;
    readonly platform: string;
    readonly arch: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly now?: () => Date;
    readonly sampleMemory?: () => DiagnosticMemoryCounters;
    readonly flavor?: DiagnosticsFlavor;
    readonly isEnabled?: () => boolean;
  }) {
    void _input;
  }

  hasInstallPending(): boolean {
    return false;
  }

  clearInstallPending(): void {}

  start(): void {}

  track(_event: BetaDiagnosticsEventName, _input: BetaDiagnosticsPayload): string | undefined {
    return undefined;
  }

  trackIssue(_source: "main" | "renderer", _input: unknown): string | null {
    return null;
  }

  getReportStatus(_id: unknown): DesktopDiagnosticReportStatus {
    return "unavailable";
  }

  recordActivity(_input: unknown): void {}

  trackUpdateStateChange(_previous: DesktopUpdateState, _next: DesktopUpdateState): void {}

  trackError(_source: "main" | "renderer", _error: unknown): void {}

  maybeTrackDailyUsage(): void {}

  async flush(_timeoutMs = 15_000): Promise<void> {}

  resumeSharing(): void {}

  isCollecting(): boolean {
    return false;
  }

  discardQueue(): void {}

  async dispose(_timeoutMs = 3_000): Promise<void> {}
}
