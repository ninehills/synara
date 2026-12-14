import { describe, expect, it, vi } from "vitest";
import type { ReliabilityCode } from "@synara/contracts";
import { reportReliabilityIssue } from "./reliability";

// Vitest forks use process IPC too. Restore their descriptors before yielding
// back to the runner, even when an assertion throws.
function withIpc(isConnected: boolean, sendMessage: unknown, run: () => void): void {
  const connected = Object.getOwnPropertyDescriptor(process, "connected");
  const send = Object.getOwnPropertyDescriptor(process, "send");
  try {
    Object.defineProperty(process, "connected", { configurable: true, value: isConnected });
    Object.defineProperty(process, "send", { configurable: true, value: sendMessage });
    run();
  } finally {
    for (const [key, descriptor] of [
      ["connected", connected],
      ["send", send],
    ] as const) {
      if (descriptor) Object.defineProperty(process, key, descriptor);
      else Reflect.deleteProperty(process, key);
    }
  }
}

describe("server reliability IPC", () => {
  it("is a no-op in self-hosted mode and sends no IPC messages", () => {
    const sendMessage = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      withIpc(true, sendMessage, () => {
        reportReliabilityIssue("remote.ingress_socket_error");
        reportReliabilityIssue("account.refresh_uncertain");
        reportReliabilityIssue("remote.pairing_clock_skew", { logLocally: true });
        reportReliabilityIssue("private error /Users/customer/project" as ReliabilityCode);
        expect(sendMessage).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("never throws regardless of IPC channel state", () => {
    withIpc(
      true,
      () => {
        throw new Error("channel closed");
      },
      () => {
        expect(() => reportReliabilityIssue("recovery.shutdown_event_timeout")).not.toThrow();
      },
    );
  });
});
