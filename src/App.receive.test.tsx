import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AddressReuse, WalletMeta } from "./lib/ipc";
import { useUi } from "./state/store";
import {
  NO_REUSE,
  receiveEntries,
  renderApp,
  resetApp,
  SETTINGS,
  sidebar,
  SNAPSHOT,
  WALLET,
  walletIpc,
} from "./test/app";

vi.mock("./lib/links", () => ({
  openLink: vi.fn(),
}));

beforeEach(resetApp);

describe("receive page", () => {
  it("shows the QR, skips to the next address, and returns", async () => {
    walletIpc();
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));

    expect(await screen.findByText(/next unused address · index 0/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /enlarge the address qr code/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /next address/i }));
    expect(await screen.findByText(/unused address · index 1/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /first unused/i }));
    expect(await screen.findByText(/next unused address · index 0/i)).toBeInTheDocument();
  });

  it("copies the shown address with explicit feedback", async () => {
    walletIpc();
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    await screen.findByText(/next unused address/i);
    await user.click(screen.getByRole("button", { name: /copy address/i }));
    expect(await screen.findByRole("button", { name: /copied/i })).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toContain("tb1qexampleaddress0");
  });

  it("states the derivation path of the shown address", async () => {
    walletIpc();
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    expect(await screen.findByText("m/84'/1'/0'/0/0")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /next address/i }));
    expect(await screen.findByText("m/84'/1'/0'/0/1")).toBeInTheDocument();
  });

  it("warns beyond the gap limit", async () => {
    walletIpc();
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    await screen.findByText(/next unused address/i);
    for (let i = 0; i < 20; i += 1) {
      await user.click(screen.getByRole("button", { name: /next address/i }));
    }
    expect(await screen.findByText(/beyond the gap limit of 20/i)).toBeInTheDocument();
  });

  /** The core hands out a bounded list, and fewer addresses when it
      skips the paid ones: "Next address" stops on the last one instead
      of showing it again, and says why. */
  it("stops on the last upcoming address and says why", async () => {
    walletIpc({
      receive_addresses: (args) =>
        receiveEntries(Math.min(Number(args.lookahead ?? 0), 2)),
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    await screen.findByText(/next unused address · index 0/i);
    const next = () => screen.getByRole("button", { name: /next address/i });
    await user.click(next());
    await screen.findByText(/unused address · index 1/i);
    await user.click(next());
    expect(await screen.findByText(/unused address · index 2/i)).toBeInTheDocument();
    await waitFor(() => expect(next()).toBeDisabled());
    expect(
      screen.getByText("Gerfaut looks 200 unused addresses ahead and no further."),
    ).toBeInTheDocument();
  });

  /** A core that remembers what it revealed, as the vault does: each
      address the page shows is kept revealed with every one before it. */
  function revealingCore(lastRevealed: number) {
    let last = lastRevealed;
    const kept: number[] = [];
    // Lists read since the core kept the first address revealed.
    const reads = { afterReveal: 0 };
    return {
      kept,
      reads,
      handlers: {
        receive_addresses: (args: Record<string, unknown>) => {
          if (last >= 0) reads.afterReveal += 1;
          return receiveEntries(Number(args.lookahead ?? 0), last);
        },
        reveal_receive_address: (args: Record<string, unknown>) => {
          const index = Number(args.index);
          kept.push(index);
          last = Math.max(last, index);
          return null;
        },
      },
    };
  }

  async function openReceive() {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    await screen.findByText(/next unused address · index 0/i);
    return user;
  }

  const SHOWN_BEFORE = /This address may have been shown before/;

  /** Shown, an address counts as handed out: the core keeps it. The
      page revealing the address it shows is no reason to warn about it,
      even once the core says so. */
  it("keeps each shown address revealed, and says nothing of a first showing", async () => {
    const core = revealingCore(-1);
    walletIpc(core.handlers);
    const user = await openReceive();
    await waitFor(() => expect(core.kept).toContain(0));
    await waitFor(() => expect(core.reads.afterReveal).toBeGreaterThan(0));
    expect(screen.queryByText(SHOWN_BEFORE)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /new address/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /next address/i }));
    await screen.findByText(/unused address · index 1/i);
    await waitFor(() => expect(core.kept).toContain(1));
    expect(screen.queryByText(SHOWN_BEFORE)).not.toBeInTheDocument();
  });

  /** The vault remembers what an earlier run showed: after a restart,
      the page still offers the first unused address, and says it was
      shown. */
  it("offers the first unused address shown in an earlier run, and says so", async () => {
    walletIpc(revealingCore(0).handlers);
    await openReceive();
    expect(await screen.findByText(SHOWN_BEFORE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /new address/i })).toBeInTheDocument();
  });

  /** Seen with "Next address", or on an earlier visit to the page: it
      counts as shown, wherever the page showed it. */
  it("says so of an address seen earlier in the visit or on a visit before", async () => {
    walletIpc(revealingCore(-1).handlers);
    const user = await openReceive();
    await user.click(screen.getByRole("button", { name: /next address/i }));
    await screen.findByText(/unused address · index 1/i);
    await user.click(screen.getByRole("button", { name: /first unused/i }));
    await screen.findByText(/next unused address · index 0/i);
    expect(await screen.findByText(SHOWN_BEFORE)).toBeInTheDocument();

    await user.click(sidebar().getByRole("button", { name: "Overview" }));
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    await screen.findByText(/next unused address · index 0/i);
    expect(await screen.findByText(SHOWN_BEFORE)).toBeInTheDocument();
  });

  /** A failure stays where it is told, in the rail and on the page: a
      toast would leave, and cover the reason while it is there. */
  it("tells a sync that reached no wallet in place, never in a toast", async () => {
    const message = "Could not connect to the backend: connection timed out.";
    walletIpc({
      sync_all: () => ({
        reports: [],
        failures: [{ wallet_id: WALLET.id, message, kind: "network" }],
      }),
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    const sync = await sidebar().findByRole("button", { name: "Sync all" });
    await waitFor(() => expect(sync).toBeEnabled());
    await user.click(sync);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(sidebar().getByText("Sync failed")).toBeInTheDocument();
    expect(useUi.getState().toast).toBeNull();
  });

  /** A payment the core finds, even one still in the mempool, takes the
      address out of its list: the page moves on to the next one nobody
      paid, never shown, so with no note. */
  it("moves past the shown address once a payment reaches it", async () => {
    let paid = false;
    walletIpc({
      receive_addresses: (args) =>
        receiveEntries(Number(args.lookahead ?? 0) + 1).slice(paid ? 1 : 0),
    });
    const user = await openReceive();
    paid = true;
    const sync = await sidebar().findByRole("button", { name: "Sync all" });
    await waitFor(() => expect(sync).toBeEnabled());
    await user.click(sync);
    expect(await screen.findByText(/next unused address · index 1/i)).toBeInTheDocument();
    expect(screen.queryByText(SHOWN_BEFORE)).not.toBeInTheDocument();
  });

  /** The page starts at the oldest unused address, which an earlier
      visit may already have handed out: "New address" goes to the first
      one never shown, which needs no note and no other way out. */
  it("moves to the first address never shown", async () => {
    walletIpc(revealingCore(3).handlers);
    const user = await openReceive();

    await user.click(await screen.findByRole("button", { name: /new address/i }));
    expect(await screen.findByText(/unused address · index 4/i)).toBeInTheDocument();
    expect(screen.queryByText(SHOWN_BEFORE)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /new address/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /first unused/i }));
    expect(await screen.findByText(/next unused address · index 0/i)).toBeInTheDocument();
    expect(screen.getByText(SHOWN_BEFORE)).toBeInTheDocument();
  });

  /** An address looked at with "Next address" may have been copied and
      given: "New address" never offers it again. */
  it("never offers an address seen with Next address as new", async () => {
    const core = revealingCore(0);
    walletIpc(core.handlers);
    const user = await openReceive();
    await user.click(screen.getByRole("button", { name: /next address/i }));
    await screen.findByText(/unused address · index 1/i);
    await waitFor(() => expect(core.kept).toContain(1));
    await user.click(screen.getByRole("button", { name: /first unused/i }));
    await screen.findByText(/next unused address · index 0/i);

    await user.click(await screen.findByRole("button", { name: /new address/i }));
    expect(await screen.findByText(/unused address · index 2/i)).toBeInTheDocument();
  });

  /** Every address within reach was shown before: the page stays where
      it is rather than land on one already given, and says why. */
  it("stays and says so when every address within reach was shown", async () => {
    walletIpc(revealingCore(10_000).handlers);
    const user = await openReceive();
    await user.click(await screen.findByRole("button", { name: /new address/i }));
    expect(
      await screen.findByText(/Every address within 200 of the first unused one was shown before/),
    ).toBeInTheDocument();
    expect(screen.getByText(/next unused address · index 0/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /new address/i })).not.toBeInTheDocument();
  });

  /** The core has not kept it revealed, here because it failed: shown in
      this visit, the address is still never offered as new. */
  it("never offers an address shown in this visit, even when keeping it failed", async () => {
    const core = revealingCore(0);
    const tried: number[] = [];
    walletIpc({
      ...core.handlers,
      reveal_receive_address: (args: Record<string, unknown>) => {
        tried.push(Number(args.index));
        if (Number(args.index) === 1) throw new Error("the vault is busy");
        return core.handlers.reveal_receive_address(args);
      },
    });
    const user = await openReceive();
    await user.click(screen.getByRole("button", { name: /next address/i }));
    await screen.findByText(/unused address · index 1/i);
    await waitFor(() => expect(tried).toContain(1));
    await user.click(screen.getByRole("button", { name: /first unused/i }));
    await screen.findByText(/next unused address · index 0/i);

    await user.click(await screen.findByRole("button", { name: /new address/i }));
    expect(await screen.findByText(/unused address · index 2/i)).toBeInTheDocument();
  });

  /** A payment may free addresses within reach: once a sync has read the
      wallet again, "New address" comes back. */
  it("offers New address again after a sync", async () => {
    walletIpc(revealingCore(10_000).handlers);
    const user = await openReceive();
    await user.click(await screen.findByRole("button", { name: /new address/i }));
    await screen.findByText(/Every address within 200 of the first unused one/);

    const sync = await sidebar().findByRole("button", { name: "Sync all" });
    await waitFor(() => expect(sync).toBeEnabled());
    await user.click(sync);
    expect(await screen.findByRole("button", { name: /new address/i })).toBeInTheDocument();
    expect(screen.queryByText(/Every address within 200/)).not.toBeInTheDocument();
  });

  it("offers no next address for a descriptor that has only one", async () => {
    walletIpc({ receive_addresses: () => receiveEntries(0) });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    await screen.findByText(/next unused address · index 0/i);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /next address/i })).toBeDisabled(),
    );
    expect(
      screen.getByText("This descriptor has one address and no other to skip to."),
    ).toBeInTheDocument();
  });

  it("shows a single-address wallet without a skip control", async () => {
    const single: WalletMeta = {
      ...WALLET,
      id: "w-3",
      name: "Watched address",
      kind: { type: "single_address", address: "tb1qwatchedonly" },
    };
    walletIpc({
      list_wallets: () => [single],
      wallet_snapshot: () => ({ ...SNAPSHOT, meta: single }),
      receive_addresses: () => [
        { index: 0, address: "tb1qwatchedonly", used: true, derivation: null, revealed: true },
      ],
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    expect(await screen.findByText(/watched address/i, { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /next address/i })).not.toBeInTheDocument();
    // One address, nothing to filter: whatever the vault holds, no
    // switch, and the row stays.
    expect(screen.queryByRole("switch", { name: "Unused addresses only" })).not.toBeInTheDocument();
  });
});

describe("unused addresses only", () => {
  const UNUSED_ONLY = "receive.unused_only";

  async function openReceive() {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    await screen.findByRole("region", { name: "Change" });
    return user;
  }

  /** Off on a vault that never held it, the one every install from
      before the switch has: every address listed. On, only the fresh
      ones, and a card with none says why it is empty. The choice is
      written for the next launch, both ways. */
  it("starts off, then lists only fresh addresses and keeps the choice", async () => {
    const written: [string, string][] = [];
    walletIpc({
      set_app_pref: (args) => {
        written.push([String(args.key), String(args.value)]);
        return undefined;
      },
    });
    const user = await openReceive();
    const toggle = screen.getByRole("switch", { name: "Unused addresses only" });
    expect(toggle).not.toBeChecked();
    expect(screen.getAllByText("Used")).toHaveLength(2);
    expect(screen.getAllByText("Fresh")).toHaveLength(1);

    await user.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.queryByText("Used")).not.toBeInTheDocument();
    expect(screen.getAllByText("Fresh")).toHaveLength(1);
    const change = screen.getByRole("region", { name: "Change" });
    expect(within(change).getByText("Every address in this list has been used.")).toBeInTheDocument();
    expect(written).toContainEqual([UNUSED_ONLY, "1"]);

    // By the label too, and back to every address.
    await user.click(screen.getByText("Unused addresses only"));
    expect(toggle).not.toBeChecked();
    expect(screen.getAllByText("Used")).toHaveLength(2);
    expect(written.at(-1)).toEqual([UNUSED_ONLY, "0"]);
  });

  /** What an earlier run left on: the page opens filtered. */
  it("opens filtered when the vault holds it on", async () => {
    walletIpc({
      get_settings: () => ({ ...SETTINGS, app_prefs: { ...SETTINGS.app_prefs, [UNUSED_ONLY]: "1" } }),
    });
    await openReceive();
    expect(screen.getByRole("switch", { name: "Unused addresses only" })).toBeChecked();
    expect(screen.queryByText("Used")).not.toBeInTheDocument();
    expect(screen.getAllByText("Fresh")).toHaveLength(1);
  });

  /** The fold counts what the filter leaves, not what the card holds. */
  it("folds the fresh rows only", async () => {
    const row = (index: number, used: boolean) => ({
      index,
      address: `tb1qaddress${index}`,
      used,
      balance_sats: 0,
    });
    walletIpc({
      get_settings: () => ({ ...SETTINGS, app_prefs: { ...SETTINGS.app_prefs, [UNUSED_ONLY]: "1" } }),
      address_list: () => ({
        external: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => row(i, i < 2)),
        internal: [],
        truncated: false,
        reuse: NO_REUSE,
      }),
    });
    await openReceive();
    expect(screen.getByRole("button", { name: /Show all 6/ })).toHaveTextContent("(1 more)");
  });

  /** A capped keychain used up to the cap: the fresh ones may lie past
      it, so the card does not say every address was used. */
  it("says the first addresses were used when the list is capped", async () => {
    walletIpc({
      get_settings: () => ({ ...SETTINGS, app_prefs: { ...SETTINGS.app_prefs, [UNUSED_ONLY]: "1" } }),
      address_list: () => ({
        external: Array.from({ length: 200 }, (_, i) => ({
          index: i,
          address: `tb1qaddress${i}`,
          used: true,
          balance_sats: 0,
        })),
        internal: [{ index: 0, address: "tb1qchangezero", used: true, balance_sats: 0 }],
        truncated: true,
        reuse: NO_REUSE,
      }),
    });
    await openReceive();
    const external = screen.getByRole("region", { name: "External" });
    expect(within(external).getByText("The first 200 addresses have all been used.")).toBeInTheDocument();
    const change = screen.getByRole("region", { name: "Change" });
    expect(within(change).getByText("Every address in this list has been used.")).toBeInTheDocument();
  });
});

/** The addresses more than one transaction paid. The core says which
    they are; the page tells how many, and lists them alone. */
describe("reused addresses", () => {
  const UNUSED_ONLY = "receive.unused_only";

  const row = (index: number, reused: boolean, used = reused) => ({
    index,
    address: `tb1qaddress${index}`,
    used,
    balance_sats: 0,
    reused,
  });

  function withReuse(reuse: AddressReuse, overrides: Parameters<typeof walletIpc>[0] = {}) {
    walletIpc({
      address_list: () => ({
        external: [row(0, true), row(1, false, true), row(2, false)],
        internal: [row(9, false, true)],
        truncated: false,
        reuse,
      }),
      ...overrides,
    });
  }

  const TWO: AddressReuse = {
    kind: "addresses",
    count: 2,
    external: [row(0, true), row(431, true)],
    internal: [],
    truncated: false,
  };

  async function openReceive() {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    await screen.findByRole("region", { name: "External" });
    return user;
  }

  it("marks the address, and only that one", async () => {
    withReuse(TWO);
    await openReceive();
    const marks = screen.getAllByText("Reused");
    expect(marks).toHaveLength(1);
    expect(marks[0].closest("tr")).toHaveTextContent("tb1qaddress0");
    // A fact, not an alarm: neither the red of "Used" nor an amber.
    expect(marks[0].className).toContain("text-muted");
  });

  it("counts them once, lists them alone and comes back", async () => {
    withReuse(TWO);
    const user = await openReceive();
    expect(screen.getByText("2 addresses were used for more than one payment.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "External" })).not.toHaveTextContent("tb1qaddress431");

    await user.click(screen.getByRole("button", { name: "Show them" }));
    const external = screen.getByRole("region", { name: "External" });
    expect(within(external).getAllByRole("row")).toHaveLength(1 + 2);
    // One the audit list is too long to hold is here as well.
    expect(external).toHaveTextContent("tb1qaddress431");
    expect(within(external).getByText("2 reused")).toBeInTheDocument();
    const change = screen.getByRole("region", { name: "Change" });
    expect(within(change).getByText("No address in this list was reused.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back to the list" }));
    expect(within(screen.getByRole("region", { name: "External" })).getAllByRole("row")).toHaveLength(1 + 3);
  });

  it("says nothing when no address was reused", async () => {
    withReuse(NO_REUSE);
    await openReceive();
    expect(screen.queryByText(/more than one payment/)).not.toBeInTheDocument();
  });

  /** The two lists have nothing in common: one asked for, the other
      steps back, and what the person had set is not touched. */
  it("never lists the reused and the unused together", async () => {
    const written: unknown[] = [];
    withReuse(TWO, {
      get_settings: () => ({ ...SETTINGS, app_prefs: { ...SETTINGS.app_prefs, [UNUSED_ONLY]: "1" } }),
      set_app_pref: (args) => {
        written.push([args.key, args.value]);
      },
    });
    const user = await openReceive();
    const toggle = screen.getByRole("switch", { name: "Unused addresses only" });
    expect(toggle).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Show them" }));
    expect(toggle).not.toBeChecked();
    expect(screen.getAllByText("Reused")).toHaveLength(2);
    expect(written).toEqual([]);

    await user.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.queryByText("Reused")).not.toBeInTheDocument();
    expect(screen.getAllByText("Fresh")).toHaveLength(1);
  });

  it("does not list them alone again once none was left", async () => {
    let reuse: AddressReuse = TWO;
    withReuse(TWO, {
      address_list: () => ({
        external: [row(0, reuse === TWO), row(1, false, true), row(2, false)],
        internal: [],
        truncated: false,
        reuse,
      }),
    });
    const user = await openReceive();
    await user.click(screen.getByRole("button", { name: "Show them" }));

    // The second payment was replaced, then another one arrived.
    reuse = NO_REUSE;
    await user.click(screen.getByRole("button", { name: "Sync all" }));
    await waitFor(() => expect(screen.queryByText("Reused")).not.toBeInTheDocument());
    reuse = TWO;
    await user.click(screen.getByRole("button", { name: "Sync all" }));
    expect(await screen.findByRole("button", { name: "Show them" })).toBeInTheDocument();
    expect(screen.getAllByText("Fresh")).toHaveLength(1);
  });

  it("tells a wallet with one address so once, without a mark", async () => {
    walletIpc({
      address_list: () => ({
        external: [row(0, false, true)],
        internal: [],
        truncated: false,
        reuse: { kind: "one_address", payments: 1_204, partial: false },
      }),
    });
    await openReceive();
    expect(
      screen.getByText(/^1.204 transactions paid this address, and anyone who knows it can link them together\.$/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Reused")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Show them/ })).not.toBeInTheDocument();
  });

  it("says the count stops at the history loaded", async () => {
    withReuse({ kind: "one_address", payments: 12, partial: true });
    await openReceive();
    expect(screen.getByText(/^Of the transactions loaded so far, 12 paid this address/)).toBeInTheDocument();
  });

  it("says nothing of a single address one transaction paid", async () => {
    withReuse({ kind: "one_address", payments: 1, partial: false });
    await openReceive();
    expect(screen.queryByText(/paid this address/)).not.toBeInTheDocument();
  });
});

describe("receive page audit", () => {
  const manyExternal = Array.from({ length: 8 }, (_, index) => ({
    index,
    address: `tb1qexternal${index}`,
    used: index < 2,
    balance_sats: index === 1 ? 150_000 : 0,
  }));

  beforeEach(() =>
    walletIpc({
      address_list: () => ({
        external: manyExternal,
        internal: [{ index: 0, address: "tb1qchangezero", used: true, balance_sats: 0 }],
        truncated: false,
        reuse: NO_REUSE,
      }),
    }),
  );

  it("lists both keychains in their own cards, folded to five rows", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));

    const external = await screen.findByRole("region", { name: "External" });
    const change = screen.getByRole("region", { name: "Change" });
    // Two cards, two tables: never one list.
    expect(external.querySelector("table")).not.toBe(null);
    expect(change.querySelector("table")).not.toBe(null);
    expect(within(external).getAllByRole("row")).toHaveLength(1 + 5);
    expect(within(external).getByText(/^8 · 2 used$/)).toBeInTheDocument();

    await user.click(within(external).getByRole("button", { name: /show all 8/i }));
    expect(within(external).getAllByRole("row")).toHaveLength(1 + 8);
    await user.click(within(external).getByRole("button", { name: /show less/i }));
    expect(within(external).getAllByRole("row")).toHaveLength(1 + 5);
    // The change card is short: no fold control there.
    expect(within(change).queryByRole("button", { name: /show all/i })).not.toBeInTheDocument();

    // Used is Alerte, fresh is Glacier; neither is a bare word.
    const used = within(external).getAllByText("Used")[0];
    expect(used.className).toContain("text-alert");
    expect(used.className).toContain("rounded-full");
    const fresh = within(external).getAllByText("Fresh")[0];
    expect(fresh.className).toContain("text-primary");
    expect(fresh.className).toContain("rounded-full");
    expect(within(external).getByText("0.00150000 BTC")).toBeInTheDocument();
  });

  it("enlarges the QR code on demand", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    const small = await screen.findByRole("button", { name: /enlarge the address qr code/i });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(small);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("img", { name: "Address QR code" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
