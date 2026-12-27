import { QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAppClient } from "./client";
import {
  useAddressList,
  useBroadcastTransaction,
  useReceiveAddresses,
  useRemoveWallet,
  useSetAppLock,
  useSettings,
  useSnapshot,
  useTxDetail,
  useUtxos,
} from "./queries";

/** The network of this machine is the core's business: the webview's
    idea of it holds nothing back. */
describe("the app's client, with the webview offline", () => {
  let asked: string[] = [];

  beforeEach(() => {
    asked = [];
    onlineManager.setOnline(false);
  });
  afterEach(() => {
    onlineManager.setOnline(true);
    clearMocks();
  });

  function mount<T>(use: () => T) {
    const client = createAppClient();
    client.setDefaultOptions({
      ...client.getDefaultOptions(),
      queries: { ...client.getDefaultOptions().queries, retry: false },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(use, { wrapper });
  }

  it("says a broadcast failed at once, and never sends it later", async () => {
    mockIPC((cmd) => {
      asked.push(cmd);
      return Promise.reject({ kind: "sync", message: "no route to host" });
    });
    const { result } = mount(() => useBroadcastTransaction());
    act(() => result.current.mutate({ network: "signet", hex: "00" }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(asked).toEqual(["broadcast_transaction"]);

    await act(async () => onlineManager.setOnline(true));
    expect(asked).toEqual(["broadcast_transaction"]);
  });

  it("carries out what only touches the vault", async () => {
    mockIPC((cmd) => {
      asked.push(cmd);
      return null;
    });
    const { result } = mount(() => ({ remove: useRemoveWallet(), lock: useSetAppLock() }));
    act(() => {
      result.current.remove.mutate("w-1");
      result.current.lock.mutate({ kind: "pin", secret: "1234" });
    });
    await waitFor(() => expect(result.current.remove.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.lock.isSuccess).toBe(true));
    expect(asked).toEqual(expect.arrayContaining(["remove_wallet", "set_app_lock"]));
  });

  it("reads a wallet opened for the first time", async () => {
    mockIPC((cmd) => {
      asked.push(cmd);
      return [];
    });
    const { result } = mount(() => [
      useSettings(),
      useSnapshot("w-1"),
      useUtxos("w-1", true),
      useTxDetail("w-1", "ab"),
      useReceiveAddresses("w-1", 0),
      useAddressList("w-1"),
    ]);
    await waitFor(() =>
      expect(result.current.map((query) => query.status)).toEqual(Array(6).fill("success")),
    );
  });
});
