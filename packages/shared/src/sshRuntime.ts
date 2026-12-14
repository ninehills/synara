// FILE: sshRuntime.ts
// Purpose: Names and locates the self-contained runtime that a desktop copies to an
//          SSH host: the official Node 24 binary plus the packed CLI with native dependencies.
// Layer: Shared release/runtime contract (release script and desktop server agree on it)
// Exports: SSH_RUNTIME_ARCHES, SshRuntimeArch, sshRuntimeArch, sshRuntimeAssetName,
//          sshRuntimeReleaseUrl, SSH_RUNTIME_MAX_BYTES

export const SSH_RUNTIME_PLATFORMS = ["linux", "darwin"] as const;
export type SshRuntimePlatform = (typeof SSH_RUNTIME_PLATFORMS)[number];

export const SSH_RUNTIME_ARCHES = ["x64", "arm64"] as const;
export type SshRuntimeArch = (typeof SSH_RUNTIME_ARCHES)[number];

/** Upper bound for a downloaded or uploaded runtime archive. */
export const SSH_RUNTIME_MAX_BYTES = 512 * 1024 * 1024;

export const SSH_RUNTIME_BASE_URL_ENV_NAME = "SYNARA_SSH_RUNTIME_BASE_URL";
export const DEFAULT_SSH_RUNTIME_BASE_URL = "https://github.com/ninehills/synara/releases/download";

/** Map `uname -m` to a runtime architecture, or undefined when none is published. */
export function sshRuntimeArch(machine: string): SshRuntimeArch | undefined {
  switch (machine.trim()) {
    case "x86_64":
    case "amd64":
      return "x64";
    case "aarch64":
    case "arm64":
      return "arm64";
    default:
      return undefined;
  }
}

export function sshRuntimeAssetName(
  version: string,
  arch: SshRuntimeArch,
  platform: SshRuntimePlatform,
): string {
  return `synara-ssh-runtime-${version}-${platform}-${arch}.tar.gz`;
}

/** Base URL carrying self-hosted SSH runtime archives; defaults to the ninehills/synara GitHub Releases. */
export function sshRuntimeReleaseUrl(
  version: string,
  assetName: string,
  baseUrl: string | undefined = process.env[SSH_RUNTIME_BASE_URL_ENV_NAME],
): string | undefined {
  const raw = baseUrl === undefined ? DEFAULT_SSH_RUNTIME_BASE_URL : baseUrl;
  const normalized = raw.trim().replace(/\/+$/, "");
  if (!normalized) return undefined;
  return `${normalized}/v${version}/${assetName}`;
}
