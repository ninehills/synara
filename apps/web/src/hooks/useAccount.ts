// FILE: useAccount.ts
// Purpose: The account session as the web app consumes it — status query plus
// sign-in/out and profile mutations, each of which settles the status cache.
// Layer: Web account feature hook.

import type {
  AccountAuthenticateOtpInput,
  AccountBeginSsoInput,
  AccountDeleteInput,
  AccountMe,
  AccountSendOtpInput,
  AccountStatus,
  AccountUpdateProfileInput,
  AccountUploadAvatarInput,
  NativeApi,
} from "@synara/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { accountQueryKeys } from "~/lib/accountReactQuery";

// Shared by every hook instance in this window, including dialogs and footer.
export const ACCOUNT_STATUS_WRITE_KEY = ["account", "status-write"] as const;

const SIGNED_OUT_STATUS: AccountStatus = { state: "signed-out" };
const CLOUD_ACCOUNTS_DISABLED_ERROR = "Cloud accounts are disabled in self-hosted mode.";

type AccountApi = NativeApi["account"];

async function rejectCloudAccountAction(): Promise<never> {
  throw new Error(CLOUD_ACCOUNTS_DISABLED_ERROR);
}

export function useAccount() {
  const statusQuery = useQuery<AccountStatus>({
    queryKey: accountQueryKeys.status(),
    queryFn: async () => SIGNED_OUT_STATUS,
    initialData: SIGNED_OUT_STATUS,
    enabled: false,
    staleTime: Number.POSITIVE_INFINITY,
  });

  const sendOtp = useMutation({
    mutationFn: async (_input: AccountSendOtpInput): ReturnType<AccountApi["sendOtp"]> =>
      rejectCloudAccountAction(),
  });

  const authenticateOtp = useMutation({
    mutationKey: ACCOUNT_STATUS_WRITE_KEY,
    mutationFn: async (
      _input: AccountAuthenticateOtpInput,
    ): ReturnType<AccountApi["authenticateOtp"]> => rejectCloudAccountAction(),
  });

  const beginSso = useMutation({
    mutationFn: async (_input: AccountBeginSsoInput): ReturnType<AccountApi["beginSso"]> =>
      rejectCloudAccountAction(),
  });

  const completeSso = useMutation({
    mutationKey: ACCOUNT_STATUS_WRITE_KEY,
    mutationFn: async (_input: {
      ssoId: string;
      signal?: AbortSignal;
    }): ReturnType<AccountApi["completeSso"]> => rejectCloudAccountAction(),
  });

  const cancelSso = useCallback(async (_ssoId: string): ReturnType<AccountApi["cancelSso"]> => {
    return undefined;
  }, []);

  const updateProfile = useMutation({
    mutationKey: ACCOUNT_STATUS_WRITE_KEY,
    mutationFn: async (
      _input: AccountUpdateProfileInput,
    ): ReturnType<AccountApi["updateProfile"]> => rejectCloudAccountAction(),
  });

  const uploadAvatar = useMutation({
    mutationKey: ACCOUNT_STATUS_WRITE_KEY,
    mutationFn: async (_input: AccountUploadAvatarInput): ReturnType<AccountApi["uploadAvatar"]> =>
      rejectCloudAccountAction(),
  });

  const deleteAvatar = useMutation({
    mutationKey: ACCOUNT_STATUS_WRITE_KEY,
    mutationFn: async (): ReturnType<AccountApi["deleteAvatar"]> => rejectCloudAccountAction(),
  });

  const signOut = useMutation({
    mutationKey: ACCOUNT_STATUS_WRITE_KEY,
    mutationFn: async (): Promise<void> => undefined,
  });

  const deleteAccount = useMutation({
    mutationKey: ACCOUNT_STATUS_WRITE_KEY,
    mutationFn: async (_input: AccountDeleteInput): ReturnType<AccountApi["deleteAccount"]> =>
      rejectCloudAccountAction(),
  });

  const openVerificationUrl = useCallback(
    async (_url: string): ReturnType<AccountApi["openVerificationUrl"]> => {
      return rejectCloudAccountAction();
    },
    [],
  );

  return {
    status: SIGNED_OUT_STATUS as AccountStatus | null,
    profileSyncEnabled: false as boolean,
    me: null as AccountMe | null,
    statusQuery,
    sendOtp,
    authenticateOtp,
    beginSso,
    completeSso,
    cancelSso,
    updateProfile,
    uploadAvatar,
    deleteAvatar,
    signOut,
    deleteAccount,
    openVerificationUrl,
  } as const;
}
