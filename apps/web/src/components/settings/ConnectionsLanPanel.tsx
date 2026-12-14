// FILE: ConnectionsLanPanel.tsx
// Purpose: Self-hosted Local Network / PWA pairing panel inside Settings → Connections.
//          Desktop owners can toggle LAN access, pick an address, generate 5-minute QR
//          codes and 12-character pairing codes, and revoke pairing links or paired
//          browser sessions. Paired mobile clients see their connection status and Sign out.
// Layer: Settings UI components
// Exports: ConnectionsLanPanel

import type {
  AuthClientSession,
  AuthNetworkEndpoint,
  AuthPairingCredentialResult,
  AuthPairingLink,
  DesktopLanAccessState,
} from "@synara/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { AUTH_SIGNED_OUT_PATH } from "~/authSignedOut";
import { ensureNativeApi } from "~/nativeApi";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { PairingQrCode } from "./PairingQrCode";
import { SettingsEmptyState, SettingsListRow, SettingsSection } from "./SettingsPanelPrimitives";

import { DateTime } from "effect";

const LAN_QUERY_KEYS = {
  session: ["lan-auth", "session"] as const,
  desktopLan: ["lan-auth", "desktop-lan"] as const,
  endpoints: ["lan-auth", "endpoints"] as const,
  pairingLinks: ["lan-auth", "pairing-links"] as const,
  clients: ["lan-auth", "clients"] as const,
};

function formatTimestamp(value: string | DateTime.Utc | null | undefined): string {
  if (!value) return "Unknown";
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toLocaleString() : value;
  }
  return new Date(DateTime.toEpochMillis(value)).toLocaleString();
}

function formatClientTitle(client: AuthClientSession): string {
  if (client.client.label) return client.client.label;
  const parts = [client.client.browser, client.client.os].filter(Boolean);
  if (parts.length > 0) return parts.join(" on ");
  return client.client.deviceType === "mobile"
    ? "Mobile browser"
    : client.client.deviceType === "tablet"
      ? "Tablet browser"
      : "Browser session";
}

function formatClientDescription(client: AuthClientSession): string {
  const pieces: string[] = [];
  if (client.current) pieces.push("This device");
  pieces.push(client.connected ? "Connected" : "Idle");
  if (client.client.ipAddress) pieces.push(client.client.ipAddress);
  pieces.push(`Expires ${formatTimestamp(client.expiresAt)}`);
  return pieces.join(" · ");
}

function copyText(value: string, label: string): void {
  if (!navigator.clipboard?.writeText) {
    toastManager.add({ type: "error", title: `Could not copy ${label}` });
    return;
  }
  void navigator.clipboard
    .writeText(value)
    .then(() => {
      toastManager.add({ type: "success", title: `Copied ${label}` });
    })
    .catch(() => {
      toastManager.add({ type: "error", title: `Could not copy ${label}` });
    });
}

function buildPairingUrl(endpointUrl: string, credential: string): string {
  const normalized = endpointUrl.replace(/\/+$/, "");
  return `${normalized}/pair#token=${encodeURIComponent(credential)}`;
}

function selectDefaultEndpoint(
  endpoints: ReadonlyArray<AuthNetworkEndpoint>,
): AuthNetworkEndpoint | null {
  return endpoints.find((entry) => entry.recommended) ?? endpoints[0] ?? null;
}

export function ConnectionsLanPanel() {
  const api = ensureNativeApi();
  const queryClient = useQueryClient();
  const lanBridge = window.desktopBridge?.lanAccess;

  const sessionQuery = useQuery({
    queryKey: LAN_QUERY_KEYS.session,
    queryFn: () => api.server.getAuthSession(),
    staleTime: 10_000,
  });

  const isClientRole = sessionQuery.data?.role === "client";
  const isOwner = sessionQuery.isSuccess && !isClientRole;

  const logoutMutation = useMutation({
    mutationFn: () => api.server.logoutAuthSession(),
    onSuccess: () => {
      window.location.replace(AUTH_SIGNED_OUT_PATH);
    },
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: "Could not sign out",
        description: error instanceof Error ? error.message : "Unknown error",
      });
    },
  });

  if (sessionQuery.isPending) {
    return (
      <SettingsSection title="Local Network" translateTitle={false}>
        <SettingsListRow
          title="Checking session…"
          description="Loading local network access status."
        />
      </SettingsSection>
    );
  }

  if (isClientRole) {
    return (
      <SettingsSection title="Paired device" translateTitle={false}>
        <SettingsListRow
          title="Connected to Synara"
          description={
            sessionQuery.data?.expiresAt
              ? `Signed in as a paired client. Session expires ${formatTimestamp(sessionQuery.data.expiresAt)}.`
              : "Signed in as a paired client."
          }
          actions={
            <Button
              size="xs"
              shape="capsule"
              variant="destructive-outline"
              disabled={logoutMutation.isPending}
              onClick={() => logoutMutation.mutate()}
            >
              {logoutMutation.isPending ? "Signing out…" : "Sign out"}
            </Button>
          }
        />
      </SettingsSection>
    );
  }

  return (
    <OwnerLanPanel
      lanBridge={lanBridge}
      isOwner={isOwner}
      onRefreshAll={() => {
        void queryClient.invalidateQueries({ queryKey: ["lan-auth"] });
      }}
    />
  );
}

function OwnerLanPanel({
  lanBridge,
  isOwner,
  onRefreshAll,
}: {
  lanBridge: NonNullable<typeof window.desktopBridge>["lanAccess"];
  isOwner: boolean;
  onRefreshAll: () => void;
}) {
  const api = ensureNativeApi();
  const queryClient = useQueryClient();
  const [portInput, setPortInput] = useState("3773");
  const [selectedEndpointUrl, setSelectedEndpointUrl] = useState<string>("");
  const [pairingLabel, setPairingLabel] = useState("");
  const [latestPairing, setLatestPairing] = useState<AuthPairingCredentialResult | null>(null);

  const desktopLanQuery = useQuery<DesktopLanAccessState>({
    queryKey: LAN_QUERY_KEYS.desktopLan,
    queryFn: () => lanBridge!.getState(),
    enabled: Boolean(lanBridge),
    staleTime: 5_000,
  });

  useEffect(() => {
    if (desktopLanQuery.data?.port) {
      setPortInput(String(desktopLanQuery.data.port));
    }
  }, [desktopLanQuery.data?.port]);

  const endpointsQuery = useQuery({
    queryKey: LAN_QUERY_KEYS.endpoints,
    queryFn: async () => {
      if (!api.server.getAuthNetworkEndpoints) {
        return {
          listeningHost: "127.0.0.1",
          listeningPort: 3773,
          remoteReachable: false,
          endpoints: [] as ReadonlyArray<AuthNetworkEndpoint>,
        };
      }
      return api.server.getAuthNetworkEndpoints();
    },
    enabled: isOwner,
    staleTime: 10_000,
  });

  const pairingLinksQuery = useQuery({
    queryKey: LAN_QUERY_KEYS.pairingLinks,
    queryFn: () => api.server.listAuthPairingLinks(),
    enabled: isOwner,
    staleTime: 10_000,
  });

  const clientsQuery = useQuery({
    queryKey: LAN_QUERY_KEYS.clients,
    queryFn: () => api.server.listAuthClients(),
    enabled: isOwner,
    staleTime: 10_000,
  });

  const endpoints = endpointsQuery.data?.endpoints ?? [];
  const activeEndpoint = useMemo(() => {
    if (selectedEndpointUrl) {
      const matched = endpoints.find((entry) => entry.url === selectedEndpointUrl);
      if (matched) return matched;
    }
    return selectDefaultEndpoint(endpoints);
  }, [endpoints, selectedEndpointUrl]);

  const setLanConfigMutation = useMutation({
    mutationFn: (input: { enabled: boolean; port?: number }) => lanBridge!.setConfig(input),
    onSuccess: (nextState) => {
      queryClient.setQueryData(LAN_QUERY_KEYS.desktopLan, nextState);
      setPortInput(String(nextState.port));
      void queryClient.invalidateQueries({ queryKey: LAN_QUERY_KEYS.endpoints });
      if (nextState.error) {
        toastManager.add({
          type: "error",
          title: "LAN access update failed",
          description: nextState.error,
        });
      }
    },
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: "Could not update LAN access",
        description: error instanceof Error ? error.message : "Unknown error",
      });
    },
  });

  const createPairingMutation = useMutation({
    mutationFn: () => {
      const trimmed = pairingLabel.trim();
      return api.server.createAuthPairingToken(trimmed ? { label: trimmed } : undefined);
    },
    onSuccess: (result) => {
      setLatestPairing(result);
      setPairingLabel("");
      void queryClient.invalidateQueries({ queryKey: LAN_QUERY_KEYS.pairingLinks });
    },
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: "Could not create pairing code",
        description: error instanceof Error ? error.message : "Unknown error",
      });
    },
  });

  const revokePairingMutation = useMutation({
    mutationFn: (id: string) => api.server.revokeAuthPairingLink({ id }),
    onSuccess: (_res, id) => {
      if (latestPairing?.id === id) {
        setLatestPairing(null);
      }
      void queryClient.invalidateQueries({ queryKey: LAN_QUERY_KEYS.pairingLinks });
    },
  });

  const revokeClientMutation = useMutation({
    mutationFn: (sessionId: AuthClientSession["sessionId"]) =>
      api.server.revokeAuthClient({ sessionId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: LAN_QUERY_KEYS.clients });
    },
  });

  const revokeOtherClientsMutation = useMutation({
    mutationFn: () => api.server.revokeOtherAuthClients(),
    onSuccess: (result) => {
      toastManager.add({
        type: "success",
        title:
          result.revokedCount === 1
            ? "Revoked 1 other session"
            : `Revoked ${result.revokedCount} other sessions`,
      });
      void queryClient.invalidateQueries({ queryKey: LAN_QUERY_KEYS.clients });
    },
  });

  const parsedPort = Number(portInput);
  const portValid = Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535;
  const desktopState = desktopLanQuery.data;
  const remoteReachable = endpointsQuery.data?.remoteReachable === true;
  const pairingUrl =
    latestPairing && activeEndpoint
      ? buildPairingUrl(activeEndpoint.url, latestPairing.credential)
      : null;
  const pairingLinks: ReadonlyArray<AuthPairingLink> = pairingLinksQuery.data ?? [];
  const clients: ReadonlyArray<AuthClientSession> = clientsQuery.data ?? [];

  return (
    <div className="space-y-6">
      {lanBridge ? (
        <SettingsSection title="LAN server" translateTitle={false}>
          <SettingsListRow
            title="Allow connections on local network"
            description={
              desktopState?.restarting
                ? "Restarting local server…"
                : desktopState?.active
                  ? `Listening on 0.0.0.0:${desktopState.port}. Devices on your Wi-Fi or Tailscale can connect with a pairing code.`
                  : "Bind the embedded server to your local network so phones and tablets can connect."
            }
            actions={
              <Switch
                checked={desktopState?.enabled === true}
                disabled={desktopLanQuery.isPending || setLanConfigMutation.isPending}
                aria-label="Allow connections on local network"
                onCheckedChange={(checked) => {
                  setLanConfigMutation.mutate({
                    enabled: checked,
                    ...(portValid ? { port: parsedPort } : {}),
                  });
                }}
              />
            }
          />
          <SettingsListRow
            title="Port"
            description="TCP port for LAN web and WebSocket access (1024–65535)."
            actions={
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={1024}
                  max={65535}
                  value={portInput}
                  onChange={(event) => setPortInput(event.target.value)}
                  className="w-24 text-ui tabular-nums"
                  aria-label="LAN port"
                />
                <Button
                  size="xs"
                  shape="capsule"
                  variant="outline"
                  disabled={
                    !portValid ||
                    setLanConfigMutation.isPending ||
                    parsedPort === desktopState?.port
                  }
                  onClick={() => {
                    setLanConfigMutation.mutate({
                      enabled: desktopState?.enabled ?? false,
                      port: parsedPort,
                    });
                  }}
                >
                  Apply
                </Button>
              </div>
            }
          />
          {desktopState?.error ? (
            <div className="px-4 py-3 text-ui-sm text-destructive">{desktopState.error}</div>
          ) : null}
        </SettingsSection>
      ) : null}

      <SettingsSection title="Pair a phone or browser" translateTitle={false}>
        <SettingsListRow
          title="Address"
          description={
            remoteReachable
              ? "Choose which network address to encode in the QR code and pairing link."
              : "Server is currently loopback-only. Enable LAN access above or start with --host 0.0.0.0 --allow-insecure-remote."
          }
          actions={
            <Button size="xs" shape="capsule" variant="outline" onClick={onRefreshAll}>
              Refresh
            </Button>
          }
        />

        {endpoints.length > 0 ? (
          <div className="flex flex-wrap gap-2 px-4 py-3">
            {endpoints.map((endpoint) => {
              const selected = activeEndpoint?.url === endpoint.url;
              return (
                <Button
                  key={endpoint.url}
                  size="xs"
                  shape="capsule"
                  variant={selected ? "default" : "outline"}
                  onClick={() => setSelectedEndpointUrl(endpoint.url)}
                >
                  {endpoint.label} · {endpoint.url}
                </Button>
              );
            })}
          </div>
        ) : null}

        <SettingsListRow
          title="One-time pairing code"
          description="Valid for 5 minutes. Scan the QR code from your phone camera or enter the 12-character code."
          actions={
            <div className="flex items-center gap-2">
              <Input
                value={pairingLabel}
                onChange={(event) => setPairingLabel(event.target.value)}
                placeholder="Device label (optional)"
                className="w-44 text-ui"
                aria-label="Pairing device label"
              />
              <Button
                size="xs"
                shape="capsule"
                disabled={createPairingMutation.isPending}
                onClick={() => createPairingMutation.mutate()}
              >
                {createPairingMutation.isPending ? "Generating…" : "Generate code"}
              </Button>
            </div>
          }
        />

        {latestPairing ? (
          <div className="flex flex-col items-center gap-4 px-4 py-5 sm:flex-row sm:items-start">
            {pairingUrl ? (
              <PairingQrCode value={pairingUrl} label="Local network pairing QR code" />
            ) : null}
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-ui-sm text-muted-foreground">12-character pairing code</span>
                <code className="font-mono text-ui-lg font-semibold tracking-wider text-foreground">
                  {latestPairing.credential}
                </code>
                <span className="text-ui-xs text-muted-foreground">
                  Expires {formatTimestamp(latestPairing.expiresAt)}
                </span>
              </div>
              {pairingUrl ? (
                <div className="flex flex-col gap-1">
                  <span className="text-ui-sm text-muted-foreground">Direct pairing link</span>
                  <code className="break-all font-mono text-ui-xs text-muted-foreground">
                    {pairingUrl}
                  </code>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {pairingUrl ? (
                  <Button
                    size="xs"
                    shape="capsule"
                    variant="outline"
                    onClick={() => copyText(pairingUrl, "pairing link")}
                  >
                    Copy link
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  shape="capsule"
                  variant="outline"
                  onClick={() => copyText(latestPairing.credential, "pairing code")}
                >
                  Copy code
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection title="Active pairing links" translateTitle={false}>
        {pairingLinks.length === 0 ? (
          <SettingsEmptyState layout="status">No active pairing links.</SettingsEmptyState>
        ) : (
          pairingLinks.map((link) => (
            <SettingsListRow
              key={link.id}
              title={link.label ?? link.credential}
              description={`Code ${link.credential} · Expires ${formatTimestamp(link.expiresAt)}`}
              actions={
                <Button
                  size="xs"
                  shape="capsule"
                  variant="destructive-outline"
                  disabled={revokePairingMutation.isPending}
                  onClick={() => revokePairingMutation.mutate(link.id)}
                >
                  Revoke
                </Button>
              }
            />
          ))
        )}
      </SettingsSection>

      <SettingsSection title="Connected browsers" translateTitle={false}>
        {clients.length > 1 ? (
          <SettingsListRow
            title="Other active sessions"
            description="Sign out all other paired phones and browsers."
            actions={
              <Button
                size="xs"
                shape="capsule"
                variant="destructive-outline"
                disabled={revokeOtherClientsMutation.isPending}
                onClick={() => revokeOtherClientsMutation.mutate()}
              >
                Revoke others
              </Button>
            }
          />
        ) : null}
        {clients.length === 0 ? (
          <SettingsEmptyState layout="status">No paired browsers connected.</SettingsEmptyState>
        ) : (
          clients.map((client) => (
            <SettingsListRow
              key={client.sessionId}
              title={formatClientTitle(client)}
              description={formatClientDescription(client)}
              actions={
                client.current ? null : (
                  <Button
                    size="xs"
                    shape="capsule"
                    variant="destructive-outline"
                    disabled={revokeClientMutation.isPending}
                    onClick={() => revokeClientMutation.mutate(client.sessionId)}
                  >
                    Revoke
                  </Button>
                )
              }
            />
          ))
        )}
      </SettingsSection>
    </div>
  );
}
