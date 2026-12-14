import type { HostUsageWindow } from "@synara/contracts/hostUsage";

// Telemetry disabled in self-hosted mode.
export class HostUsageRelay {
  constructor(_homeDir: string, _channel: "stable" | "beta" | "remote") {
    void _homeDir;
    void _channel;
  }

  enable(): void {}

  clear(): void {}

  peek(_installId: string): HostUsageWindow | null {
    return null;
  }

  acknowledge(_window: HostUsageWindow): void {}
}
