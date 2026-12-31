import { emit } from "@tauri-apps/api/event";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BranchTone,
  PolicyKey,
  PolicySnapshot,
  PriceQuote,
  WalletMeta,
  WalletSnapshot,
} from "./lib/ipc";
import { useUi } from "./state/store";
import { fresh, LASTING_TROUBLE, LIVE_OFF } from "./test/fixtures";
import { line } from "./test/text";
import { sentence } from "./lib/sentence";
import {
  openSettings,
  POLICY_AT,
  PRICE_HISTORY,
  renderApp,
  resetApp,
  sidebar,
  SINGLE_KEY_POLICY,
  SNAPSHOT,
  WALLET,
  walletIpc,
  withFiat,
} from "./test/app";

vi.mock("./lib/links", () => ({
  openLink: vi.fn(),
}));

/** The price of bitcoin where the mocked series ends. */
const QUOTE: PriceQuote = {
  rate: 100_000,
  currency: "eur",
  source: "mempool_space",
  at: PRICE_HISTORY.at,
};

const KEY_A: PolicyKey = {
  id: "k0",
  label: "Key A",
  fingerprint: "3442193e",
  origin_path: null,
  key_short: "xpubA…aaaaaa",
};

const KEY_B: PolicyKey = {
  id: "k1",
  label: "Key B",
  fingerprint: "5c1bd648",
  origin_path: "m/48'/1'/0'/2'",
  key_short: "xpubB…bbbbbb",
};

const KEY_C: PolicyKey = {
  id: "k2",
  label: "Key C",
  fingerprint: "bd16bee5",
  origin_path: null,
  key_short: "xpubC…cccccc",
};

/** 42 480 blocks to go on the nearest coin: 295 days at ten minutes a block. */
const NEXT_COIN = {
  remaining_blocks: 42_480,
  remaining_seconds: 42_480 * 600,
  unlocks_at_unix: POLICY_AT + 42_480 * 600,
};

/** A Liana-style wallet: Key A any time, Key B after a year-long wait,
    the primary path first as the core lists it. */
const LIANA_POLICY: PolicySnapshot = {
  kind: "miniscript",
  script: "witness_script",
  descriptor: "wsh(or_d(pk(xpubA.../0/*),and_v(v:pkh(xpubB.../0/*),older(52560))))#cccccccc",
  policy: "or(pk(Key A),and(pk(Key B),older(52560)))",
  keys: [KEY_A, KEY_B],
  branches: [
    SINGLE_KEY_POLICY.branches[0],
    {
      id: "b1",
      role: "recovery",
      label: "Recovery",
      summary: "Key B, once a coin has waited 52,560 blocks",
      condition: {
        kind: "thresh",
        k: 2,
        n: 2,
        items: [
          { kind: "key", key_id: "k1" },
          { kind: "older", lock: { kind: "blocks", blocks: 52_560 } },
        ],
      },
      timelocks: [
        {
          lock: { kind: "relative", lock: { kind: "blocks", blocks: 52_560 } },
          required: true,
          state: { kind: "per_coin", unlocked: 1, waiting: 0, locked: 2, next: NEXT_COIN },
        },
      ],
      state: { kind: "per_coin", unlocked: 1, waiting: 0, locked: 2, next: NEXT_COIN },
      spendable_now: false,
      tone: "neutral",
      wait: { total_seconds: 52_560 * 600, restartable: true },
      coins: [],
    },
  ],
  tip_height: 200_000,
  computed_at: POLICY_AT,
  time_basis: "wall_clock",
  coins: 3,
  has_timelocks: true,
};

const MULTISIG_POLICY: PolicySnapshot = {
  kind: "multisig",
  script: "witness_script",
  descriptor: "wsh(sortedmulti(2,xpubA.../0/*,xpubB.../0/*,xpubC.../0/*))#dddddddd",
  policy: "thresh(2,pk(Key A),pk(Key B),pk(Key C))",
  keys: [KEY_A, KEY_B, KEY_C],
  branches: [
    {
      id: "b0",
      role: "primary",
      label: "Primary",
      summary: "Any 2 of 3 keys",
      condition: {
        kind: "thresh",
        k: 2,
        n: 3,
        items: [
          { kind: "key", key_id: "k0" },
          { kind: "key", key_id: "k1" },
          { kind: "key", key_id: "k2" },
        ],
      },
      timelocks: [],
      state: { kind: "spendable_now" },
      spendable_now: true,
      tone: "confirmed",
      wait: null,
      coins: [],
    },
  ],
  tip_height: 200_000,
  computed_at: POLICY_AT,
  time_basis: "wall_clock",
  coins: 0,
  has_timelocks: false,
};

/** `sortedmulti(1, A, B)`: one threshold to the core's kind, and one
    branch per key in its list, each a primary path of its own. */
const ANY_KEY_POLICY: PolicySnapshot = {
  ...MULTISIG_POLICY,
  descriptor: "wsh(sortedmulti(1,xpubA.../0/*,xpubB.../0/*))#eeeeeeee",
  policy: "or(pk(Key A),pk(Key B))",
  keys: [KEY_A, KEY_B],
  branches: [
    SINGLE_KEY_POLICY.branches[0],
    {
      id: "b1",
      role: "primary",
      label: "Primary B",
      summary: "Key B",
      condition: { kind: "key", key_id: "k1" },
      timelocks: [],
      state: { kind: "spendable_now" },
      spendable_now: true,
      tone: "confirmed",
      wait: null,
      coins: [],
    },
  ],
};

/** `sortedmulti(1, A, B, C)` as the core sends it now: one branch whose
    threshold is any one of three keys. */
const ANY_OF_THREE_POLICY: PolicySnapshot = {
  ...MULTISIG_POLICY,
  descriptor: "wsh(sortedmulti(1,xpubA.../0/*,xpubB.../0/*,xpubC.../0/*))#ffffffff",
  policy: "or(pk(Key A),pk(Key B),pk(Key C))",
  branches: [
    {
      id: "b0",
      role: "primary",
      label: "Primary",
      summary: "any of 3 keys",
      condition: {
        kind: "thresh",
        k: 1,
        n: 3,
        items: [
          { kind: "key", key_id: "k0" },
          { kind: "key", key_id: "k1" },
          { kind: "key", key_id: "k2" },
        ],
      },
      timelocks: [],
      state: { kind: "spendable_now" },
      spendable_now: true,
      tone: "confirmed",
      wait: null,
      coins: [],
    },
  ],
};

const ADDRESS_POLICY: PolicySnapshot = {
  kind: "address",
  script: "segwit",
  descriptor: "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx",
  policy: "address",
  keys: [],
  branches: [],
  tip_height: 200_000,
  computed_at: POLICY_AT,
  time_basis: "wall_clock",
  coins: 1,
  has_timelocks: false,
};

/** The height-locked wallet before its first sync: no tip, so the core
    reports the lock ahead with nothing left to say about it. */
function unsynced(): PolicySnapshot {
  const base = heightLocked(1_432);
  const unknown = { remaining_blocks: null, remaining_seconds: null, unlocks_at_unix: null };
  return {
    ...base,
    tip_height: null,
    branches: base.branches.map((branch) => ({
      ...branch,
      state: { kind: "locked", until: unknown },
      timelocks: branch.timelocks.map((timelock) => ({
        ...timelock,
        state: { kind: "locked", until: unknown },
      })),
    })),
  };
}

/** Key A behind an absolute time lock `seconds` ahead of the clock: a
    lock the chain judges by a median time that trails the clock. */
function timeLocked(seconds: number, tone: BranchTone): PolicySnapshot {
  const unix = POLICY_AT + seconds;
  const remaining = { remaining_blocks: null, remaining_seconds: seconds, unlocks_at_unix: unix };
  return {
    ...SINGLE_KEY_POLICY,
    kind: "miniscript",
    script: "witness_script",
    policy: `and(pk(Key A),after(${unix}))`,
    coins: 0,
    has_timelocks: true,
    branches: [
      {
        id: "b0",
        role: "primary",
        label: "Primary",
        summary: "Key A after 2025-08-22",
        condition: {
          kind: "thresh",
          k: 2,
          n: 2,
          items: [
            { kind: "key", key_id: "k0" },
            { kind: "after", lock: { kind: "time", unix } },
          ],
        },
        timelocks: [
          {
            lock: { kind: "absolute", lock: { kind: "time", unix } },
            required: true,
            state: { kind: "locked", until: remaining },
          },
        ],
        state: { kind: "locked", until: remaining },
        spendable_now: false,
        tone,
        wait: null,
        coins: [],
      },
    ],
  };
}

/** Key A behind an absolute height lock still `blocks` ahead of the tip:
    the only path, and it waits, in the tone the core gives it. */
function heightLocked(blocks: number, tone: BranchTone = "neutral"): PolicySnapshot {
  const height = 200_000 + blocks;
  const remaining = {
    remaining_blocks: blocks,
    remaining_seconds: blocks * 600,
    unlocks_at_unix: POLICY_AT + blocks * 600,
  };
  return {
    ...SINGLE_KEY_POLICY,
    kind: "miniscript",
    script: "witness_script",
    policy: `and(pk(Key A),after(${height}))`,
    coins: 0,
    has_timelocks: true,
    branches: [
      {
        id: "b0",
        role: "primary",
        label: "Primary",
        summary: `Key A after block ${height}`,
        condition: {
          kind: "thresh",
          k: 2,
          n: 2,
          items: [
            { kind: "key", key_id: "k0" },
            { kind: "after", lock: { kind: "height", height } },
          ],
        },
        timelocks: [
          {
            lock: { kind: "absolute", lock: { kind: "height", height } },
            required: true,
            state: { kind: "locked", until: remaining },
          },
        ],
        state: { kind: "locked", until: remaining },
        spendable_now: false,
        tone,
        wait: null,
        coins: [],
      },
    ],
  };
}

/** The live watch short of room: this wallet heard in part, another
    one not at all. */
const LIVE_SHORT = {
  ...LIVE_OFF,
  state: "connected",
  transport: "electrum",
  server: "electrum.example.org",
  watched_scripts: 2_000,
  pushed_scripts: 2_000,
  left_out_scripts: 1_240,
  left_out_wallets: 2,
  wallets: [
    { wallet_id: "w-1", coverage: "partial", watched_scripts: 200, left_out_scripts: 1_040 },
    { wallet_id: "w-2", coverage: "sync_only", watched_scripts: 0, left_out_scripts: 200 },
  ],
  left_out: {
    reason: "live_limit",
    limits: { per_wallet: 200, total: 2_000 },
    own_node: false,
    remedy: { type: "own_node", limits: { per_wallet: 20_000, total: 20_000 } },
  },
};

beforeEach(resetApp);

describe("overview", () => {
  beforeEach(() => walletIpc());

  it("renders the fixed dashboard: balance, counts, price, status, charts", async () => {
    renderApp();
    expect(await screen.findByText("0.00150000")).toBeInTheDocument();
    expect(screen.getByText("Total balance")).toBeInTheDocument();
    expect(screen.getByText("Bitcoin price")).toBeInTheDocument();
    expect(screen.getByText("Latest activity")).toBeInTheDocument();
    expect(screen.getByText("Received")).toBeInTheDocument();
    expect(screen.getByText("Balance history")).toBeInTheDocument();
    expect(screen.getByText("Watch status")).toBeInTheDocument();
    // Counts lead to their pages.
    expect(await screen.findByRole("button", { name: /1 UTXO/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /1 transaction/ })).toBeInTheDocument();
    // The freshness line lives in Watch status only, not under the title.
    expect(screen.queryByText(/synced .* mempool\.space/i)).not.toBeInTheDocument();
    expect(screen.getByText("Backend")).toBeInTheDocument();
    // Nothing to customize: the dashboard is fixed.
    expect(screen.queryByRole("button", { name: /customize/i })).not.toBeInTheDocument();
    // One unit only: no sats echo under the BTC figure.
    expect(screen.queryByText(/150 000 sats/)).not.toBeInTheDocument();
    // The fee card is gone: fees were never a watch-only question. Two
    // shortcuts into the settings hold its place.
    expect(screen.queryByText("Network fees")).not.toBeInTheDocument();
    expect(screen.getByText("Shortcuts")).toBeInTheDocument();
  });

  it("says nothing and asks nobody while fiat display is off", async () => {
    // A price request is a request to a third party, in the clear, at
    // the moment this machine opened a bitcoin wallet. Fiat is off by
    // default, and the card used to ask anyway.
    const seen: string[] = [];
    walletIpc({
      fetch_price_history: () => {
        seen.push("fetch_price_history");
        return PRICE_HISTORY;
      },
    });
    renderApp();

    expect(
      await screen.findByText("Turn on fiat value in Settings to see the price."),
    ).toBeInTheDocument();
    // No range to pick over a price nobody fetched.
    expect(screen.queryByRole("radio", { name: "1D" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Total balance")).toBeInTheDocument());
    expect(seen).toEqual([]);
  });

  it("shows the price with a signed change pill, no chart", async () => {
    withFiat();
    renderApp();
    // 90k -> 100k over the mocked series.
    expect(await screen.findByText("+11.1%")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /bitcoin price/i })).not.toBeInTheDocument();
    // The compact widget offers no Max range; mempool.space, the
    // default, serves the others.
    expect(screen.queryByRole("radio", { name: "Max" })).not.toBeInTheDocument();
    for (const range of ["1D", "1W", "1M", "1Y"]) {
      expect(screen.getByRole("radio", { name: range })).toBeInTheDocument();
    }
  });

  /** The series has a point an hour: its end is not the price the
      amounts beside it use. */
  it("shows the price the amounts use, not the end of the series", async () => {
    const newer = { ...QUOTE, rate: 99_000, at: PRICE_HISTORY.at + 1800 };
    withFiat({ fetch_price: () => fresh(newer) });
    renderApp();
    expect(await screen.findByText(/^€99\s000$/)).toBeInTheDocument();
    // 90k -> 99k.
    expect(await screen.findByText("+10.0%")).toBeInTheDocument();
  });

  it("keeps the price when its history does not come", async () => {
    withFiat({
      fetch_price: () => fresh(QUOTE),
      fetch_price_history: () =>
        Promise.reject({ kind: "sync", message: "sync failed via price: http 503" }),
    });
    renderApp();
    expect(await screen.findByText(/^€100\s000$/)).toBeInTheDocument();
    expect(screen.queryByText("The price sources did not answer.")).not.toBeInTheDocument();
    expect(screen.queryByText(/%$/)).not.toBeInTheDocument();
  });

  /** The end of a series is no price: it would stand there undated,
      beside amounts that have none. */
  it("shows no price when the amounts have none, and says what is missing", async () => {
    withFiat({
      fetch_price: () => ({
        state: "missing",
        trouble: { ...LASTING_TROUBLE, lacks: "exchange_rate" },
      }),
    });
    renderApp();
    expect(
      await screen.findByText("The exchange rate source did not answer."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^€100\s000$/)).not.toBeInTheDocument();
  });

  /** With an onion backend the core sends the price through Tor, and
      nothing at all while Tor cannot be had: the card says that, not
      that the source failed to answer. */
  it("says Tor is out of reach instead of blaming the price source", async () => {
    withFiat({
      fetch_price: () => ({ state: "missing", trouble: { ...LASTING_TROUBLE, kind: "tor" } }),
      fetch_price_history: () =>
        Promise.reject({ kind: "tor", message: "tor: no Tor proxy answers at 127.0.0.1:9050" }),
    });
    renderApp();
    expect(
      await screen.findByText("Tor is not available, so no price was asked."),
    ).toBeInTheDocument();
    expect(screen.queryByText("The price sources did not answer.")).not.toBeInTheDocument();
  });

  it("charts the wallet balance over its life", async () => {
    renderApp();
    expect(
      await screen.findByRole("img", { name: /wallet balance over time/i }),
    ).toBeInTheDocument();
  });

  it("states a failed sync on the dashboard instead of a silent figure", async () => {
    useUi.setState({ syncErrors: { [WALLET.id]: "mempool.space: connection timed out" } });
    renderApp();
    const page = within(await screen.findByRole("main"));
    expect(await page.findByText("Sync failed")).toBeInTheDocument();
    expect(screen.getByText("Sync failed: showing the last known balance.")).toBeInTheDocument();
    expect(screen.getByText("mempool.space: connection timed out.")).toBeInTheDocument();
  });

  it("shows why a sync failed under the status", async () => {
    const why = "sync failed via blockstream.info: timed out after 60 s";
    useUi.setState({ syncErrors: { [WALLET.id]: why } });
    renderApp();
    const page = within(await screen.findByRole("main"));
    expect(await page.findByText("Sync failed")).toBeInTheDocument();
    // The reason sits on the card, not behind a hover. It is clamped to
    // two lines, with the whole sentence kept in the tooltip.
    const detail = screen.getByText(sentence(why));
    expect(detail).toBeVisible();
    expect(detail).toHaveClass("line-clamp-2");
    expect(detail).toHaveAttribute("title", sentence(why));
    // Said once: the pill no longer carries the sentence as a label too.
    expect(screen.queryByLabelText(/^Sync failed:/)).not.toBeInTheDocument();
  });

  it("says nothing under a balance with nothing in flight", async () => {
    renderApp();
    expect(await screen.findByText("0.00150000")).toBeInTheDocument();
    // The normal state does not announce itself: no note, no clock.
    expect(screen.queryByText(/all funds confirmed/i)).not.toBeInTheDocument();
    expect(screen.queryByText("pending")).not.toBeInTheDocument();
  });

  it("shows what of the total is still out of a block, signed", async () => {
    walletIpc({
      wallet_snapshot: () => ({
        ...SNAPSHOT,
        balance: { ...SNAPSHOT.balance, total: 200_000, pending_net_sats: 50_000 },
      }),
    });
    renderApp();
    // The total already counts the arriving funds; the line under it
    // says how much of it is still waiting, in the unit of the total.
    expect(await screen.findByText("0.00200000")).toBeInTheDocument();
    expect(screen.getByText("+0.00050000 BTC")).toBeInTheDocument();
    expect(screen.getByText("pending")).toBeInTheDocument();
    expect(screen.queryByText(/includes pending/i)).not.toBeInTheDocument();
  });

  it("signs a spend the chain has not taken yet as a minus", async () => {
    walletIpc({
      wallet_snapshot: () => ({
        ...SNAPSHOT,
        balance: { ...SNAPSHOT.balance, total: 69_000, pending_net_sats: -31_000 },
      }),
    });
    renderApp();
    expect(await screen.findByText("-0.00031000 BTC")).toBeInTheDocument();
  });

  it("lets a sync failure outrank the pending line", async () => {
    useUi.setState({ syncErrors: { [WALLET.id]: "mempool.space: connection timed out" } });
    walletIpc({
      wallet_snapshot: () => ({
        ...SNAPSHOT,
        balance: { ...SNAPSHOT.balance, pending_net_sats: 50_000 },
      }),
    });
    renderApp();
    // A figure whose source is in doubt is not one to detail.
    expect(
      await screen.findByText("Sync failed: showing the last known balance."),
    ).toBeInTheDocument();
    expect(screen.queryByText("+0.00050000 BTC")).not.toBeInTheDocument();
  });

  it("never pretends a wallet that has not synced holds nothing", async () => {
    const unsynced: WalletMeta = { ...WALLET, last_sync: null };
    walletIpc({
      list_wallets: () => [unsynced],
      wallet_snapshot: () => ({ ...SNAPSHOT, meta: unsynced, txs: [] }),
    });
    renderApp();
    expect(await screen.findByText("Not synced yet.")).toBeInTheDocument();
  });

  /** A first sync still running has fetched nothing: a zero, a
      "never" and an empty list would be read as answers. */
  it("says a first sync runs, where it would say the wallet never synced", async () => {
    const unsynced: WalletMeta = { ...WALLET, last_sync: null };
    walletIpc(
      {
        list_wallets: () => [unsynced],
        wallet_snapshot: () => ({ ...SNAPSHOT, meta: unsynced, txs: [] }),
        wallet_sync_states: () => [],
      },
      { events: true },
    );
    renderApp();
    const page = within(await screen.findByRole("main"));
    expect(await page.findByText("Not synced yet.")).toBeInTheDocument();
    // Listening is asynchronous: give the listeners a turn.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    await act(() => emit("sync://state", { wallet_id: WALLET.id, state: "syncing" }));
    // The balance, the watch status and the activity; the curve says
    // what is being read.
    expect(await page.findAllByText("Syncing…")).toHaveLength(3);
    expect(page.getByText(/^Reading this wallet.s history/)).toBeInTheDocument();
    expect(page.queryByText("Not synced yet.")).not.toBeInTheDocument();
    expect(page.queryByText("never")).not.toBeInTheDocument();
    expect(page.queryByText(/No transactions yet/)).not.toBeInTheDocument();
    // No figure before an answer: a dash for the balance and the
    // counts, in the page and under the wallet's name in the rail.
    expect(page.getByRole("button", { name: /—\s*transactions/ })).toBeInTheDocument();
    expect(page.getByRole("button", { name: /—\s*UTXOs/ })).toBeInTheDocument();
    expect(page.queryByText(/BTC/)).not.toBeInTheDocument();
    const selector = screen.getByRole("button", { name: `Wallet: ${WALLET.name}` });
    expect(within(selector).getByText("—")).toBeInTheDocument();

    // The list waits too: an empty one would say the wallet has no history.
    await userEvent.setup().click(page.getByRole("button", { name: /—\s*transactions/ }));
    expect(await screen.findByRole("heading", { name: "Transactions" })).toBeInTheDocument();
    expect(screen.queryByText("No transactions yet")).not.toBeInTheDocument();
  });

  it("navigates from the count rows", async () => {
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /1 UTXO/ }));
    expect(await screen.findByRole("heading", { name: /utxos/i })).toBeInTheDocument();
  });

  it("opens the settings on the section a shortcut names", async () => {
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /backup & sync/i }));
    expect(await screen.findByRole("heading", { name: /settings/i })).toBeInTheDocument();
    expect(useUi.getState().settingsSection).toBe("backup");

    await user.click(sidebar().getByRole("button", { name: "Overview" }));
    // The row says where it leads, for a reader who cannot see the icon.
    await user.click(
      await screen.findByRole("button", { name: /manage wallets, rename, reorder, remove/i }),
    );
    expect(useUi.getState().view).toBe("settings");
    expect(useUi.getState().settingsSection).toBe("wallets");
  });

  it("says how much of the wallet the live watch hears, only while it is short of room", async () => {
    walletIpc({ live_status: () => ({ enabled: true, status: LIVE_SHORT }) });
    const first = renderApp();
    const status = within(await screen.findByRole("region", { name: "Watch status" }));
    expect(await status.findByText("Live watch")).toBeInTheDocument();
    expect(status.getByText("Partly live")).toBeInTheDocument();
    expect(status.getByText("1 040 addresses wait for the next sync.")).toBeInTheDocument();
    first.unmount();

    // Room for every address: every wallet is live, and nothing is said.
    walletIpc({
      live_status: () => ({
        enabled: true,
        status: {
          ...LIVE_SHORT,
          left_out_scripts: 0,
          left_out_wallets: 0,
          wallets: [{ wallet_id: "w-1", coverage: "live", watched_scripts: 36, left_out_scripts: 0 }],
          left_out: null,
        },
      }),
    });
    renderApp();
    const calm = within(await screen.findByRole("region", { name: "Watch status" }));
    await waitFor(() => expect(calm.getByText("Block")).toBeInTheDocument());
    expect(calm.queryByText("Live watch")).not.toBeInTheDocument();
    expect(calm.queryByText("Live")).not.toBeInTheDocument();
  });

  it("leads from the watch status to the node settings", async () => {
    renderApp();
    const user = userEvent.setup();
    const status = within(await screen.findByRole("region", { name: "Watch status" }));
    await user.click(status.getByRole("button", { name: "Node settings →" }));
    expect(useUi.getState().view).toBe("settings");
    expect(useUi.getState().settingsSection).toBe("network");
  });

  it("renames the wallet from its title", async () => {
    const renames: Record<string, unknown>[] = [];
    walletIpc({
      rename_wallet: (args) => {
        renames.push(args);
        return undefined;
      },
    });
    renderApp();
    const user = userEvent.setup();
    expect(await screen.findByRole("heading", { name: "Cold storage" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rename Cold storage" }));
    // The title becomes the field, prefilled and ready to overtype; the
    // page keeps its heading meanwhile.
    const field = screen.getByRole("textbox", { name: "Wallet name" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("Cold storage");
    expect(screen.getByRole("heading", { name: "Cold storage" })).toContainElement(field);
    await user.clear(field);
    await user.type(field, "  Vault {Enter}");
    await waitFor(() => expect(renames).toEqual([{ id: "w-1", name: "Vault" }]));
    // The accepted name shows at once, and the keyboard lands back on
    // the title it left.
    expect(await screen.findByRole("heading", { name: "Vault" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rename Vault" })).toHaveFocus();
  });

  it("writes nothing for an escaped, unchanged or empty name", async () => {
    const renames: Record<string, unknown>[] = [];
    walletIpc({
      rename_wallet: (args) => {
        renames.push(args);
        return undefined;
      },
    });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Rename Cold storage" }));
    await user.clear(screen.getByRole("textbox", { name: "Wallet name" }));
    await user.keyboard("Nope{Escape}");
    expect(screen.getByRole("heading", { name: "Cold storage" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Wallet name" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Rename Cold storage" }));
    expect(screen.getByRole("textbox", { name: "Wallet name" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("heading", { name: "Cold storage" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Rename Cold storage" }));
    await user.clear(screen.getByRole("textbox", { name: "Wallet name" }));
    await user.keyboard("   {Enter}");
    expect(screen.getByRole("heading", { name: "Cold storage" })).toBeInTheDocument();
    expect(renames).toEqual([]);
  });

  it("says under the title what the core refused, without red", async () => {
    walletIpc({
      rename_wallet: () => {
        throw { kind: "storage", message: "a wallet name cannot exceed 64 characters" };
      },
    });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Rename Cold storage" }));
    await user.clear(screen.getByRole("textbox", { name: "Wallet name" }));
    await user.keyboard("Too long{Enter}");
    const note = await screen.findByText("A wallet name cannot exceed 64 characters.");
    expect(note).toHaveClass("text-muted");
    expect(note).not.toHaveClass("text-alert");
    expect(screen.getByRole("heading", { name: "Cold storage" })).toBeInTheDocument();
  });

  it("rules the balance chart at round levels and calendar marks", async () => {
    // A life a hundred days long, so the axis reads in months whatever
    // the day the test runs on.
    const now = Math.floor(Date.now() / 1000);
    walletIpc({
      wallet_snapshot: () => ({
        ...SNAPSHOT,
        txs: [
          {
            ...SNAPSHOT.txs[0],
            status: { state: "confirmed", height: 199_990, timestamp: now - 100 * 86_400 },
          },
        ],
      }),
    });
    renderApp();
    expect(
      await screen.findByRole("img", { name: /wallet balance over time/i }),
    ).toBeInTheDocument();
    // 150 000 sats: the floor, then steps of 50 000 up to the total.
    expect(screen.getByText("0.0005 BTC")).toBeInTheDocument();
    expect(screen.getByText("0.001 BTC")).toBeInTheDocument();
    expect(screen.getByText("0.0015 BTC")).toBeInTheDocument();
    expect(screen.getAllByText(/^[A-Z][a-z]{2} \d{4}$/).length).toBeGreaterThanOrEqual(3);
  });
});

describe("the sync of each wallet", () => {
  const second: WalletMeta = { ...WALLET, id: "w-2", name: "Lightning float" };
  const snapshots: Record<string, WalletSnapshot> = {
    "w-1": SNAPSHOT,
    "w-2": { ...SNAPSHOT, meta: second, txs: [] },
  };

  /** A rescan of the second wallet that never ends, started from
      Settings › Wallets; then the first wallet's Transactions page. */
  async function rescanSecondThenOpenFirst() {
    walletIpc({
      list_wallets: () => [WALLET, second],
      wallet_snapshot: (args) => snapshots[String(args.id)],
      rescan_wallet: () => new Promise(() => {}),
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await openSettings(user, "Wallets");
    const row = (await screen.findByText("Lightning float")).closest<HTMLElement>(
      "[data-reorder-row]",
    )!;
    await user.click(within(row).getByRole("button", { name: "Rescan" }));
    expect(await within(row).findByRole("button", { name: "Rescanning…" })).toBeInTheDocument();
    await user.click(sidebar().getByRole("button", { name: "Transactions" }));
    await screen.findByRole("heading", { name: /transactions/i });
    return user;
  }

  it("does not say another wallet's sync is this wallet's", async () => {
    await rescanSecondThenOpenFirst();
    expect(useUi.getState().activeWalletId ?? WALLET.id).toBe(WALLET.id);
    // The page's own line, not the sidebar's, which owns every sync.
    const page = within(screen.getByRole("main"));
    expect(page.queryByText(line(/^Syncing…/))).not.toBeInTheDocument();
    expect(page.getByText(line(/^Synced .* · mempool\.space$/))).toBeInTheDocument();
  });

  /** The core says when any sync starts and ends, the live watch's
      among them: the page of that wallet says so, no other. */
  it("says a sync the core runs on the page of its wallet only", async () => {
    walletIpc(
      {
        list_wallets: () => [WALLET, second],
        wallet_snapshot: (args) => snapshots[String(args.id)],
        wallet_sync_states: () => [],
      },
      { events: true },
    );
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Transactions" }));
    await screen.findByRole("heading", { name: /transactions/i });
    // Listening is asynchronous: give the listeners a turn.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const page = within(screen.getByRole("main"));

    await act(() => emit("sync://state", { wallet_id: second.id, state: "syncing" }));
    expect(page.getByText(line(/^Synced .* · mempool\.space$/))).toBeInTheDocument();

    await act(() => emit("sync://state", { wallet_id: WALLET.id, state: "syncing" }));
    expect(await page.findByText(line(/^Syncing…/))).toBeInTheDocument();

    await act(() =>
      emit("sync://state", {
        wallet_id: WALLET.id,
        state: "failed",
        message: "sync failed via mempool.space: timed out",
        kind: "sync",
        at: 1_755_000_200,
      }),
    );
    expect(await page.findByText(line(/^Sync failed · showing data from/))).toBeInTheDocument();
  });

  /** A failure the core kept from an earlier run is said at the start,
      not hidden behind the last good sync. */
  it("still says a failed sync after a restart", async () => {
    walletIpc({
      wallet_sync_states: () => [
        {
          wallet_id: WALLET.id,
          state: "failed",
          message: "sync failed via mempool.space: timed out",
          kind: "sync",
          at: 1_755_000_200,
        },
      ],
    }, { events: true });
    renderApp();
    const page = within(await screen.findByRole("main"));
    expect(await page.findByText("Sync failed")).toBeInTheDocument();
    expect(screen.getByText("Sync failed: showing the last known balance.")).toBeInTheDocument();
    // And on every page, in the sidebar.
    expect(sidebar().getByText("Sync failed")).toBeInTheDocument();
  });
});

describe("policy page", () => {
  beforeEach(() => walletIpc());

  it("sums the policy up in the balance row and leads to the page", async () => {
    renderApp();
    const user = userEvent.setup();
    // The row reads like the counts above it, and says where it goes.
    const row = await screen.findByRole("button", { name: /^1 key, policy$/ });
    await user.click(row);
    const heading = await screen.findByRole("heading", { name: "Policy" });
    expect(screen.getByText("One key signs. Any coin is spendable now.")).toBeInTheDocument();
    expect(heading.parentElement).toHaveTextContent(/Cold storage · read at block 200.000/);
  });

  it("opens from the sidebar", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Policy" }));
    expect(await screen.findByRole("heading", { name: "Policy" })).toBeInTheDocument();
    expect(sidebar().getByRole("button", { name: "Policy" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("keeps a single key to the sentence, the key and the descriptor", async () => {
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /1 key/ }));
    await screen.findByText("One key signs. Any coin is spendable now.");
    // One key needs no card: the sentence already says it all.
    expect(screen.queryByRole("region", { name: /path$/ })).not.toBeInTheDocument();
    const keys = screen.getByRole("region", { name: "Keys" });
    expect(within(keys).getByText("Key A")).toBeInTheDocument();
    expect(within(keys).getByText("9a6a2580")).toBeInTheDocument();
    expect(within(keys).getByText("m/84'/1'/0'")).toBeInTheDocument();
    expect(within(keys).getByText("tpubDDnG…so9Kks")).toBeInTheDocument();
    // The descriptor is on the page but folded, its normalized policy under it.
    const details = screen.getByText("Descriptor").closest("details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(screen.getByText(SINGLE_KEY_POLICY.descriptor)).toBeInTheDocument();
    expect(screen.getByText("pk(Key A)")).toBeInTheDocument();
    expect(screen.queryByText(/opens once a block passes it/)).not.toBeInTheDocument();
  });

  it("reads a Liana-style wallet as two paths, the primary first", async () => {
    walletIpc({ wallet_policy: () => LIANA_POLICY });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Recovery in 295 days/ }));
    expect(
      await screen.findByText(
        "Key A signs. A recovery key can spend once a coin has waited about 1 year.",
      ),
    ).toBeInTheDocument();
    const cards = screen.getAllByRole("region", { name: /path$/ });
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual([
      "Primary path",
      "Recovery path",
    ]);
    const [primary, recovery] = cards;
    expect(within(primary).getByText("Spendable now")).toBeInTheDocument();
    expect(within(primary).getByText("3442193e")).toBeInTheDocument();
    // The recovery card: the condition in words, the key chip with its
    // fingerprint, the lock in blocks and time, the count of coins.
    expect(within(recovery).getByText(/^Key B and a wait of 52.560 blocks$/)).toBeInTheDocument();
    expect(within(recovery).getByText("5c1bd648")).toBeInTheDocument();
    expect(
      within(recovery).getByText(/^52.560 blocks after the coin arrives ≈ 1 year$/),
    ).toBeInTheDocument();
    // The pill keeps to the count; the wait is the countdown's.
    const pill = within(recovery).getByText("1 of 3 coins unlocked");
    expect(pill).not.toHaveTextContent(/next in|waiting/);
    expect(pill.querySelector("[data-glyph='clock']")).not.toBe(null);
    // No coin is a block from open: no line says one is.
    expect(within(recovery).queryByText(/waiting for a block/)).not.toBeInTheDocument();
    // Far off: neutral, not amber.
    expect(pill).toHaveAttribute("data-tone", "neutral");
    // The nearest coin has waited 10 080 of 52 560 blocks: a fifth of the
    // way, said in words too rather than read out as a bare percentage.
    const bar = within(recovery).getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "19");
    expect(bar).toHaveAttribute("aria-valuetext", "19% of the wait is over");
    expect(within(recovery).getByText("≈ 295 days left")).toBeInTheDocument();
    expect(within(recovery).getByText(/^42.480 blocks$/)).toBeInTheDocument();
    // Block locks need no such caveat.
    expect(screen.queryByText(/opens once a block passes it/)).not.toBeInTheDocument();
  });

  it("draws in amber a lock the core calls near", async () => {
    walletIpc({ wallet_policy: () => heightLocked(1_432, "pending") });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Spendable in 10 days/ }));
    expect(
      await screen.findByText(/^Key A signs after block 201.432, about 10 days from now\.$/),
    ).toBeInTheDocument();
    const soon = screen.getByText(/^In 1.432 blocks ≈ 10 days$/);
    expect(soon).toHaveAttribute("data-tone", "pending");
    expect(soon.querySelector("[data-glyph='clock']")).not.toBe(null);
    expect(screen.getByText(/^Block 201.432 ≈ in 10 days$/)).toBeInTheDocument();
    // An absolute lock has no start to measure from: no bar.
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("keeps a far lock neutral, in the same words", async () => {
    walletIpc({ wallet_policy: () => heightLocked(52_560) });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Spendable in 1 year/ }));
    const far = await screen.findByText(/^In 52.560 blocks ≈ 1 year$/);
    expect(far).toHaveAttribute("data-tone", "neutral");
    expect(far.querySelector("[data-glyph='clock']")).not.toBe(null);
  });

  it("says a block opens a time lock, and what it has left", async () => {
    walletIpc({ wallet_policy: () => timeLocked(10 * 86_400, "pending") });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Spendable in 10 days/ }));
    expect(
      await screen.findByText(/^Key A signs after \w{3} \d{2}, \d{4}, about 10 days from now\.$/),
    ).toBeInTheDocument();
    // The lock line dates the lock and says what is left, as a height lock does.
    expect(screen.getByText(/^After \w{3} \d{2}, \d{4} ≈ in 10 days$/)).toBeInTheDocument();
    // A lock set in time gets the caveat, once.
    expect(screen.getAllByText(/opens once a block passes it/)).toHaveLength(1);
  });

  it("says the wallet never synced rather than counting from block zero", async () => {
    walletIpc({ wallet_policy: () => unsynced() });
    renderApp();
    const user = userEvent.setup();
    // Nothing is known of the wait: the row keeps to the keys.
    await user.click(await screen.findByRole("button", { name: /^1 key, policy$/ }));
    const heading = await screen.findByRole("heading", { name: "Policy" });
    expect(heading.parentElement).toHaveTextContent(/Cold storage · not synced yet/);
    expect(heading.parentElement).not.toHaveTextContent(/read at block/);
    expect(screen.getByText(/^Key A signs after block 201.432\.$/)).toBeInTheDocument();
    const pill = screen.getByText("Locked");
    expect(pill).toHaveAttribute("data-tone", "neutral");
    expect(pill.querySelector("[data-glyph='clock']")).not.toBe(null);
    // The lock line names the block and nothing more: no estimate, no
    // countdown, and never a distance of zero blocks for an unknown one.
    expect(screen.getByText(/^Block 201.432$/)).toBeInTheDocument();
    expect(screen.queryByText(/≈/)).not.toBeInTheDocument();
    expect(screen.queryByText(/0 blocks/)).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("reads a one of three multisig the core keeps as one path", async () => {
    walletIpc({ wallet_policy: () => ANY_OF_THREE_POLICY });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Any of 3 keys, policy$/ }));
    expect(await screen.findByText("Any of 3 keys signs.")).toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: /path$/ })).toHaveLength(1);
    expect(screen.getByText("Key A, Key B or Key C")).toBeInTheDocument();
    expect(screen.getByText("Spendable now")).toHaveAttribute("data-tone", "confirmed");
  });

  it("shows a multisig as one open path", async () => {
    walletIpc({ wallet_policy: () => MULTISIG_POLICY });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /2 of 3 keys/ }));
    expect(await screen.findByText("2 of 3 keys sign.")).toBeInTheDocument();
    expect(screen.getByText("Any 2 of Key A, Key B, Key C")).toBeInTheDocument();
    const pill = screen.getByText("Spendable now");
    expect(pill).toHaveAttribute("data-tone", "confirmed");
    expect(pill.querySelector("[data-glyph='check']")).not.toBe(null);
    expect(screen.getByText("thresh(2,pk(Key A),pk(Key B),pk(Key C))")).toBeInTheDocument();
  });

  it("reads a one of two multisig as any key, across both of its paths", async () => {
    walletIpc({ wallet_policy: () => ANY_KEY_POLICY });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Any of 2 keys, policy$/ }));
    expect(await screen.findByText("Any of 2 keys signs.")).toBeInTheDocument();
    const cards = screen.getAllByRole("region", { name: /path$/ });
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual([
      "Primary path",
      "Primary B path",
    ]);
    expect(screen.getAllByText("Spendable now")).toHaveLength(2);
  });

  it("keeps an address wallet to a sentence and its address", async () => {
    walletIpc({ wallet_policy: () => ADDRESS_POLICY });
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /1 address/ }));
    expect(
      await screen.findByText("An address has no policy Gerfaut can read."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy address" })).toHaveAttribute(
      "title",
      ADDRESS_POLICY.descriptor,
    );
    expect(screen.queryByRole("region", { name: "Keys" })).not.toBeInTheDocument();
    expect(screen.queryByText("Descriptor")).not.toBeInTheDocument();
  });

  it("shows a quiet placeholder while the policy loads", async () => {
    walletIpc({ wallet_policy: () => new Promise(() => {}) });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    // Without a digest the row is only its name.
    await user.click(within(screen.getByRole("main")).getByRole("button", { name: /^Policy$/ }));
    expect(await screen.findByRole("status", { name: "Loading policy" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Policy" })).toBeInTheDocument();
  });

  it("states the core's message when the policy cannot be read", async () => {
    walletIpc({
      wallet_policy: () => {
        throw { kind: "descriptor", message: "the policy cannot be read: unknown fragment" };
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Policy" }));
    expect(
      await screen.findByText(/The policy cannot be read: unknown fragment\./),
    ).toBeInTheDocument();
    expect(screen.getByText("The policy could not be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    // The balance row keeps its plain name rather than a wrong digest.
    await user.click(sidebar().getByRole("button", { name: "Overview" }));
    const main = within(screen.getByRole("main"));
    expect(await main.findByRole("button", { name: /^Policy$/ })).toBeInTheDocument();
  });

  /** The descriptor lets anyone watch the wallet: it goes through the
      Rust side, out of the clipboard history and off the clipboard a
      minute later, and the toast says so. */
  it("copies the descriptor from its folded section, for a minute", async () => {
    const copied: unknown[] = [];
    walletIpc({
      wallet_policy: () => LIANA_POLICY,
      copy_sensitive: (args) => {
        copied.push(args.text);
        return 60;
      },
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Policy" }));
    await screen.findByText(/A recovery key can spend/);
    await user.click(screen.getByText("Descriptor"));
    await user.click(screen.getByRole("button", { name: "Copy descriptor" }));
    await waitFor(() => expect(copied).toEqual([LIANA_POLICY.descriptor]));
    expect(await screen.findByText("Copied for 1 minute")).toBeInTheDocument();
  });
});

describe("transaction detail", () => {
  beforeEach(() => {
    walletIpc({
      tx_detail: () => ({
        summary: SNAPSHOT.txs[0],
        inputs: [
          {
            address: "tb1qsource",
            value_sats: 150_210,
            is_mine: false,
            change: false,
            op_return: null,
          },
        ],
        outputs: [
          {
            address: "tb1qexample",
            value_sats: 150_000,
            is_mine: true,
            change: false,
            op_return: null,
          },
          {
            address: null,
            value_sats: 0,
            is_mine: false,
            change: false,
            op_return: { hex: "68656c6c6f", text: "hello", label: null },
          },
        ],
        vsize: 141,
        fee_rate_sat_vb: 1.5,
        reused_addresses: [],
        extras: {
          size_bytes: 215,
          vsize: 141,
          weight_wu: 561,
          version: 2,
          locktime: 0,
          rbf_signaled: true,
          segwit: true,
          taproot: false,
          is_coinbase: false,
          coinbase_pool: null,
          coinbase_height: null,
          coinbase_tag: null,
          sigops: 1,
          raw_hex: "02000000abcdef",
        },
      }),
    });
  });

  it("opens from the transactions page with the flow diagram", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Transactions" }));
    await user.click(await screen.findByText("Received"));
    expect(await screen.findByRole("dialog", { name: "Transaction" })).toBeInTheDocument();
    expect(screen.getAllByText("1.5 sat/vB").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("region", { name: "Transaction diagram" })).toBeInTheDocument();
    expect(screen.getByText("RBF")).toBeInTheDocument();
    expect(screen.getByText("SegWit")).toBeInTheDocument();
  });

  it("opens straight from the activity widget", async () => {
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByText("Received"));
    expect(await screen.findByRole("dialog", { name: "Transaction" })).toBeInTheDocument();
  });

  it("warns before opening an external explorer", async () => {
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByText("Received"));
    await user.click(
      await screen.findByRole("button", { name: /view on mempool\.space/i }),
    );
    expect(await screen.findByText(/third-party website/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(useUi.getState().explorerAck).toBe(false);
  });
});

describe("partial history", () => {
  const loadMore = vi.fn(() => 25);

  beforeEach(() => {
    loadMore.mockClear();
    walletIpc({
      wallet_snapshot: () => ({ ...SNAPSHOT, truncated: true }),
      load_more_history: () => loadMore(),
    });
  });

  it("offers to fetch older transactions instead of a dead end", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Transactions" }));
    const button = await screen.findByRole("button", { name: /load older transactions/i });
    expect(screen.getByText(/balance above already covers/i)).toBeInTheDocument();
    await user.click(button);
    await waitFor(() => expect(loadMore).toHaveBeenCalledTimes(1));
  });
});

describe("transaction status marker", () => {
  beforeEach(() => {
    walletIpc({
      wallet_snapshot: () => ({
        ...SNAPSHOT,
        txs: [
          ...SNAPSHOT.txs,
          {
            txid: "ef".repeat(32),
            net_sats: -20_000,
            fee_sats: 210,
            status: { state: "pending" as const },
            confirmations: 0,
          },
        ],
      }),
    });
  });

  it("tells the two states apart by shape, not by colour alone", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Transactions" }));
    const confirmed = (await screen.findAllByText("Confirmed"))[0];
    const pending = screen.getAllByText("Pending")[0];
    // A check and a clock: readable on a monochrome screenshot too.
    // The settled row keeps the check alone, its word beside it for a
    // screen reader; the pill is for the row that still waits.
    expect(confirmed.parentElement?.querySelector("[data-glyph='check']")).not.toBe(null);
    expect(confirmed.closest("[data-tone]")).toBe(null);
    expect(pending.querySelector("[data-glyph='clock']")).not.toBe(null);
    expect(pending).toHaveAttribute("data-tone", "pending");
    // The old colour-only dot is gone from both.
    expect(confirmed.querySelector(".bg-current")).toBe(null);
    expect(pending.querySelector(".bg-current")).toBe(null);
  });
});

describe("a page that could not be read", () => {
  it("says why and asks again, and the wallet comes back", async () => {
    let attempts = 0;
    walletIpc({
      // The startup sync, once over, reads the page again itself: held,
      // so the page stays the one the failure is said on.
      sync_all: () => new Promise(() => {}),
      wallet_snapshot: () => {
        attempts += 1;
        return attempts === 1
          ? Promise.reject({ kind: "vault", message: "the vault is busy" })
          : SNAPSHOT;
      },
    });
    renderApp();
    const user = userEvent.setup();

    const failure = await screen.findByRole("alert");
    expect(failure).toHaveTextContent("This wallet could not be loaded.");
    expect(failure).toHaveTextContent("The vault is busy.");
    await user.click(within(failure).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Bitcoin price")).toBeInTheDocument();
  });

  /** An empty table would say the wallet holds no coins. */
  it("never shows a failed list of UTXOs as an empty one", async () => {
    walletIpc({ utxos: () => Promise.reject({ kind: "vault", message: "the vault is busy" }) });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "UTXOs" }));

    expect(await screen.findByText("The UTXOs could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("No unspent outputs")).not.toBeInTheDocument();
  });
});

describe("the date of the last sync", () => {
  /** A wallet synced `minutes` ago by the real clock: these lines are
      dated by it. Half a minute more, so a line drawn by a clock that
      last beat a few seconds ago still reads the same minute. */
  function syncedAgo(minutes: number, base: WalletMeta = WALLET): WalletMeta {
    return {
      ...base,
      last_sync: { ...WALLET.last_sync!, at: Math.floor(Date.now() / 1000) - minutes * 60 - 30 },
    };
  }

  function withWallets(list: WalletMeta[], overrides: Parameters<typeof walletIpc>[0] = {}) {
    walletIpc({
      list_wallets: () => list,
      wallet_snapshot: (args) => {
        const meta = list.find((wallet) => wallet.id === args.id)!;
        return { ...SNAPSHOT, meta };
      },
      ...overrides,
    });
  }

  function syncLine() {
    return screen.getByRole("navigation", { name: "Navigation" }).querySelector<HTMLElement>(
      "[data-sync-line]",
    );
  }

  /** The startup sync has answered: the row is back to "Sync all". */
  async function synced() {
    const nav = within(await screen.findByRole("navigation", { name: "Navigation" }));
    expect(await nav.findByRole("button", { name: "Sync all" })).toBeEnabled();
  }

  /** The sidebar, once the shell is up. */
  async function rail() {
    return within(await screen.findByRole("navigation", { name: "Navigation" }));
  }

  const other: WalletMeta = { ...WALLET, id: "w-2", name: "Spending" };

  it("dates the wallets in the sidebar, quietly, and leaves the backend to the Overview", async () => {
    withWallets([syncedAgo(2)]);
    renderApp();
    await synced();
    expect(sidebar().getByText(line("Synced 2 min ago"))).toBeInTheDocument();
    expect(syncLine()).toHaveClass("text-muted");
    expect(syncLine()!.querySelector("[data-glyph]")).toBe(null);
    expect(sidebar().queryByText(/mempool\.space/)).not.toBeInTheDocument();
    // Text, not a second control.
    expect(within(syncLine()!).queryByRole("button")).not.toBeInTheDocument();
  });

  /** The page's own line announces a sync on Transactions and UTXOs:
      the sidebar's would say it twice, at every refresh. It is read
      where it stands, with its date. */
  it("keeps the sidebar's line out of what is announced", async () => {
    withWallets([syncedAgo(2)], { sync_all: () => new Promise(() => {}) });
    renderApp();
    expect(await (await rail()).findByRole("button", { name: "Syncing…" })).toBeInTheDocument();
    expect(syncLine()!.closest("[aria-live]")).toBe(null);
    expect(syncLine()!.querySelector("[aria-live]")).toBe(null);
    const date = sidebar().getByText("last sync 2 min ago");
    expect(date.closest("[aria-hidden='true']")).toBe(null);
  });

  /** Back after an hour: the sync ends before the figures it fetched
      are read back. Meanwhile the old date is on its way out, and is
      not said old for that moment. */
  it("does not flash amber between the end of a sync and the figures read back", async () => {
    const old = syncedAgo(60);
    const fresh = syncedAgo(0);
    let release: () => void = () => {};
    const back = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Read before the sync, the old date; after it, the new one, once
    // let through.
    let afterSync = false;
    walletIpc({
      sync_all: () => {
        afterSync = true;
        return { reports: [], failures: [] };
      },
      list_wallets: () => (afterSync ? back.then(() => [fresh]) : [old]),
      wallet_snapshot: () =>
        afterSync ? back.then(() => ({ ...SNAPSHOT, meta: fresh })) : { ...SNAPSHOT, meta: old },
    });
    renderApp();
    await synced();
    const status = within(screen.getByRole("region", { name: "Watch status" }));
    expect(sidebar().getByText(line("Synced 1 h ago"))).toBeInTheDocument();
    expect(syncLine()).toHaveClass("text-muted");
    expect(syncLine()!.querySelector("[data-glyph]")).toBe(null);
    expect(status.getByText("1 h ago").closest(".text-pending")).toBe(null);

    await act(async () => release());
    expect(await sidebar().findByText(line("Synced just now"))).toBeInTheDocument();
    expect(syncLine()).toHaveClass("text-muted");
  });

  it("dates the least fresh wallet, in amber behind a clock past half an hour", async () => {
    withWallets([syncedAgo(2), syncedAgo(45, other)]);
    renderApp();
    await synced();
    expect(sidebar().getByText(line("Synced 45 min ago"))).toBeInTheDocument();
    expect(syncLine()).toHaveClass("text-pending");
    expect(syncLine()!.querySelector("[data-glyph='clock-alert']")).not.toBe(null);
  });

  it("says a failure, and the date the figures on screen are from, not why", async () => {
    const why = "sync failed via mempool.space: timed out";
    useUi.setState({ syncErrors: { [other.id]: why } });
    withWallets([syncedAgo(4), syncedAgo(1, other)]);
    renderApp();
    await synced();
    expect(sidebar().getByText("Sync failed")).toBeInTheDocument();
    expect(sidebar().getByText("last sync 4 min ago")).toBeInTheDocument();
    expect(syncLine()).toHaveClass("text-pending");
    expect(syncLine()!.querySelector("[data-glyph='alert-triangle']")).not.toBe(null);
    expect(sidebar().queryByText(why)).not.toBeInTheDocument();
  });

  /** The failure the sync of every wallet hands back is on screen the
      moment it lands, a fresh date or not. */
  it("says at once a failure the sync of every wallet answers", async () => {
    withWallets([syncedAgo(2)], {
      sync_all: () => ({
        reports: [],
        failures: [{ wallet_id: WALLET.id, kind: "sync", message: "timed out" }],
      }),
    });
    renderApp();
    expect(await (await rail()).findByText("Sync failed")).toBeInTheDocument();
    const status = within(screen.getByRole("region", { name: "Watch status" }));
    expect(status.getByText("Sync failed")).toBeInTheDocument();
  });

  it("keeps the date before a sync that runs", async () => {
    withWallets([syncedAgo(4)], { sync_all: () => new Promise(() => {}) });
    renderApp();
    expect(await (await rail()).findByRole("button", { name: "Syncing…" })).toBeInTheDocument();
    expect(sidebar().getByText("last sync 4 min ago")).toBeInTheDocument();
    expect(syncLine()).toHaveClass("text-muted");
  });

  /** The button shows a turning icon alone, so the line says it: with no
      date it has not got, and never "Never synced". */
  it("says nothing more than a sync that runs before the first one answers", async () => {
    withWallets([{ ...WALLET, last_sync: null }], { sync_all: () => new Promise(() => {}) });
    renderApp();
    expect(await (await rail()).findByRole("button", { name: "Syncing…" })).toBeInTheDocument();
    expect(syncLine()).toHaveTextContent(/^Syncing…$/);
    expect(sidebar().queryByText("Never synced")).not.toBeInTheDocument();
  });

  it("says a network whose wallets never synced so", async () => {
    withWallets([{ ...WALLET, last_sync: null }]);
    renderApp();
    expect(await (await rail()).findByText("Never synced")).toBeInTheDocument();
  });

  it("has no line without a wallet", async () => {
    withWallets([]);
    renderApp();
    expect(await screen.findByText("No wallets watched yet")).toBeInTheDocument();
    expect(syncLine()).toBe(null);
  });

  describe("in the folded rail", () => {
    async function fold() {
      const user = userEvent.setup();
      await synced();
      await user.click(sidebar().getByRole("button", { name: "Collapse sidebar" }));
      // The words fade first; the folded rail is what comes after.
      await waitFor(() => expect(sidebar().queryByText("Overview")).not.toBeInTheDocument());
    }

    /** What the tooltip of the row says once the keyboard reaches it.
        jsdom has no focus-visible state: the test says it holds. */
    async function tipOf(row: HTMLElement) {
      const original = Element.prototype.matches;
      vi.spyOn(Element.prototype, "matches").mockImplementation(function (
        this: Element,
        selector,
      ) {
        return selector === ":focus-visible" ? this === row : original.call(this, selector);
      });
      fireEvent.focus(row);
      return (await screen.findByRole("tooltip")).textContent;
    }
    afterEach(() => vi.restoreAllMocks());

    /** In sight in the tooltip; to a screen reader, once: the row is
        named by its label and described by the line. */
    it("puts the date in the tooltip of the row", async () => {
      withWallets([syncedAgo(2)]);
      renderApp();
      await fold();
      const row = sidebar().getByRole("button", { name: "Sync all" });
      expect(await tipOf(row)).toBe("Sync all · Synced 2 min ago");
      expect(row).toHaveAccessibleDescription("Synced 2 min ago");
      expect(row.querySelector("[data-mark]")).toBe(null);
    });

    it("keeps an old sync in sight with a mark on the icon", async () => {
      withWallets([syncedAgo(45)]);
      renderApp();
      await fold();
      const row = sidebar().getByRole("button", { name: "Sync all" });
      expect(await tipOf(row)).toBe("Sync all · Synced 45 min ago");
      const mark = row.querySelector("[data-mark='stale']");
      expect(mark).toHaveClass("text-pending");
      expect(mark!.querySelector("[data-glyph='clock-alert']")).not.toBe(null);
    });

    it("keeps a failure in sight with a mark on the icon", async () => {
      useUi.setState({ syncErrors: { [WALLET.id]: "timed out" } });
      withWallets([syncedAgo(4)]);
      renderApp();
      await fold();
      const row = sidebar().getByRole("button", { name: "Sync all" });
      expect(await tipOf(row)).toBe("Sync all · Sync failed · last sync 4 min ago");
      expect(row.querySelector("[data-mark='failed'] [data-glyph='alert-triangle']")).not.toBe(null);
    });
  });

  describe("in Watch status", () => {
    it("dates a recent sync in the text colour", async () => {
      withWallets([syncedAgo(2)]);
      renderApp();
      const status = within(await screen.findByRole("region", { name: "Watch status" }));
      const value = status.getByText("2 min ago");
      expect(value.closest(".text-pending")).toBe(null);
    });

    it("says in amber behind a clock a sync half an hour old", async () => {
      withWallets([syncedAgo(45)]);
      renderApp();
      const status = within(await screen.findByRole("region", { name: "Watch status" }));
      await synced();
      const value = status.getByText("45 min ago").parentElement!;
      expect(value).toHaveClass("text-pending");
      expect(value.querySelector("[data-glyph='clock-alert']")).not.toBe(null);
    });

    /** The value of the "Last sync" row, read with its label. */
    async function lastSync() {
      const status = within(await screen.findByRole("region", { name: "Watch status" }));
      return status.getByText("Last sync").nextElementSibling as HTMLElement;
    }

    /** Read with its label, "Last sync: 4 min ago · Sync failed": the
        age is the last good sync's, before the failure, on the row
        itself, with the reason under it as before. */
    it("dates the last good sync before a failure, in the row", async () => {
      const why = "sync failed via mempool.space: timed out";
      useUi.setState({ syncErrors: { [WALLET.id]: why } });
      withWallets([syncedAgo(4)]);
      renderApp();
      const value = await lastSync();
      expect(value).toHaveTextContent(/^4 min ago · Sync failed$/);
      expect(within(value).getByText(/4 min ago/).closest(".text-pending")).toBe(null);
      const failed = within(value).getByText("Sync failed");
      expect(failed).toHaveClass("text-pending");
      expect(value.querySelector("[data-glyph='alert-triangle']")).not.toBe(null);
      const status = within(screen.getByRole("region", { name: "Watch status" }));
      expect(status.getByText(sentence(why))).toBeInTheDocument();
      expect(status.queryByText(/^Last synced/)).not.toBeInTheDocument();
    });

    it("says a failure alone when no sync ever got through", async () => {
      useUi.setState({ syncErrors: { [WALLET.id]: "timed out" } });
      withWallets([{ ...WALLET, last_sync: null }]);
      renderApp();
      const value = await lastSync();
      expect(value).toHaveTextContent(/^Sync failed$/);
      expect(value.querySelector("[data-glyph='alert-triangle']")).not.toBe(null);
    });
  });

  /** The startup sync and the refresh look in the same moment: one
      sync, not two. */
  it("syncs once at startup, however old the last sync", async () => {
    let syncs = 0;
    withWallets([syncedAgo(60)], {
      sync_all: () => {
        syncs += 1;
        return { reports: [], failures: [] };
      },
    });
    renderApp();
    await synced();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(syncs).toBe(1);
  });
});
