import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { ThreadId } from "@synara/contracts";
import { DEFAULT_ACCOUNT_URL } from "@synara/shared/account";
import { PROVIDER_DESCRIPTORS } from "@synara/shared/providerMetadata";
import { RELEASE_DOWNLOADS_MIRROR_BASE_URL } from "@synara/shared/releaseDownloads";
import { sshRuntimeReleaseUrl } from "@synara/shared/sshRuntime";
import { Effect, Exit, Layer, Scope } from "effect";
import { HttpRouter } from "effect/unstable/http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAccountSession } from "./accountSession";
import {
  artifactAccess,
  artifactOwner,
  handleArtifactRequest,
  LOCAL_ARTIFACT_OWNER,
} from "./artifacts";
import { isTrustedLocalServerToken } from "./auth/remoteAccess";
import { ServerAuth, type ServerAuthShape } from "./auth/Services/ServerAuth";
import { SessionCredentialService } from "./auth/Services/SessionCredentialService";
import { remoteAccessPolicyError, ServerConfig, type ServerConfigShape } from "./config";
import { designCanvasAccess, isDesignCanvasEnabled } from "./designCanvasAccess";
import {
  appendPullRequestAttribution,
  PULL_REQUEST_ATTRIBUTION_FOOTER,
} from "./git/gitAttribution";
import { makeSshHostRuntime } from "./hostConnections/sshHostRuntime";
import { localSshAccountBinding } from "./hostConnections/sshTransport";
import { authEffectRouteLayer, isLegacyTokenAuthorized } from "./http";
import { discoverLanEndpoints } from "./lanEndpoints";
import { requiresServerAlto } from "./mates/matesGate";
import { SYNARA_OAUTH_CLIENT_URI } from "./mcpConnectors/oauth";
import { makeBoundedNodeHttpServer } from "./nodeHttpServer";
import { createProEntitlementMonitor } from "./proEntitlement";
import { currentProEntitlement } from "./proEntitlementRegistry";
import { startRemoteBillingPolicy } from "./remoteBillingPolicy";
import { remoteConnectionsUnavailableReason } from "./remoteFeaturePolicy";
import { RemoteSessionRegistry } from "./remoteSessions/sessionRegistry";
import { isTrustedAppOrigin } from "./trustedOrigins";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("self-hosted integration", () => {
  it("unlocks local Pro, Canvas, Mates, and Artifacts with zero cloud calls", async () => {
    expect(currentProEntitlement()).toEqual({ pro: true, reason: "pro", validUntil: null });
    expect(isDesignCanvasEnabled()).toBe(true);
    expect(designCanvasAccess()).toEqual({ access: "granted" });
    expect(requiresServerAlto()).toBe(false);

    const expectedOwner = createHash("sha256").update("synara-local-artifact-owner").digest("hex");
    expect(LOCAL_ARTIFACT_OWNER).toBe(expectedOwner);
    expect(artifactOwner()).toBe(expectedOwner);
    expect(artifactAccess().access).toBe("granted");

    const artifactShare = vi.fn();
    const threadId = ThreadId.makeUnsafe("thread-self-hosted-test");
    await expect(
      handleArtifactRequest(
        { action: "status", artifactId: "art-1", revision: "rev-1", threadId },
        makeTempDir("synara-art-"),
        { artifactShare },
        async () => [],
      ),
    ).resolves.toEqual({ publication: null });
    await expect(
      handleArtifactRequest(
        { action: "revoke", artifactId: "art-1", revision: "rev-1", threadId },
        makeTempDir("synara-art-"),
        { artifactShare },
        async () => [],
      ),
    ).rejects.toThrow("Cloud artifact publishing is disabled in self-hosted mode.");
    expect(artifactShare).not.toHaveBeenCalled();

    const readBillingStatus = vi.fn();
    const monitor = createProEntitlementMonitor({
      stateDir: makeTempDir("synara-pro-"),
      readIdentity: async () => null,
      readBillingStatus,
    });
    await monitor.start();
    await monitor.refresh();
    expect(monitor.current()).toEqual({ pro: true, reason: "pro", validUntil: null });
    expect(readBillingStatus).not.toHaveBeenCalled();
    await monitor.stop();

    const fetchSpy = vi.fn();
    const remoteSessions = new RemoteSessionRegistry();
    const policy = await startRemoteBillingPolicy({
      stateDir: makeTempDir("synara-billing-"),
      accountUrl: "",
      required: true,
      remoteSessions,
      fetch: fetchSpy as unknown as typeof fetch,
    });
    expect(remoteSessions.remoteBillingEnforced).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    await policy.stop();
  });

  it("clears official domains and short-circuits cloud account session calls", async () => {
    expect(DEFAULT_ACCOUNT_URL).toBe("");
    expect(RELEASE_DOWNLOADS_MIRROR_BASE_URL).toBe("");
    expect(PROVIDER_DESCRIPTORS.every((descriptor) => descriptor.setupDocsHref === "")).toBe(true);
    expect(PULL_REQUEST_ATTRIBUTION_FOOTER).toBe("");
    expect(appendPullRequestAttribution("PR body")).toBe("PR body");
    expect(SYNARA_OAUTH_CLIENT_URI).toBe("http://127.0.0.1");

    const fakeClient = {
      me: vi.fn(),
      listHosts: vi.fn(),
      listDevices: vi.fn(),
      recordOpening: vi.fn(),
    };
    const session = createAccountSession({
      baseDir: makeTempDir("synara-account-"),
      client: fakeClient as never,
    });
    await expect(session.status()).resolves.toEqual({ state: "signed-out" });
    await expect(session.listHosts()).resolves.toEqual({ hosts: [] });
    await expect(session.listDevices()).resolves.toEqual({ devices: [] });
    await expect(session.recordOpening()).resolves.toBeUndefined();
    expect(fakeClient.me).not.toHaveBeenCalled();
    expect(fakeClient.listHosts).not.toHaveBeenCalled();
    expect(fakeClient.listDevices).not.toHaveBeenCalled();
    expect(fakeClient.recordOpening).not.toHaveBeenCalled();
  });

  it("supports LAN endpoint discovery, TLS policy, desktop LAN token, and 0.0.0.0 + publicUrl origin", async () => {
    const discovered = await discoverLanEndpoints({
      config: {
        host: "0.0.0.0",
        port: 3773,
        publicUrl: new URL("https://synara.example.net"),
        tls: undefined,
      },
      hostname: "devbox",
      interfaces: {
        en0: [
          {
            address: "192.168.1.42",
            netmask: "255.255.255.0",
            family: "IPv4",
            mac: "00:00:00:00:00:00",
            internal: false,
            cidr: "192.168.1.42/24",
          },
        ],
      },
      resolveTailscale: async (port, secure) => ({
        label: "Tailscale (devbox.tailnet.ts.net)",
        url: `http://devbox.tailnet.ts.net:${port}`,
        host: "devbox.tailnet.ts.net",
        port,
        transport: "tailscale",
        secure,
        recommended: false,
      }),
    });
    expect(discovered.remoteReachable).toBe(true);
    expect(discovered.endpoints.map((e) => e.transport)).toEqual([
      "public",
      "tailscale",
      "lan",
      "mdns",
    ]);
    expect(discovered.endpoints.find((e) => e.recommended)?.transport).toBe("public");

    const tlsPolicyError = remoteAccessPolicyError({
      host: "0.0.0.0",
      authToken: "secret-token",
      devUrl: undefined,
      publicUrl: undefined,
      tls: { certPath: "/tmp/cert.pem", keyPath: "/tmp/key.pem" },
      allowInsecureRemote: false,
    });
    expect(tlsPolicyError).toBeNull();

    const desktopLanConfig = {
      mode: "desktop",
      host: "0.0.0.0",
      publicUrl: new URL("https://synara.example.net"),
      authToken: "desktop-secret",
    } as ServerConfigShape;
    expect(isTrustedLocalServerToken(desktopLanConfig, "desktop-secret")).toBe(true);
    expect(
      isLegacyTokenAuthorized({
        config: desktopLanConfig,
        url: new URL("http://127.0.0.1:3773/api/project-favicon?token=desktop-secret"),
      }),
    ).toBe(true);
    expect(
      isTrustedAppOrigin({
        origin: "http://192.168.1.42:3773",
        requestOrigin: "http://192.168.1.42:3773",
        config: desktopLanConfig,
      }),
    ).toBe(true);
    expect(
      isTrustedAppOrigin({
        origin: "https://evil.example",
        requestOrigin: "http://192.168.1.42:3773",
        config: desktopLanConfig,
      }),
    ).toBe(false);
  });

  it("de-clouds SSH host policy, runtime URL resolution, and local entitlement", async () => {
    expect(remoteConnectionsUnavailableReason(makeTempDir("synara-ssh-state-"))).toBeUndefined();
    expect(
      sshRuntimeReleaseUrl("2.2.0-s", "synara-ssh-runtime-2.2.0-s-linux-x64.tar.gz", undefined),
    ).toBe(
      "https://github.com/ninehills/synara/releases/download/v2.2.0-s/synara-ssh-runtime-2.2.0-s-linux-x64.tar.gz",
    );
    expect(
      sshRuntimeReleaseUrl("1.2.3", "synara-ssh-runtime-1.2.3-linux-x64.tar.gz", ""),
    ).toBeUndefined();
    expect(
      sshRuntimeReleaseUrl(
        "1.2.3",
        "synara-ssh-runtime-1.2.3-linux-x64.tar.gz",
        "https://artifacts.internal/synara/",
      ),
    ).toBe("https://artifacts.internal/synara/v1.2.3/synara-ssh-runtime-1.2.3-linux-x64.tar.gz");

    const binding = localSshAccountBinding("env-local-test");
    expect(binding).toEqual({
      controllerEnvironmentId: "env-local-test",
      accountAuthority: "local",
      userId: "local",
      organizationId: "local",
    });

    const remoteEntitlement = vi.fn();
    const stateDir = makeTempDir("synara-ssh-rt-");
    const sshRuntime = makeSshHostRuntime({
      config: {
        mode: "desktop",
        host: "0.0.0.0",
        publicUrl: undefined,
        secretsDir: stateDir,
        stateDir,
      },
      desktopVersion: "1.0.0",
      readBinding: async () => binding,
      remoteEntitlement,
    });
    // In test environments where SERVER_DESKTOP_FLAVOR === "unknown", sshControllerEnabled is false;
    // verify requireEntitlement never touches remoteEntitlement regardless.
    await sshRuntime.requireEntitlement(binding).catch(() => undefined);
    expect(remoteEntitlement).not.toHaveBeenCalled();
  });

  it("rejects untrusted cross-origin POST /api/auth/bootstrap with 403 and serves trusted desktop CORS", async () => {
    const exchangeBootstrapCredential = vi.fn();
    const exchangeBootstrapCredentialForBearerSession = vi.fn();
    const config = {
      mode: "web",
      host: "0.0.0.0",
      port: 3773,
      authToken: "secret-token",
      publicUrl: undefined,
      tls: undefined,
      allowInsecureRemote: true,
    } as ServerConfigShape;
    const serverAuth = {
      getSessionState: () =>
        Effect.succeed({
          authenticated: false,
          auth: {
            policy: "remote-reachable",
            bootstrapMethods: ["one-time-token"],
            sessionMethods: ["browser-session-cookie", "bearer-session-token"],
            sessionCookieName: "synara_session",
          },
        }),
      exchangeBootstrapCredential,
      exchangeBootstrapCredentialForBearerSession,
    } as unknown as ServerAuthShape;
    const scope = Effect.runSync(Scope.make());
    let nodeServer: http.Server | null = null;
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const httpServer = yield* makeBoundedNodeHttpServer(
            () => {
              nodeServer = http.createServer();
              return nodeServer;
            },
            { port: 0, host: "127.0.0.1" },
          );
          yield* httpServer.serve(yield* HttpRouter.toHttpEffect(authEffectRouteLayer));
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(ServerConfig, config),
              Layer.succeed(ServerAuth, serverAuth),
              Layer.succeed(SessionCredentialService, {
                cookieName: "synara_session",
              } as never),
            ),
          ),
          Scope.provide(scope),
        ),
      );
      const address = (nodeServer as http.Server | null)?.address();
      if (!address || typeof address === "string") throw new Error("Failed to bind test server");
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const evilBootstrap = await fetch(`${baseUrl}/api/auth/bootstrap`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
        },
        body: JSON.stringify({ credential: "secret-token" }),
      });
      expect(evilBootstrap.status).toBe(403);

      const evilBearer = await fetch(`${baseUrl}/api/auth/bootstrap/bearer`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
        },
        body: JSON.stringify({ credential: "secret-token" }),
      });
      expect(evilBearer.status).toBe(403);

      const nullOriginBootstrap = await fetch(`${baseUrl}/api/auth/bootstrap`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "null",
        },
        body: JSON.stringify({ credential: "secret-token" }),
      });
      expect(nullOriginBootstrap.status).toBe(403);

      expect(exchangeBootstrapCredential).not.toHaveBeenCalled();
      expect(exchangeBootstrapCredentialForBearerSession).not.toHaveBeenCalled();

      const evilPreflight = await fetch(`${baseUrl}/api/auth/session`, {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      });
      expect(evilPreflight.status).toBe(403);

      const desktopPreflight = await fetch(`${baseUrl}/api/auth/session`, {
        method: "OPTIONS",
        headers: { origin: "synara://app" },
      });
      expect(desktopPreflight.status).toBe(204);
      expect(desktopPreflight.headers.get("access-control-allow-origin")).toBe("synara://app");
      expect(desktopPreflight.headers.get("access-control-allow-headers")).toContain(
        "Authorization",
      );

      const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
        method: "GET",
        headers: { origin: "synara://app" },
      });
      expect(sessionRes.status).toBe(200);
      expect(sessionRes.headers.get("access-control-allow-origin")).toBe("synara://app");
      await expect(sessionRes.json()).resolves.toMatchObject({
        authenticated: false,
        authRequired: true,
      });
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }
  });
});
