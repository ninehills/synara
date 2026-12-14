import type { ProductAnalyticsChannel } from "@synara/contracts";

// Telemetry disabled in self-hosted mode.
export class ReliabilityReporter {
  constructor(_input: {
    homeDir: string;
    channel: ProductAnalyticsChannel;
    appVersion: string;
    platform: string;
    fetcher?: typeof fetch;
  }) {
    void _input;
  }

  setEnabled(_enabled: boolean, _options?: { restorePending?: boolean }): void {}

  start(): void {}

  track(_input: unknown): void {}

  async flush(): Promise<void> {}

  dispose(): void {}
}
