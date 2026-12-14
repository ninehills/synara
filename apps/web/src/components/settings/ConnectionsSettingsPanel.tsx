// FILE: ConnectionsSettingsPanel.tsx
// Purpose: The Connections pane — two tabs in self-hosted mode: Local Network (LAN/PWA
//          pairing) and SSH.
// Layer: Settings UI components
// Exports: ConnectionsSettingsPanel

import { useState } from "react";
import {
  SSH_HOSTS_BETA_FEATURE,
  desktopFlavorFromProtocol,
  isBetaFeatureEnabled,
} from "@synara/shared/betaFeatures";

import { SegmentedPicker } from "../SegmentedPicker";
import { ConnectionsLanPanel } from "./ConnectionsLanPanel";
import { ConnectionsSshHosts } from "./ConnectionsSshHost";
import { SettingsListRow, SettingsSection } from "./SettingsPanelPrimitives";

type ConnectionsTab = "lan" | "ssh";

export function ConnectionsSettingsPanel({
  active,
}: {
  active: boolean;
  billingEnabled?: boolean;
}) {
  const [tab, setTab] = useState<ConnectionsTab>("lan");
  if (!active) return null;

  return (
    <div className="space-y-6">
      <SegmentedPicker<ConnectionsTab>
        ariaLabel="Connections"
        variant="buttons"
        value={tab}
        onValueChange={setTab}
        options={[
          { value: "lan", label: "Local Network" },
          { value: "ssh", label: "SSH" },
        ]}
      />
      <div>{tab === "lan" ? <ConnectionsLanPanel /> : <ConnectionsSsh />}</div>
    </div>
  );
}

function ConnectionsSsh() {
  const flavor = desktopFlavorFromProtocol(window.location.protocol, import.meta.env.DEV);
  // Remote releases publish no SSH runtime; the server refuses SSH setup there too.
  const showSshSetup =
    !!window.desktopBridge &&
    flavor !== "remote" &&
    isBetaFeatureEnabled(SSH_HOSTS_BETA_FEATURE, flavor);
  return (
    <SettingsSection title="SSH">
      {showSshSetup ? <ConnectionsSshHosts /> : null}
      <SettingsListRow
        title="Port forwarding"
        description={
          <>
            Start Synara on the remote machine with{" "}
            <code className="font-mono text-ui-sm text-foreground">--ssh-forward-port</code>, then
            forward that port over SSH. Synara does not set up SSH keys or routes for you.
          </>
        }
      />
    </SettingsSection>
  );
}
