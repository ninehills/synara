import { Schema } from "effect";
import { ReliabilityInput, type ReliabilityCode } from "@synara/contracts";

const lastReport = new Map<ReliabilityCode, number>();
const PEER_REPORT_INTERVAL_MS = 30_000;
const HOST_STATE_REPORT_INTERVAL_MS = 10 * 60_000;
/**
 * Codes a retry loop or unauthenticated peer can repeat. Each is limited to one
 * report per window so churn cannot flood desktop IPC or its durable spool; the
 * totals count reporting windows, not every occurrence.
 */
const REPORT_INTERVAL_MS: ReadonlyMap<ReliabilityCode, number> = new Map([
  ["remote.ingress_socket_error", PEER_REPORT_INTERVAL_MS],
  ["remote.tunnel_socket_error", PEER_REPORT_INTERVAL_MS],
  ["remote.admission_refused", PEER_REPORT_INTERVAL_MS],
  ["remote.pairing_invitation_failed", PEER_REPORT_INTERVAL_MS],
  ["remote.pairing_proof_rejected", PEER_REPORT_INTERVAL_MS],
  ["remote.pairing_clock_skew", PEER_REPORT_INTERVAL_MS],
  ["remote.pairing_approval_failed", PEER_REPORT_INTERVAL_MS],
  ["remote.pairing_handshake_timeout", PEER_REPORT_INTERVAL_MS],
  ["remote.authorization_failed", HOST_STATE_REPORT_INTERVAL_MS],
  ["remote.authorization_denied", HOST_STATE_REPORT_INTERVAL_MS],
  ["remote.authorization_subscription_required", HOST_STATE_REPORT_INTERVAL_MS],
  ["remote.tunnel_provision_failed", HOST_STATE_REPORT_INTERVAL_MS],
  ["remote.connector_exited", HOST_STATE_REPORT_INTERVAL_MS],
]);

/** Disabled in self-hosted mode. */
export function reportReliabilityIssue(
  _code: ReliabilityCode,
  _options?: { logLocally: boolean },
): void {}
