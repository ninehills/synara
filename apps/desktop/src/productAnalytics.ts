import type { ProductAnalyticsChannel } from "@synara/contracts";

// Telemetry disabled in self-hosted mode.
export class ProductAnalytics {
  constructor(_input: {
    homeDir: string;
    channel: ProductAnalyticsChannel;
    appVersion: string;
    platform: string;
    defaultEnabled?: boolean;
    fetcher?: typeof fetch;
  }) {
    void _input;
  }

  initialize(): void {}

  start(): void {}

  getState(): { enabled: boolean } {
    return { enabled: false };
  }

  onChange(_listener: (enabled: boolean) => void): () => void {
    return () => {};
  }

  setEnabled(_value: unknown): { enabled: boolean } {
    return { enabled: false };
  }

  track(_input: unknown): void {}

  async flush(): Promise<void> {}

  dispose(): void {}

  trackReliability(_input: unknown): void {}
}
