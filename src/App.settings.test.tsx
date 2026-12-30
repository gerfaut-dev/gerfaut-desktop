import { QueryClient, onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PreferencesChange, PriceReading, Settings, WalletMeta } from "./lib/ipc";
import { useUi } from "./state/store";
import {
  LASTING_TROUBLE,
  PREFERENCES,
  PRICE_TABLE,
  QUIET_TROUBLE,
  fresh,
  kept,
} from "./test/fixtures";
import {
  choose,
  openSettings,
  PRICE_HISTORY,
  renderApp,
  resetApp,
  SETTINGS,
  sidebar,
  SNAPSHOT,
  TOR_STATUS,
  WALLET,
  walletIpc,
  withFiat,
} from "./test/app";

beforeEach(resetApp);

describe("display settings", () => {
  beforeEach(() => walletIpc());

  it("shows the fiat value next to the balance once enabled", async () => {
    // Only mainnet coins have a price.
    const wallet: WalletMeta = { ...WALLET, network: "mainnet" };
    walletIpc({
      get_settings: () => ({ ...SETTINGS, active_network: "mainnet" }),
      list_wallets: () => [wallet],
      wallet_snapshot: () => ({ ...SNAPSHOT, meta: wallet }),
    });
    renderApp();
    await screen.findByText("0.00150000");
    expect(
      screen.queryByText((text) => text.includes("€") && text.includes("150")),
    ).not.toBeInTheDocument();
    act(() => useUi.getState().setFiatEnabled(true));
    const matches = await screen.findAllByText(
      (text) => text.includes("€") && text.includes("150"),
    );
    expect(matches.length).toBeGreaterThanOrEqual(1);
  });

  /** One failed refresh used to drop the price everywhere and light a
      warning in the settings. The core now keeps the last quote and
      says nothing of a single failure, and neither do the screens: the
      amounts keep their value, the card its series, dated. */
  it("keeps every price through a failed refresh, and says nothing of it", async () => {
    const wallet: WalletMeta = { ...WALLET, network: "mainnet" };
    // Both a few minutes old: young enough to keep.
    const at = Math.floor(Date.now() / 1000) - 5 * 60;
    const quote = { rate: 100_000, currency: "eur", source: "mempool_space", at } as const;
    let reading: PriceReading = fresh(quote);
    let down = false;
    const later = at - PRICE_HISTORY.at;
    const series = {
      ...PRICE_HISTORY,
      points: PRICE_HISTORY.points.map((point) => ({ ...point, t: point.t + later })),
      at,
    };
    walletIpc({
      get_settings: () => ({
        ...SETTINGS,
        active_network: "mainnet",
        preferences: { ...PREFERENCES, fiat: true },
      }),
      list_wallets: () => [wallet],
      wallet_snapshot: () => ({ ...SNAPSHOT, meta: wallet }),
      fetch_price: () => reading,
      fetch_price_history: () =>
        down ? Promise.reject({ kind: "sync", message: "sync failed via price: http 503" }) : series,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp(client);
    const user = userEvent.setup();
    expect(await screen.findAllByText("€150.00")).toHaveLength(2);
    expect(await screen.findByText("+11.1%")).toBeInTheDocument();
    expect(screen.queryByText(/^Updated /)).not.toBeInTheDocument();

    reading = kept(quote, QUIET_TROUBLE);
    down = true;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["price"] });
      await client.refetchQueries({ queryKey: ["price-history"] });
    });
    // The window clock moves on every 30 s, so it may read up to one
    // beat behind: the price is four or five minutes old.
    expect(await screen.findByText(/^Updated [45] min ago$/)).toBeInTheDocument();
    expect(screen.getAllByText("€150.00")).toHaveLength(2);
    expect(screen.getByText("+11.1%")).toBeInTheDocument();
    expect(screen.queryByText("The price sources did not answer.")).not.toBeInTheDocument();

    await openSettings(user, "General");
    expect(await screen.findByText(/^1 BTC =/)).toBeInTheDocument();
    expect(screen.queryByText(/until one answers/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  /** Offline, TanStack holds a refresh back by default and the query
      stays a success with its old answer: hours later the amounts
      would still carry the price of the moment the link went. The
      price is a command to the core, asked anyway; what the core reads
      of the source is what the screens say. Here it has no quote left
      to keep. */
  it("asks the core while the machine is offline, and shows what it reads", async () => {
    const wallet: WalletMeta = { ...WALLET, network: "mainnet" };
    let reading: PriceReading = fresh({
      rate: 100_000,
      currency: "eur",
      source: "mempool_space",
      at: 1_755_000_000,
    });
    let down = false;
    const asked: string[] = [];
    const answer = <T,>(cmd: string, value: T) => {
      asked.push(cmd);
      return value;
    };
    walletIpc({
      get_settings: () => ({
        ...SETTINGS,
        active_network: "mainnet",
        preferences: { ...PREFERENCES, fiat: true },
      }),
      list_wallets: () => [wallet],
      wallet_snapshot: () => ({ ...SNAPSHOT, meta: wallet }),
      fetch_price: () => answer("fetch_price", reading),
      fetch_price_history: () =>
        answer(
          "fetch_price_history",
          down
            ? Promise.reject({ kind: "network", message: "no route to host" })
            : PRICE_HISTORY,
        ),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp(client);
    const user = userEvent.setup();
    expect(await screen.findAllByText("€150.00")).toHaveLength(2);
    expect(await screen.findByText("+11.1%")).toBeInTheDocument();

    try {
      down = true;
      reading = { state: "missing", trouble: LASTING_TROUBLE };
      asked.length = 0;
      onlineManager.setOnline(false);
      // Not awaited: a refresh held back offline never settles.
      act(() => {
        void client.refetchQueries({ queryKey: ["price"] });
        void client.refetchQueries({ queryKey: ["price-history"] });
      });
      await waitFor(() => expect(screen.queryByText("€150.00")).not.toBeInTheDocument());
      expect(await screen.findByText("The price sources did not answer.")).toBeInTheDocument();
      expect(screen.queryByText("+11.1%")).not.toBeInTheDocument();
      // Asked all the same: the core, not the webview, knows the network.
      expect(asked).toEqual(expect.arrayContaining(["fetch_price", "fetch_price_history"]));

      await openSettings(user, "General");
      expect(
        await screen.findByText(
          "The price sources are not answering. Amounts show without fiat until one answers.",
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
      expect(screen.queryByText(/^1 BTC =/)).not.toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("values a test network's wallet at zero, not at the price of bitcoin", async () => {
    // A signet coin is worth nothing: the balance and the latest
    // payment both read zero in the chosen currency.
    renderApp();
    await screen.findByText("0.00150000");
    act(() => useUi.getState().setFiatEnabled(true));
    expect(await screen.findAllByText("€0.00")).toHaveLength(2);
    expect(
      screen.queryByText((text) => text.includes("€") && text.includes("150")),
    ).not.toBeInTheDocument();
  });

  it("follows the unit setting everywhere, including the switcher", async () => {
    renderApp();
    await screen.findByText("0.00150000");
    act(() => useUi.getState().setUnit("sats"));
    expect(await screen.findAllByText(/150 000 sats/)).not.toHaveLength(0);
    expect(screen.queryByText("0.00150000")).not.toBeInTheDocument();
  });

  it("masks every amount from the sidebar eye toggle", async () => {
    withFiat();
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("0.00150000");
    await user.click(sidebar().getByRole("button", { name: /hide amounts/i }));
    expect(screen.queryByText("0.00150000")).not.toBeInTheDocument();
    expect(screen.getAllByText("•••••").length).toBeGreaterThanOrEqual(2);
    // The public BTC price is not a wallet amount: it stays visible;
    // the balance curve, which is one, goes away.
    expect(screen.getByText("+11.1%")).toBeInTheDocument();
    expect(screen.getByText(/amounts are hidden/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: /wallet balance over time/i }),
    ).not.toBeInTheDocument();
  });

  it("keeps the settings copy short and labels the themes with icons", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Settings" }));
    expect(await screen.findByText("Shows the fiat value next to every amount.")).toBeInTheDocument();
    expect(screen.queryByText(/expose this app's IP/)).not.toBeInTheDocument();
    for (const name of ["Light", "Dark", "System"]) {
      expect(screen.getByRole("radio", { name }).querySelector("svg")).not.toBeNull();
    }
    await openSettings(user, "Wallets");
    expect(
      screen.getByText(/How many unused addresses Gerfaut scans past the last used one\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/20 is the norm/)).not.toBeInTheDocument();
    // The backend form has one primary action, like every other form.
    await openSettings(user, "Network");
    expect(screen.getByRole("button", { name: "Save backend" })).toHaveClass("bg-primary");
  });

  it("names the public server that answers, or leaves it automatic", async () => {
    const setBackend = vi.fn();
    walletIpc({
      set_backend: (args) => {
        setBackend(args.config);
        return undefined;
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await openSettings(user, "Network");

    const select = await screen.findByRole("combobox", { name: "Public server" });
    expect(select).toHaveTextContent("Automatic");
    expect(
      screen.getByText(
        "Every public server is tried in turn until one answers. With Live watch on, syncs go first to the server it listens to.",
      ),
    ).toBeInTheDocument();
    // Every operator the core publishes, with its protocol on a second line.
    await user.click(select);
    const list = await screen.findByRole("listbox", { name: "Public server" });
    expect(within(list).getByRole("option", { name: /blockstream\.info Esplora/ })).toBeInTheDocument();
    expect(
      within(list).getByRole("option", { name: /mempool\.space:60602 Electrum/ }),
    ).toBeInTheDocument();
    await user.click(within(list).getByRole("option", { name: /^blockstream\.info/ }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(select).toHaveTextContent("blockstream.info");
    expect(screen.queryByText(/Every public server is tried/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save backend" }));
    await waitFor(() =>
      expect(setBackend).toHaveBeenCalledWith({
        type: "public_esplora",
        server: "blockstream.info",
      }),
    );

    // An Electrum server serves a single-address wallet as Esplora does:
    // nothing is said against choosing one.
    await choose(user, "Public server", "mempool.space:60602");
    expect(screen.queryByText(/Every public server is tried/)).not.toBeInTheDocument();
    expect(screen.queryByText(/single-address/)).not.toBeInTheDocument();

    // Back to automatic: the stored shape carries no operator.
    await choose(user, "Public server", "Automatic");
    await user.click(screen.getByRole("button", { name: "Save backend" }));
    await waitFor(() =>
      expect(setBackend).toHaveBeenLastCalledWith({ type: "public_esplora" }),
    );
  });

  it("offers every currency the core lists, and says who prices the one chosen", async () => {
    const changes: PreferencesChange[] = [];
    walletIpc({
      set_preferences: (args) => {
        const change = args.change as PreferencesChange;
        changes.push(change);
        return { ...PREFERENCES, ...change };
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Settings" }));

    const currency = await screen.findByRole("combobox", { name: "Fiat currency" });
    expect(
      screen.getByText("mempool.space, then mempool.emzy.de if it does not answer."),
    ).toBeInTheDocument();
    await user.click(currency);
    const list = await screen.findByRole("listbox", { name: "Fiat currency" });
    expect(within(list).getAllByRole("option")).toHaveLength(PRICE_TABLE.currencies.length);
    expect(within(list).getByRole("option", { name: /JPY Japanese yen/ })).toBeInTheDocument();
    await user.click(within(list).getByRole("option", { name: /NGN Nigerian naira/ }));

    // One no source quotes: who converts it is said too.
    expect(
      await screen.findByText(
        "mempool.space, then mempool.emzy.de if it does not answer. NGN is converted from US dollars at the daily rate from Frankfurter.",
      ),
    ).toBeInTheDocument();
    expect(changes).toEqual([{ fiat_currency: "ngn" }]);
  });

  /** Who prices the amounts is said in the settings, and nowhere on the
      wallet's screens. */
  it("names no price source on the wallet's screens", async () => {
    const wallet: WalletMeta = { ...WALLET, network: "mainnet" };
    walletIpc({
      get_settings: () => ({
        ...SETTINGS,
        active_network: "mainnet",
        preferences: { ...PREFERENCES, fiat: true },
      }),
      list_wallets: () => [wallet],
      wallet_snapshot: () => ({ ...SNAPSHOT, meta: wallet }),
      tx_detail: () => ({
        summary: SNAPSHOT.txs[0],
        inputs: [],
        outputs: [],
        vsize: 141,
        fee_rate_sat_vb: 1.5,
        extras: null,
        reused_addresses: [],
      }),
    });
    renderApp();
    const user = userEvent.setup();
    // The price of these screens comes from mempool.emzy.de.
    const named = () => screen.queryByText(/emzy|frankfurter|coingecko|powered by/i);
    expect(await screen.findByText("+11.1%")).toBeInTheDocument();
    expect(await screen.findAllByText("€150.00")).not.toHaveLength(0);
    expect(named()).not.toBeInTheDocument();
    for (const page of ["Transactions", "UTXOs", "Receive"]) {
      await user.click(sidebar().getByRole("button", { name: page }));
      expect(await screen.findAllByText("€150.00"), page).not.toHaveLength(0);
      expect(named(), page).not.toBeInTheDocument();
    }
    await user.click(sidebar().getByRole("button", { name: "Transactions" }));
    await user.click(screen.getAllByRole("button", { name: /Received|Sent/ })[0]);
    const dialog = await screen.findByRole("dialog", { name: "Transaction" });
    expect(await within(dialog).findAllByText(/€/)).not.toHaveLength(0);
    expect(named()).not.toBeInTheDocument();
  });

  it("saves the shared gap limit from settings", async () => {
    const setGapLimit = vi.fn();
    walletIpc({
      set_gap_limit: (args) => {
        setGapLimit(args.gapLimit);
        return undefined;
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await openSettings(user, "Wallets");
    const field = await screen.findByRole("textbox", { name: /gap limit/i });
    expect(field).toHaveValue("20");
    await user.clear(field);
    await user.type(field, "50");
    await user.tab();
    await waitFor(() => expect(setGapLimit).toHaveBeenCalledWith(50));
    // An out-of-range value is refused and the field snaps back.
    await user.clear(field);
    await user.type(field, "900");
    await user.tab();
    expect(setGapLimit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(field).toHaveValue("20"));
  });
});

describe("restoring a backup", () => {
  /** A desktop on mainnet restores the phone's backup, all signet: the
      workspace follows the wallets, and what the backup's settings put
      in place shows at once, not at the next launch. */
  it("lands the wallets of another network in sight, with the settings applied", async () => {
    let settings: Settings = { ...SETTINGS, active_network: "mainnet" };
    let wallets: WalletMeta[] = [];
    const calls: string[] = [];
    walletIpc({
      get_settings: () => settings,
      list_wallets: (args) =>
        wallets.filter((wallet) => args.network == null || wallet.network === args.network),
      pick_backup_file: () => ({ name: "phone.gerfaut", data: "R0ZCQUNLVVA=" }),
      preview_backup: () => ({
        created_at: 1_755_000_000,
        has_settings: true,
        wallets: [
          {
            index: 0,
            name: "Cold storage",
            network: "signet",
            kind: WALLET.kind,
            already_watched: false,
            refused: null,
          },
        ],
        backends: [{ network: "signet", backend: "node.example.org" }],
        electrum_hosts: [],
      }),
      import_backup: () => {
        calls.push("import_backup");
        wallets = [WALLET];
        settings = {
          ...settings,
          gap_limit: 50,
          backends: { signet: { type: "custom_electrum", url: "ssl://node.example.org:50002" } },
        };
        return { added: [WALLET], skipped: 0, settings_applied: true };
      },
      set_active_network: (args) => {
        calls.push("set_active_network");
        settings = { ...settings, active_network: args.network as Settings["active_network"] };
        return undefined;
      },
      // The sync that follows is still running: its own toast would
      // take the restore's place.
      sync_all: (args) => {
        calls.push(`sync_all ${String(args.network)}`);
        return new Promise(() => {});
      },
    });
    renderApp();
    const user = userEvent.setup();
    expect(await screen.findByText("No wallets watched yet")).toBeInTheDocument();

    await openSettings(user, "Backup & sync");
    await user.click(screen.getByRole("button", { name: "Restore…" }));
    await user.click(await screen.findByRole("button", { name: /open a file/i }));
    await user.type(await screen.findByLabelText("Password"), "correct horse");
    await user.click(screen.getByRole("button", { name: "Open backup" }));
    await user.click(await screen.findByRole("switch", { name: /apply node settings/i }));
    await user.click(screen.getByRole("button", { name: "Restore 1 wallet" }));

    expect(await screen.findByText("1 wallet restored · settings applied")).toBeInTheDocument();
    expect(calls.slice(0, 2)).toEqual(["import_backup", "set_active_network"]);
    // The first wallets of a fresh desktop also start the launch sync:
    // every sync goes to the network they are on.
    expect(calls.slice(2)).not.toHaveLength(0);
    expect(calls.slice(2).every((call) => call === "sync_all signet")).toBe(true);
    // The settings shown are the vault's, read again: the network the
    // wallets are on, and the backend and gap limit the backup brought.
    await openSettings(user, "Network");
    expect(await screen.findByRole("button", { name: /^Signet/, pressed: true })).toBeInTheDocument();
    expect(screen.getByLabelText("Host")).toHaveValue("node.example.org");
    await openSettings(user, "Wallets");
    expect(screen.getByLabelText("Gap limit")).toHaveValue("50");
    // And the wallet is in sight, not filed under a network nobody shows.
    await user.click(sidebar().getByRole("button", { name: "Overview" }));
    expect(await screen.findByRole("heading", { name: "Cold storage" })).toBeInTheDocument();
  });
});

describe("tor", () => {
  it("says which Tor a build carries, and refuses the one it does not", async () => {
    walletIpc({ tor_status: () => TOR_STATUS });
    renderApp();
    const user = userEvent.setup();
    // The sidebar only exists once the vault and its wallets are in.
    await screen.findByRole("navigation", { name: "Navigation" });
    await openSettings(user, "Network");

    // No built-in client here: the option is shown, not offered, and
    // the copy says why rather than failing later.
    expect(
      await screen.findByText(/this build has no tor of its own/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Built-in" })).toBeDisabled();
    // The address is configurable: a Tor Browser listens on 9150.
    expect(screen.getByLabelText(/socks address/i)).toBeInTheDocument();
  });

  it("stores the mode the user picks", async () => {
    let sent: unknown = null;
    walletIpc({
      tor_status: () => ({ ...TOR_STATUS, embedded_available: true }),
      set_tor_settings: (args) => {
        sent = args;
        return undefined;
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByRole("navigation", { name: "Navigation" });
    await openSettings(user, "Network");

    await user.click(await screen.findByRole("radio", { name: "Built-in" }));
    await waitFor(() => {
      expect(sent).not.toBeNull();
    });
    expect((sent as { settings: { mode: string } }).settings.mode).toBe("embedded");
  });

  it("reads the built-in Tor's start in steps of ten", async () => {
    walletIpc({
      tor_status: () => ({
        ...TOR_STATUS,
        embedded_available: true,
        running: true,
        bootstrap_percent: 35,
      }),
      // Still starting: the answer never comes within the test.
      tor_connect: () => new Promise(() => undefined),
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByRole("navigation", { name: "Navigation" });
    await openSettings(user, "Network");

    await user.click(await screen.findByRole("button", { name: "Test the connection" }));
    const line = await screen.findByText(/starting the built-in tor/i);
    expect(line).toHaveAttribute("role", "status");
    // Announced at a coarse step, English spacing, no per-second chatter.
    expect(line).toHaveTextContent(/Starting the built-in Tor… 30%$/);
    expect(line).not.toHaveTextContent("35");
  });
});
