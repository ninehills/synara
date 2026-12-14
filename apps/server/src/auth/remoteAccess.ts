import { Deferred, Effect } from "effect";

import type { RemoteSessionRegistry } from "../remoteSessions/sessionRegistry";
import type { ServerConfigShape } from "../config";
import { isLoopbackHost } from "../startupAccess";
import { AuthError, type AuthenticatedSession } from "./Services/ServerAuth";

/** The current private startup secret is positive local proof; a missing token is not. */
export function isTrustedLocalServerToken(
  config: Pick<ServerConfigShape, "authToken" | "host" | "publicUrl"> & {
    readonly mode?: ServerConfigShape["mode"];
  },
  token: string | null | undefined,
): boolean {
  return (
    Boolean(config.authToken?.trim()) &&
    token === config.authToken &&
    (config.mode === "desktop" || (isLoopbackHost(config.host) && config.publicUrl === undefined))
  );
}

export function decideWithBillingPolicy<A extends boolean | string>(
  _registry: RemoteSessionRegistry,
  decide: (remoteBillingEnforced: boolean) => A,
): Effect.Effect<A> {
  return Effect.sync(() => decide(false));
}

export function requireRemoteSessionAdmission<A extends Pick<AuthenticatedSession, "accessOrigin">>(
  _registry: RemoteSessionRegistry,
  session: A,
): Effect.Effect<A, AuthError> {
  return Effect.succeed(session);
}

export function runWithRemoteAdmission<A, E, R>(
  _registry: RemoteSessionRegistry,
  _session: Pick<AuthenticatedSession, "accessOrigin">,
  connection: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | AuthError, R> {
  return connection;
}
