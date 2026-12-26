import { mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedInput, WalletMeta } from "./lib/ipc";
import { useUi } from "./state/store";
import { PRICE_TABLE } from "./test/fixtures";
import {
  choose,
  PRICE_HISTORY,
  receiveEntries,
  renderApp,
  resetApp,
  SETTINGS,
  sidebar,
  SNAPSHOT,
  TOR_STATUS,
  WALLET,
  walletIpc,
} from "./test/app";

vi.mock("./lib/links", () => ({
  openLink: vi.fn(),
}));

const PARSED_TPUB: ParsedInput = {
  kind: "extended_key",
  networks: ["signet", "testnet4", "regtest"],
  payload: {
    type: "descriptors",
    external: "wpkh(tpub.../0/*)#aaaaaaaa",
    internal: "wpkh(tpub.../1/*)#bbbbbbbb",
    script: "segwit",
  },
  warnings: ["assumed_segwit"],
  script_options: ["legacy", "nested_segwit", "segwit", "taproot"],
  derivation: { receive: "0/*", change: "1/*", origin: null },
  derivation_editable: true,
  preview_address: "tb1qpreview0segwit000000000000000000000000",
};

/** What the core answers when the user picks Taproot for the same key. */
const PARSED_TPUB_TAPROOT: ParsedInput = {
  ...PARSED_TPUB,
  payload: {
    type: "descriptors",
    external: "tr(tpub.../0/*)#cccccccc",
    internal: "tr(tpub.../1/*)#dddddddd",
    script: "taproot",
  },
  warnings: [],
  preview_address: "tb1ppreview0taproot00000000000000000000000",
};

/** A preview as the core returns it for a signed, well-formed
    transaction spending one watched coin. */
const PREVIEW = {
  txid: "ab".repeat(32),
  source: "psbt",
  network: "signet",
  inputs: [
    {
      txid: "cd".repeat(32),
      vout: 0,
      value_sats: 150_000,
      address: "tb1qutxoaddress",
      signed: true,
      wallet: { id: "w-1", name: "Cold storage" },
    },
  ],
  outputs: [
    { index: 0, value_sats: 100_000, address: "tb1qsomeoneelse", op_return: null, wallet: null, change: false },
    {
      index: 1,
      value_sats: 49_000,
      address: "tb1qchangezero",
      op_return: null,
      wallet: { id: "w-1", name: "Cold storage" },
      change: true,
    },
  ],
  fee_sats: 1_000,
  fee_rate_sat_vb: 7.1,
  fee_rate_basis: "exact",
  fee_unknown_reason: null,
  amounts_declared: false,
  amounts_listed: false,
  vsize: 141,
  weight: 561,
  size: 222,
  version: 2,
  locktime: 0,
  rbf: true,
  readiness: "ready",
  // The core answers the tone: a screen never derives it.
  warnings: [
    {
      kind: "spends_watched",
      severity: "info",
      message: "Spends coins of Cold storage.",
      blocking: false,
    },
  ],
  hex: "02000000deadbeef",
};

beforeEach(resetApp);

describe("broadcast page", () => {
  it("previews a transaction, confirms, and follows it", async () => {
    const broadcastCalls: unknown[] = [];
    // The vault's list: the core keeps what the network took.
    let kept: unknown[] = [];
    walletIpc({
      preview_transaction: () => PREVIEW,
      broadcast_transaction: (args) => {
        broadcastCalls.push(args);
        const report = { txid: PREVIEW.txid, backend: "mempool.space", at: 1_755_000_000 };
        kept = [{ ...report, network: args.network, hex: args.hex }];
        return report;
      },
      recent_broadcasts: () => kept,
      transaction_status: () => ({
        txid: PREVIEW.txid,
        standing: "in_mempool",
        found: true,
        confirmed: false,
        block_height: null,
        confirmations: 0,
        backend: "mempool.space",
        at: 1_755_000_100,
      }),
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Broadcast" }));

    const field = await screen.findByLabelText("Signed transaction");
    expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
    await user.type(field, "cHNidP8BAH");
    await user.click(screen.getByRole("button", { name: "Preview" }));

    // What the transaction does, before anything leaves the machine.
    expect(await screen.findByText("Ready to broadcast")).toBeInTheDocument();
    expect(screen.getByText("PSBT")).toBeInTheDocument();
    expect(screen.getByText("Spends coins of Cold storage.")).toBeInTheDocument();
    // The diagram says which coins move, not only how many.
    const diagram = within(screen.getByRole("region", { name: "Transaction diagram" }));
    expect(diagram.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("7.1 sat/vB")).toBeInTheDocument();
    expect(screen.getByText("Cold storage · change")).toBeInTheDocument();

    // Broadcasting asks first, then hands the hex to the backend.
    const main = within(screen.getByRole("main"));
    await user.click(main.getByRole("button", { name: "Broadcast" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/cannot be taken back/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Broadcast" }));
    await waitFor(() => expect(broadcastCalls).toHaveLength(1));
    expect(broadcastCalls[0]).toMatchObject({ network: "signet", hex: PREVIEW.hex });

    // The same page follows the transaction, in as few words as it takes.
    expect(await screen.findByText("In the mempool")).toBeInTheDocument();
    expect(screen.getByText("Waiting to be mined.")).toBeInTheDocument();
    expect(screen.queryByText(/checks again every 30 seconds/)).not.toBeInTheDocument();
    // Starting over is this screen's one action, so it wears the one
    // primary shape every other screen uses.
    expect(
      main.getByRole("button", { name: "Broadcast another transaction" }),
    ).toHaveClass("bg-primary");
    // Sent again from the top, it is a past broadcast, as the vault
    // says.
    await user.click(main.getByRole("button", { name: "Broadcast another transaction" }));
    const past = within(await screen.findByRole("region", { name: "Past broadcasts" }));
    expect(past.getByText(/Sent .* · mempool\.space/)).toBeInTheDocument();
  });

  it("keeps an unsigned transaction on the machine and shows the node's refusal verbatim", async () => {
    walletIpc({
      preview_transaction: (args) =>
        args.input === "unsigned"
          ? {
              ...PREVIEW,
              readiness: "unsigned",
              hex: null,
              inputs: [{ ...PREVIEW.inputs[0], signed: false }],
              warnings: [
                {
                  kind: "unsigned",
                  severity: "alert",
                  message: "The input carries no signature: the network will refuse this transaction.",
                  blocking: true,
                },
              ],
            }
          : PREVIEW,
      broadcast_transaction: () => {
        throw {
          kind: "broadcast",
          message: "mempool.space refused the transaction: bad-txns-inputs-missingorspent",
        };
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Broadcast" }));

    const field = await screen.findByLabelText("Signed transaction");
    await user.type(field, "unsigned");
    await user.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByText("Not fully signed")).toBeInTheDocument();
    expect(screen.getByText(/carries no signature/)).toBeInTheDocument();
    const main = within(screen.getByRole("main"));
    expect(main.getByRole("button", { name: "Broadcast" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Start over" }));
    await user.type(await screen.findByLabelText("Signed transaction"), "signed");
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await user.click(await main.findByRole("button", { name: "Broadcast" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Broadcast" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The network refused this transaction.");
    expect(alert).toHaveTextContent("bad-txns-inputs-missingorspent");
  });

  it.each([
    {
      name: "says a transaction nobody answered for may have been sent, never refused",
      error: {
        kind: "broadcast_unanswered",
        message:
          "mempool.space gave no verdict on the transaction: the server closed the connection",
      },
      said: [
        "This transaction may have been sent.",
        "No server confirmed that it took it. Sync before you pay again.",
        "Broadcasting this same transaction again is safe.",
        "the server closed the connection",
      ],
    },
    {
      name: "says a transaction no server got was not sent",
      error: {
        kind: "broadcast_unsent",
        message: "mempool.space did not take the transaction: host not found",
      },
      said: ["This transaction was not sent.", "host not found"],
    },
    {
      name: "says the same when there was no Tor to send it through",
      error: { kind: "tor", message: "tor: no Tor proxy answers at 127.0.0.1:9050" },
      said: ["This transaction was not sent.", "no Tor proxy answers"],
    },
  ])("$name", async ({ error, said }) => {
    walletIpc({
      preview_transaction: () => PREVIEW,
      broadcast_transaction: () => {
        throw error;
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Broadcast" }));
    await user.type(await screen.findByLabelText("Signed transaction"), "signed");
    await user.click(screen.getByRole("button", { name: "Preview" }));
    const main = within(screen.getByRole("main"));
    await user.click(await main.findByRole("button", { name: "Broadcast" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Broadcast" }),
    );
    const alert = await screen.findByRole("alert");
    for (const words of said) expect(alert).toHaveTextContent(words);
    expect(alert).not.toHaveTextContent(/refused/);
    // It can be sent again from where it stands.
    expect(main.getByRole("button", { name: "Broadcast" })).toBeEnabled();
  });

  it("points a transaction pasted into the wallet import at the broadcast page", async () => {
    walletIpc({
      parse_input: () => {
        throw {
          kind: "invalid_input",
          message: "invalid transaction: this is a transaction, not a wallet to watch: the Broadcast page sends it",
        };
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    act(() => useUi.getState().setAddWalletOpen(true));
    await user.type(
      await screen.findByLabelText(/descriptor, extended public key/i),
      "cHNidP8BAH",
    );
    await user.click(screen.getByRole("button", { name: /continue/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Broadcast page/);
  });
});

describe("export page", () => {
  it("previews the selection and writes the file", async () => {
    const exported = vi.fn((_args: Record<string, unknown>) => undefined);
    walletIpc({
      // The save dialog is Rust's: the command answers with how many
      // rows the file holds, never where it went.
      export_transactions_csv: (args) => {
        exported(args);
        return 1;
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Export" }));

    expect(await screen.findByText(/1 of 1 transaction selected/)).toBeInTheDocument();

    // Filtering to outgoing leaves nothing: the export button locks.
    await user.click(screen.getByRole("radio", { name: "Sent" }));
    expect(await screen.findByText(/0 of 1 transaction selected/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /export csv/i })).toBeDisabled();

    await user.click(screen.getByRole("radio", { name: "All" }));
    await user.click(screen.getByRole("button", { name: /export csv/i }));
    await waitFor(() => expect(exported).toHaveBeenCalledTimes(1));
    const args = exported.mock.calls[0][0];
    // A name is suggested; no path ever leaves the page.
    expect(args.suggestedName).toBe("cold-storage-transactions.csv");
    expect(Object.keys(args)).not.toContain("path");
    expect((args.options as Record<string, unknown>).include_pending).toBe(true);
    expect(await screen.findByText("1 transaction exported")).toBeInTheDocument();
  });

  /** The history end to end, what the choices keep of it in full
      colour: the same rule as the count beside it. */
  it("shows on a ruler what the choices keep", async () => {
    const day = (n: number) => Date.UTC(2025, 0, n, 12) / 1000;
    const moved = (n: number, net_sats: number) => ({
      ...SNAPSHOT.txs[0],
      txid: String(n % 10).repeat(64),
      net_sats,
      status: { state: "confirmed" as const, height: 199_000 + n, timestamp: day(n) },
    });
    walletIpc({
      wallet_snapshot: () => ({
        ...SNAPSHOT,
        txs: [moved(21, 5_000), moved(11, -400), moved(1, 9_000)],
      }),
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Export" }));
    await screen.findByText(/3 of 3 transactions selected/);
    const kept = () =>
      [...document.querySelectorAll("[data-range-scale] [data-mark]")].map((mark) =>
        [mark.getAttribute("data-mark"), mark.getAttribute("data-kept")].join(" "),
      );
    expect(kept()).toEqual(["received true", "sent true", "received true"]);
    expect(screen.getByText("2025-01-01")).toBeInTheDocument();
    expect(screen.getByText("2025-01-21")).toBeInTheDocument();
    expect(document.querySelector("[data-bound]")).toBeNull();

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2025-01-05" } });
    await user.click(screen.getByRole("radio", { name: "Received" }));
    expect(await screen.findByText(/1 of 3 transactions selected/)).toBeInTheDocument();
    expect(kept()).toEqual(["received false", "sent false", "received true"]);
    expect(document.querySelectorAll("[data-bound='from']")).toHaveLength(1);
  });

  /** The bounds are whole UTC days, the days of the file's
      `date_utc` column, and the page says so beside the fields. */
  it("bounds the range by UTC days, and says so", async () => {
    const exported = vi.fn((_args: Record<string, unknown>) => undefined);
    walletIpc({
      export_transactions_csv: (args) => {
        exported(args);
        return 1;
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Export" }));
    expect(
      await screen.findByText(
        "Days in UTC, as the file dates each transaction. Leave empty to export the full history.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2025-01-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2025-12-31" } });
    await user.click(screen.getByRole("button", { name: /export csv/i }));
    await waitFor(() => expect(exported).toHaveBeenCalledTimes(1));
    const options = exported.mock.calls[0][0].options as Record<string, unknown>;
    expect(options.from).toBe(Date.UTC(2025, 0, 1) / 1000);
    expect(options.to).toBe(Date.UTC(2025, 11, 31) / 1000 + 86_399);
  });

  /** The days are typed, in the app's one language, never the system's
      date field; one that does not read is said, and nothing exports
      rather than a file of the whole history. */
  it("says a day it cannot read, and exports nothing", async () => {
    walletIpc();
    renderApp();
    await screen.findByText("Bitcoin price");
    await userEvent.setup().click(sidebar().getByRole("button", { name: "Export" }));
    const from = await screen.findByLabelText("From");
    expect(from).toHaveAttribute("type", "text");
    expect(from).toHaveAttribute("placeholder", "YYYY-MM-DD");

    fireEvent.change(from, { target: { value: "2026-02-31" } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Write each day as YYYY-MM-DD, for example 2026-01-31.",
    );
    expect(from).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: /export csv/i })).toBeDisabled();

    fireEvent.change(from, { target: { value: "2026-03-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-02-01" } });
    expect(screen.getByRole("alert")).toHaveTextContent("The range ends before it starts.");

    fireEvent.change(screen.getByLabelText("To"), { target: { value: "" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  /** A file that could not be written stays said under the button,
      not in a toast gone before it is read. */
  it("says under the button when the file was not written", async () => {
    walletIpc({
      export_transactions_csv: () => Promise.reject({ kind: "internal", message: "disk full" }),
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Export" }));
    await screen.findByText(/1 of 1 transaction selected/);

    await user.click(screen.getByRole("button", { name: /export csv/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file was not written: disk full",
    );
  });

  it("says nothing when the save dialog is closed on nothing", async () => {
    walletIpc({ export_transactions_csv: () => null });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Export" }));
    await screen.findByText(/1 of 1 transaction selected/);

    await user.click(screen.getByRole("button", { name: /export csv/i }));

    // No file, no count: the button simply comes back.
    expect(await screen.findByRole("button", { name: "Export CSV…" })).toBeEnabled();
    expect(screen.queryByText(/transactions? exported/)).not.toBeInTheDocument();
  });
});

describe("add wallet flow", () => {
  beforeEach(() => {
    const added: WalletMeta[] = [];
    mockIPC((cmd, args) => {
      switch (cmd) {
        case "get_settings":
          return SETTINGS;
        case "list_wallets":
          return added;
        case "parse_input":
          return PARSED_TPUB;
        case "add_wallet": {
          added.push(WALLET);
          return WALLET;
        }
        case "wallet_snapshot":
          return SNAPSHOT;
        case "utxos":
          return [];
        case "receive_addresses":
          return receiveEntries(0);
        case "fetch_price_history":
          return PRICE_HISTORY;
        case "price_table":
          return PRICE_TABLE;
        case "set_app_pref":
          return undefined;
        case "tor_status":
          return TOR_STATUS;
        case "sync_wallet":
          return {
            wallet_id: WALLET.id,
            new_tx_count: 0,
            balance: WALLET.cached.balance,
            tip_height: 200_000,
            took_ms: 10,
            backend: "mempool.space",
          };
        case "sync_all":
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd} ${JSON.stringify(args)}`);
      }
    });
  });

  it("offers the derivation only for a key that leaves it open", async () => {
    const calls: unknown[] = [];
    mockIPC((cmd, args) => {
      switch (cmd) {
        case "get_settings":
          return SETTINGS;
        case "list_wallets":
          return [];
        case "parse_input": {
          calls.push(args);
          const paths = (args as { derivation?: { receive: string } | null })
            .derivation;
          if (paths?.receive === "0'/*") {
            return Promise.reject({
              kind: "invalid_input",
              message: "invalid derivation path: a hardened step cannot be derived",
            });
          }
          return paths
            ? {
                ...PARSED_TPUB,
                derivation: {
                  receive: paths.receive,
                  change:
                    (args as { derivation: { change: string | null } }).derivation
                      .change,
                  origin: null,
                },
                preview_address: "tb1qother0preview00000000000000000000000",
              }
            : PARSED_TPUB;
        }
        case "set_app_pref":
          return undefined;
        case "sync_all":
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });

    renderApp();
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("button", { name: /add a wallet/i }))[0]);
    await user.type(
      screen.getByLabelText(/descriptor, extended public key/i),
      "tpubDDnGNapGEY6...",
    );
    await user.click(screen.getByRole("button", { name: /continue/i }));
    await screen.findByText(/recognized as/i);

    await user.click(screen.getByRole("button", { name: /advanced/i }));
    const receive = screen.getByLabelText(/receive path/i);
    const change = screen.getByLabelText(/change path/i);
    expect(receive).toHaveValue("0/*");

    // An empty change branch means "do not track change", not "0/*".
    await user.clear(receive);
    await user.type(receive, "5/*");
    await user.clear(change);
    await user.click(screen.getByRole("button", { name: /^apply$/i }));

    await waitFor(() => {
      expect(screen.getByTestId("preview-address")).toHaveTextContent(
        "tb1qother0preview00000000000000000000000",
      );
    });
    const applied = calls.at(-1) as { derivation: { receive: string; change: null } };
    expect(applied.derivation.receive).toBe("5/*");
    expect(applied.derivation.change).toBeNull();

    // A path the core refuses is said under the fields, and the card
    // above keeps the parse that did work.
    await user.clear(screen.getByLabelText(/receive path/i));
    await user.type(screen.getByLabelText(/receive path/i), "0'/*");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));
    expect(
      await screen.findByText(/a hardened step cannot be derived/i),
    ).toBeInTheDocument();
    expect(screen.getByTestId("preview-address")).toHaveTextContent(
      "tb1qother0preview00000000000000000000000",
    );
  });

  it("parses, confirms, and adds", async () => {
    renderApp();
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("button", { name: /add a wallet/i }))[0]);

    await user.type(
      screen.getByLabelText(/descriptor, extended public key/i),
      "tpubDDnGNapGEY6...",
    );
    await user.click(screen.getByRole("button", { name: /continue/i }));

    // Confirmation step: recognition is explicit, never silent.
    expect(await screen.findByText(/recognized as/i)).toBeInTheDocument();
    expect(screen.getByText(/carries no script type/i)).toBeInTheDocument();
    // A lone key leaves the script type open: the choice is offered,
    // preset on the core's default, next to the address it produces.
    expect(screen.getByRole("combobox", { name: "Script type" })).toHaveTextContent("Native SegWit");
    expect(screen.getByTestId("preview-address")).toHaveTextContent(
      PARSED_TPUB.preview_address as string,
    );

    await user.type(screen.getByLabelText(/^name$/i), "Cold storage");
    await user.click(screen.getByRole("button", { name: /^add wallet$/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(await screen.findByText("0.00150000")).toBeInTheDocument();
  });

  it("rebuilds the descriptors through the core when the script type changes", async () => {
    const parseCalls: unknown[] = [];
    const addCalls: unknown[] = [];
    mockIPC((cmd, args) => {
      const payload = (args ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case "get_settings":
          return SETTINGS;
        case "list_wallets":
          return [];
        case "parse_input":
          parseCalls.push(payload.script);
          return payload.script === "taproot" ? PARSED_TPUB_TAPROOT : PARSED_TPUB;
        case "add_wallet":
          addCalls.push(payload.parsed);
          return WALLET;
        case "set_app_pref":
        case "sync_wallet":
          return undefined;
        default:
          return undefined;
      }
    });
    renderApp();
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("button", { name: /add a wallet/i }))[0]);
    await user.type(screen.getByLabelText(/descriptor, extended public key/i), "tpubDDnGNapGEY6...");
    await user.click(screen.getByRole("button", { name: /continue/i }));

    await screen.findByRole("combobox", { name: "Script type" });
    await choose(user, "Script type", "Taproot");
    // The core answered with new descriptors and a new first address.
    await waitFor(() => {
      expect(screen.getByTestId("preview-address")).toHaveTextContent(
        PARSED_TPUB_TAPROOT.preview_address as string,
      );
    });
    expect(screen.getByRole("combobox", { name: "Script type" })).toHaveTextContent("Taproot");
    expect(screen.queryByText(/carries no script type/i)).not.toBeInTheDocument();
    expect(parseCalls).toEqual([null, "taproot"]);

    await user.type(screen.getByLabelText(/^name$/i), "Taproot cold");
    await user.click(screen.getByRole("button", { name: /^add wallet$/i }));
    await waitFor(() => expect(addCalls).toHaveLength(1));
    expect((addCalls[0] as ParsedInput).payload).toMatchObject({ script: "taproot" });
  });
});

describe("private material", () => {
  beforeEach(() => {
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_settings":
          return SETTINGS;
        case "list_wallets":
          return [];
        case "parse_input":
          return Promise.reject({
            kind: "private_material",
            message: "input contains private key material and was rejected",
          });
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
  });

  it("refuses a private key with a clear message", async () => {
    renderApp();
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("button", { name: /add a wallet/i }))[0]);
    await user.type(
      screen.getByLabelText(/descriptor, extended public key/i),
      "xprv9s21ZrQH143K...",
    );
    await user.click(screen.getByRole("button", { name: /continue/i }));
    expect(
      await screen.findByText(
        "This holds a private key, and Gerfaut only watches: nothing was saved. Bring the public descriptor or extended public key instead.",
      ),
    ).toBeInTheDocument();
  });
});
