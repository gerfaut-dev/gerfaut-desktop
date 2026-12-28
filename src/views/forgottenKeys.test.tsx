import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { ParsedInput } from "../lib/ipc";
import { useUi } from "../state/store";
import { treeHolds } from "../test/held";
import { AddWalletModal } from "./AddWalletModal";
import { TorSection } from "./settings/TorSection";

/* A key pasted by mistake in a field that takes none is refused. Once it
   is erased, or its window closed, nothing on the page still holds it. */

const KEY = "not a real key";
const REFUSED = { kind: "private_material", message: "input contains private key material" };

const PARSED: ParsedInput = {
  kind: "extended_key",
  networks: ["signet"],
  payload: {
    type: "descriptors",
    external: "wpkh(tpub.../0/*)#aaaaaaaa",
    internal: "wpkh(tpub.../1/*)#bbbbbbbb",
    script: "segwit",
  },
  warnings: [],
  script_options: ["segwit"],
  derivation: { receive: "0/*", change: "1/*", origin: null },
  derivation_editable: true,
  preview_address: "tb1qpreview0segwit000000000000000000000000",
};

function mount(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  const held = () =>
    treeHolds(container, KEY) ||
    JSON.stringify(client.getMutationCache().getAll().map((mutation) => mutation.state)).includes(KEY);
  return { held, user: userEvent.setup() };
}

describe("a key pasted by mistake", () => {
  it("leaves Add a wallet with the window, whichever field it was in", async () => {
    mockIPC((cmd, payload) => {
      if (cmd !== "parse_input") return undefined;
      if (JSON.stringify(payload).includes(KEY)) throw REFUSED;
      return PARSED;
    });
    useUi.setState({ addWalletOpen: true });
    const { held, user } = mount(<AddWalletModal activeNetwork="signet" />);
    const field = await screen.findByPlaceholderText(/wpkh/);
    await user.type(field, KEY);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(field).toBeInvalid());

    await user.clear(field);
    await user.type(field, "tpub");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Advanced" }));
    await user.type(screen.getByLabelText("Key origin"), KEY);
    expect(held()).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(held()).toBe(false));
  });

  it("does not come back with a file still being read", async () => {
    mockIPC((cmd) => {
      if (cmd === "parse_input") throw REFUSED;
      return undefined;
    });
    useUi.setState({ addWalletOpen: true });
    const { held, user } = mount(<AddWalletModal activeNetwork="signet" />);
    const file = new File([KEY], "wallet.txt", { type: "text/plain" });
    let read: (text: string) => void = () => {};
    file.text = () => new Promise((resolve) => (read = resolve));
    fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [file] } });
    await user.keyboard("{Escape}");
    await act(async () => read(KEY));
    expect(held()).toBe(false);
  });

  it("is not saved as the SOCKS address when only its length tells it", async () => {
    const sent: string[] = [];
    mockIPC((cmd) => void sent.push(cmd));
    const { user } = mount(<TorSection tor={{ mode: "system", socks_proxy: null }} />);
    const field = screen.getByLabelText("SOCKS address");
    await user.type(field, `${"0123456789abcdef".repeat(4)}:9050`);
    await user.tab();
    expect(field).toBeInvalid();
    expect(sent).not.toContain("set_tor_settings");
  });

  it("leaves the SOCKS address once erased", async () => {
    mockIPC((cmd) => {
      if (cmd === "set_tor_settings") throw REFUSED;
      return undefined;
    });
    const { held, user } = mount(<TorSection tor={{ mode: "system", socks_proxy: null }} />);
    const field = screen.getByLabelText("SOCKS address");
    await user.type(field, KEY);
    await user.tab();
    await waitFor(() => expect(field).toBeInvalid());
    expect(held()).toBe(true);
    await user.clear(field);
    expect(held()).toBe(false);
  });
});
