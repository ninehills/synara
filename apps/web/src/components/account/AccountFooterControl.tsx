// FILE: AccountFooterControl.tsx
// Purpose: The rail's footer Settings button in self-hosted mode.
// Layer: Web account feature (sidebar footer).

import { useNavigate } from "@tanstack/react-router";
import { appRailButtonClassName } from "~/components/AppRail";
import { SidebarIconButton } from "~/components/SidebarIconButton";
import { useTranslation } from "~/i18n";
import { SettingsIcon } from "~/lib/icons";
import { isMacPlatform } from "~/lib/utils";

function settingsShortcutLabel(): string {
  return isMacPlatform(navigator.platform) ? "⌘," : "Ctrl+,";
}

export function AccountFooterControl() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const label = t("common:settings");

  return (
    <SidebarIconButton
      icon={SettingsIcon}
      iconClassName="size-5"
      label={label}
      tooltip={`${label} (${settingsShortcutLabel()})`}
      tooltipSide="right"
      className={appRailButtonClassName(false)}
      onClick={() => void navigate({ to: "/settings" })}
    />
  );
}
