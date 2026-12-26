import { QueryClient, onlineManager } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PreferencesChange, PriceReading, Settings, WalletMeta } from "./lib/ipc";
import { openLink } from "./lib/links";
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
  NO_REUSE,
  openSettings,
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
  withFiat,
} from "./test/app";

vi.mock("./lib/links", () => ({
  openLink: vi.fn(),
}));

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
    const quote = { rate: 100_000, currency: "eur", source: "mempool_space", at: 1_755_000_000 } as const;
    let reading: PriceReading = fresh(quote);
    let down = false;
    // A series the card got a few minutes ago: young enough to keep.
    const series = {
      ...PRICE_HISTORY,
      source: "mempool_space",
      at: Math.floor(Date.now() / 1000) - 5 * 60,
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
    // The series is asked once the table says which ranges the source
    // serves.
    expect(await screen.findByText("+11.1%")).toBeInTheDocument();
    expect(screen.queryByText(/^Updated /)).not.toBeInTheDocument();

    reading = kept(quote, QUIET_TROUBLE);
    down = true;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["price"] });
      await client.refetchQueries({ queryKey: ["price-history"] });
    });
    // The window clock moves on every 30 s, so it may read up to one
    // beat behind: the series is four or five minutes old.
    expect(await screen.findByText(/^Updated [45] min ago$/)).toBeInTheDocument();
    expect(screen.getAllByText("€150.00")).toHaveLength(2);
    expect(screen.getByText("+11.1%")).toBeInTheDocument();
    expect(screen.queryByText("The price source did not answer.")).not.toBeInTheDocument();

    await openSettings(user, "General");
    expect(await screen.findByText(/^1 BTC =/)).toBeInTheDocument();
    expect(screen.queryByText(/until it answers/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  /** Offline, TanStack holds a refresh back by default and the query
      stays a success with its old answer: hours later the amounts
      would still carry the price of the moment the link went. The
      price is a command to the core, asked anyway; what the core reads
      of the source is what the screens say. Here it has no quote left
      to keep, and the series before is older than it would keep one. */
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
            : { ...PRICE_HISTORY, source: "mempool_space" },
        ),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp(client);
    const user = userEvent.setup();
    expect(await screen.findAllByText("€150.00")).toHaveLength(2);
    // The series is asked once the table says which ranges the source
    // serves.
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
      expect(await screen.findByText("The price source did not answer.")).toBeInTheDocument();
      expect(screen.queryByText("+11.1%")).not.toBeInTheDocument();
      // Asked all the same: the core, not the webview, knows the network.
      expect(asked).toEqual(expect.arrayContaining(["fetch_price", "fetch_price_history"]));

      await openSettings(user, "General");
      expect(
        await screen.findByText(
          "mempool.space is not answering. Amounts show without fiat until it answers. You can also switch to CoinGecko.",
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
    expect(screen.getByText("Serves the fiat value and the overview price.")).toBeInTheDocument();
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

  it("offers every currency the core lists and keeps the source it answers", async () => {
    // The core keeps a currency with a source that quotes it: picking
    // one only CoinGecko publishes, with mempool.space on, answers
    // CoinGecko.
    let held = { ...PREFERENCES };
    const changes: PreferencesChange[] = [];
    walletIpc({
      set_preferences: (args) => {
        const change = args.change as PreferencesChange;
        changes.push(change);
        held = { ...held, ...change };
        if (held.fiat_currency === "inr") held = { ...held, price_source: "coingecko" };
        return held;
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Settings" }));

    const currency = await screen.findByRole("combobox", { name: "Fiat currency" });
    await user.click(currency);
    const list = await screen.findByRole("listbox", { name: "Fiat currency" });
    expect(within(list).getAllByRole("option")).toHaveLength(PRICE_TABLE.currencies.length);
    // The ones every source quotes come first, under their own group,
    // each with its plain name beside the code.
    expect(within(list).getByText("Every source")).toBeInTheDocument();
    expect(within(list).getByText("CoinGecko only")).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /JPY Japanese yen/ })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /NGN Nigerian naira/ })).toBeInTheDocument();

    // A shared currency leaves every source available, mempool.space
    // first, as the core lists them.
    await user.click(within(list).getByRole("option", { name: /^JPY/ }));
    await waitFor(() => expect(useUi.getState().fiatCurrency).toBe("jpy"));
    const sources = within(screen.getByRole("radiogroup", { name: "Price source" }));
    expect(sources.getAllByRole("radio").map((radio) => radio.textContent)).toEqual([
      "mempool.space",
      "CoinGecko",
    ]);
    expect(screen.getByRole("radio", { name: "mempool.space" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "CoinGecko" }));
    await waitFor(() => expect(useUi.getState().fiatSource).toBe("coingecko"));
    await user.click(screen.getByRole("radio", { name: "mempool.space" }));
    await waitFor(() => expect(useUi.getState().fiatSource).toBe("mempool_space"));

    await choose(user, "Fiat currency", "INR");
    await waitFor(() => expect(useUi.getState().fiatCurrency).toBe("inr"));
    // The screen takes the source the core kept, and asked for nothing
    // but the currency.
    expect(useUi.getState().fiatSource).toBe("coingecko");
    expect(changes).toEqual([
      { fiat_currency: "jpy" },
      { price_source: "coingecko" },
      { price_source: "mempool_space" },
      { fiat_currency: "inr" },
    ]);
    expect(screen.getByRole("radio", { name: "mempool.space" })).toBeDisabled();
    expect(
      screen.getByText("CoinGecko is the only source that quotes INR."),
    ).toBeInTheDocument();
  });

  /** CoinGecko's terms ask for its credit close to its data, as a
      link to its site. One mechanism for every screen: whatever shows
      a price or an amount it priced marks it, and one slot per layer,
      under the page or in a modal, shows the credit once. mempool.space
      asks for none. */
  describe("the price credit", () => {
    const wallet: WalletMeta = { ...WALLET, network: "mainnet" };
    const onMainnet = (
      preferences: Partial<Settings["preferences"]> = {},
      overrides: Record<string, (args: Record<string, unknown>) => unknown> = {},
    ) =>
      walletIpc({
        get_settings: () => ({
          ...SETTINGS,
          active_network: "mainnet",
          preferences: { ...PREFERENCES, fiat: true, ...preferences },
        }),
        list_wallets: () => [wallet],
        wallet_snapshot: () => ({ ...SNAPSHOT, meta: wallet }),
        ...overrides,
      });
    const credits = () => screen.queryAllByRole("button", { name: "Powered by CoinGecko" });

    it("shows once a screen, as a link, only for CoinGecko", async () => {
      onMainnet();
      renderApp();
      const user = userEvent.setup();
      expect(await screen.findByText("+11.1%")).toBeInTheDocument();
      expect(credits()).toHaveLength(0);

      await openSettings(user, "General");
      expect(await screen.findByText(/^1 BTC =/)).toBeInTheDocument();
      expect(credits()).toHaveLength(0);
      await user.click(screen.getByRole("radio", { name: "CoinGecko" }));
      await waitFor(() => expect(credits()).toHaveLength(1));
      // Under the page, after the rate it credits.
      expect(screen.getByText(/^1 BTC =/).compareDocumentPosition(credits()[0])).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );

      for (const page of ["Overview", "Transactions", "UTXOs", "Receive"]) {
        await user.click(sidebar().getByRole("button", { name: page }));
        await waitFor(() => expect(credits(), page).toHaveLength(1));
      }

      // The link opens in the browser, by the app's command and nothing else.
      await user.click(credits()[0]);
      expect(openLink).toHaveBeenLastCalledWith("https://www.coingecko.com");
    });

    it("stays in the modal over the page, never twice", async () => {
      onMainnet(
        { price_source: "coingecko" },
        {
          tx_detail: () => ({
            summary: SNAPSHOT.txs[0],
            inputs: [],
            outputs: [],
            vsize: 141,
            fee_rate_sat_vb: 1.5,
            extras: null,
            reused_addresses: [],
          }),
        },
      );
      renderApp();
      const user = userEvent.setup();
      await screen.findByRole("navigation", { name: "Navigation" });
      await user.click(sidebar().getByRole("button", { name: "Transactions" }));
      await waitFor(() => expect(credits()).toHaveLength(1));
      await user.click(screen.getAllByRole("button", { name: /Received|Sent/ })[0]);
      const dialog = await screen.findByRole("dialog", { name: "Transaction" });
      await waitFor(() => expect(within(dialog).getAllByRole("button", { name: "Powered by CoinGecko" })).toHaveLength(1));
      expect(credits()).toHaveLength(1);
    });

    it("credits no figure that is not on screen", async () => {
      // The series failed and the amounts are hidden: no price shows.
      onMainnet(
        { price_source: "coingecko", masked: true },
        { fetch_price_history: () => Promise.reject({ kind: "network", message: "timed out" }) },
      );
      renderApp();
      const user = userEvent.setup();
      expect(await screen.findByText("The price source did not answer.")).toBeInTheDocument();
      expect(credits()).toHaveLength(0);

      // Shown again, the amounts are credited.
      useUi.setState({ masked: false });
      await user.click(sidebar().getByRole("button", { name: "Overview" }));
      await waitFor(() => expect(credits()).toHaveLength(1));
    });

    it("credits nothing under a UTXO list that failed", async () => {
      onMainnet({ price_source: "coingecko" }, { utxos: () => Promise.reject({ kind: "sync", message: "no backend" }) });
      renderApp();
      const user = userEvent.setup();
      await screen.findByRole("navigation", { name: "Navigation" });
      await user.click(sidebar().getByRole("button", { name: "UTXOs" }));
      expect(await screen.findAllByText(/no backend/i)).not.toHaveLength(0);
      expect(credits()).toHaveLength(0);
    });

    it("credits a funded address only once it is unfolded", async () => {
      const row = (index: number, balance: number) => ({
        index,
        address: `bc1qaddress${index}`,
        used: balance > 0,
        balance_sats: balance,
      });
      onMainnet(
        { price_source: "coingecko" },
        {
          address_list: () => ({
            external: [0, 1, 2, 3, 4, 5].map((i) => row(i, 0)).concat(row(6, 150_000)),
            internal: [],
            truncated: false,
            reuse: NO_REUSE,
          }),
        },
      );
      renderApp();
      const user = userEvent.setup();
      await screen.findByRole("navigation", { name: "Navigation" });
      await user.click(sidebar().getByRole("button", { name: "Receive" }));
      await user.click(await screen.findByRole("button", { name: /Show all 7/ }));
      await waitFor(() => expect(credits()).toHaveLength(1));
      await user.click(screen.getByRole("button", { name: /Show less/ }));
      await waitFor(() => expect(credits()).toHaveLength(0));
    });

    it("credits the real price on a test network, not its zero", async () => {
      walletIpc({
        get_settings: () => ({
          ...SETTINGS,
          preferences: { ...PREFERENCES, fiat: true, price_source: "coingecko" },
        }),
      });
      renderApp();
      const user = userEvent.setup();
      // The price on the overview is the real one, credited.
      await waitFor(() => expect(credits()).toHaveLength(1));
      // A signet wallet's amounts are zero in euros: no price behind them.
      await user.click(sidebar().getByRole("button", { name: "Transactions" }));
      expect(await screen.findByText("€0.00")).toBeInTheDocument();
      expect(credits()).toHaveLength(0);
    });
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
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_settings":
          return SETTINGS;
        case "list_wallets":
          return [WALLET];
        case "tor_status":
          return TOR_STATUS;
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
        case "sync_all":
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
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
    mockIPC((cmd, args) => {
      switch (cmd) {
        case "get_settings":
          return SETTINGS;
        case "list_wallets":
          return [WALLET];
        case "tor_status":
          return { ...TOR_STATUS, embedded_available: true };
        case "set_tor_settings":
          sent = args;
          return undefined;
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
        case "sync_all":
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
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
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_settings":
          return SETTINGS;
        case "list_wallets":
          return [WALLET];
        case "tor_status":
          return {
            ...TOR_STATUS,
            embedded_available: true,
            running: true,
            bootstrap_percent: 35,
          };
        case "tor_connect":
          // Still starting: the answer never comes within the test.
          return new Promise(() => undefined);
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
        case "sync_all":
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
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
