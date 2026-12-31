import { mockIPC } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MASKED, UNKNOWN } from "../lib/format";
import type { Network, PriceReading, Settings, TorActivity, TotalBalance } from "../lib/ipc";
import type { Freshness } from "../lib/syncState";
import { torLine } from "../lib/torLine";
import { useUi } from "../state/store";
import { SETTINGS, WALLET } from "../test/app";
import { PRICE_TABLE, fresh } from "../test/fixtures";
import { renderWithQuery } from "../test/render";
import { Sidebar } from "./Sidebar";
import { StatusLine, TorIcon } from "./SidebarStatus";

interface Core {
  total?: TotalBalance;
  tor?: TorActivity;
  price?: () => PriceReading | Promise<PriceReading>;
  network?: Network;
}

/** The rail's status, over a vault that answers what the test says. */
function mount(ui: React.ReactNode, { total, tor, price, network = "mainnet" }: Core) {
  mockIPC((cmd) => {
    switch (cmd) {
      case "total_balance":
        if (!total) throw new Error("no total");
        return total;
      case "tor_activity":
        return tor;
      case "timelock_alerts":
        return [];
      case "get_settings":
        return { ...SETTINGS, active_network: network } satisfies Settings;
      case "price_table":
        return PRICE_TABLE;
      case "fetch_price":
        return price?.();
      default:
        return undefined;
    }
  });
  return renderWithQuery(ui);
}

const total = (over: Partial<TotalBalance>): TotalBalance => ({
  network: "mainnet",
  total_sats: 150_000_000,
  wallets: 2,
  unsynced: 0,
  pending: null,
  ...over,
});

const PRICE = fresh({ rate: 100_000, currency: "eur", source: "mempool_emzy", at: 1_755_000_000 });

function rail({ wallets = 2, onLock }: { wallets?: number; onLock?: () => void } = {}) {
  return (
    <Sidebar
      wallets={Array.from({ length: wallets }, (_, index) => ({
        ...WALLET,
        id: `w-${index}`,
        name: `Wallet ${index}`,
      }))}
      activeWalletId="w-0"
      network="mainnet"
      syncing={false}
      walletsReading={false}
      onSyncAll={() => {}}
      onLock={onLock}
    />
  );
}

const card = () => document.querySelector<HTMLElement>("[data-all-wallets]");
const switcher = () => screen.getByRole("button", { name: /^Wallet: / });

/** jsdom has no focus-visible state: here the focus is always the
    keyboard's. */
function byKeyboard() {
  const original = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector) {
    return selector === ":focus-visible"
      ? this === document.activeElement
      : original.call(this, selector);
  });
}

/** What the tooltip of a control says once the keyboard reaches it. */
async function tipOf(control: HTMLElement) {
  act(() => control.focus());
  return (await screen.findByRole("tooltip")).textContent;
}

beforeEach(() => {
  act(() =>
    useUi.setState({
      masked: false,
      unit: "btc",
      fiatEnabled: false,
      fiatCurrency: "eur",
      sidebarCollapsed: false,
      view: "home",
      syncErrors: {},
    }),
  );
});
afterEach(() => vi.restoreAllMocks());

describe("the total of every wallet", () => {
  it("is absent without a wallet", () => {
    mount(rail({ wallets: 0 }), { total: total({}) });
    expect(card()).toBeNull();
  });

  /** The balance above it would be said twice. */
  it("is absent with one wallet, in the card and in the button's name", async () => {
    mount(rail({ wallets: 1 }), { total: total({ wallets: 1 }), tor: { state: "off" } });
    await screen.findByRole("button", { name: "Tor off" });
    expect(card()).toBeNull();
    expect(switcher()).toHaveAccessibleName("Wallet: Wallet 0");
  });

  /** Nothing in the rail has a value to show then: no request goes out. */
  it("asks no price for one wallet", async () => {
    act(() => useUi.setState({ fiatEnabled: true }));
    const price = vi.fn(() => PRICE);
    mount(rail({ wallets: 1 }), { total: total({ wallets: 1 }), tor: { state: "off" }, price });
    await screen.findByRole("button", { name: "Tor off" });
    expect(price).not.toHaveBeenCalled();
  });

  it("is the core's total with several wallets, and says which have not synced", async () => {
    mount(rail({ wallets: 4 }), { total: total({ wallets: 4, unsynced: 1 }) });
    const line = within(await waitFor(() => card()!));
    expect(await line.findByText("1.50000000 BTC")).toBeInTheDocument();
    expect(line.getByText("All wallets")).toBeInTheDocument();
    expect(line.getByText("1 wallet not synced yet")).toBeInTheDocument();
    // It belongs to the button that opens the list.
    expect(switcher()).toContainElement(card());
  });

  it("shows the dash while no wallet has synced, never the vault's zero", async () => {
    mount(rail(), { total: total({ total_sats: 0, unsynced: 2 }) });
    const line = within(await waitFor(() => card()!));
    expect(await line.findByText(UNKNOWN)).toBeInTheDocument();
    expect(line.queryByText(/0\.00000000/)).toBeNull();
  });

  it("is absent when the core gives no total", async () => {
    mount(rail(), { tor: { state: "off" } });
    await waitFor(() => expect(card()).toBeNull());
    expect(switcher()).toHaveAccessibleName("Wallet: Wallet 0");
  });

  it("carries its value, hidden line for line with the amounts", async () => {
    act(() => useUi.setState({ fiatEnabled: true }));
    mount(rail(), { total: total({}), price: () => PRICE });
    const line = within(await waitFor(() => card()!));
    expect(await line.findByText(/^€150.000\.00$/)).toBeInTheDocument();

    act(() => useUi.setState({ masked: true }));
    expect(line.getAllByText(MASKED)).toHaveLength(2);
    expect(card()).not.toHaveTextContent(/\d/);
    // Said in words: a screen reader would spell the dots.
    expect(switcher()).toHaveAccessibleName("Wallet: Wallet 0, all wallets hidden amount");
  });

  /** The pages under it must not jump when the price lands. */
  it("keeps the room of the value while the price is read, and gives it back without one", async () => {
    act(() => useUi.setState({ fiatEnabled: true }));
    let answer: (reading: PriceReading) => void = () => {};
    mount(rail(), {
      total: total({}),
      price: () => new Promise((resolve) => (answer = resolve)),
    });
    const line = within(await waitFor(() => card()!));
    const figure = (await line.findByText("1.50000000 BTC")).parentElement!;
    expect(figure.children).toHaveLength(2);
    expect(figure.children[1]).toHaveTextContent(/^\s*$/);

    await act(async () =>
      answer({ state: "missing", trouble: null } as unknown as PriceReading),
    );
    await waitFor(() => expect(figure.children).toHaveLength(1));
  });

  describe("in the folded rail", () => {
    beforeEach(() => act(() => useUi.setState({ sidebarCollapsed: true, fiatEnabled: true })));

    it("is in the tooltip and the name of the wallet button, and nowhere on the rail", async () => {
      byKeyboard();
      mount(rail(), { total: total({}), price: () => PRICE });
      await waitFor(() =>
        expect(switcher()).toHaveAccessibleName(
          /^Wallet: Wallet 0, all wallets 1\.50000000 BTC · €150.000\.00$/,
        ),
      );
      expect(card()!.closest(".invisible")).not.toBeNull();
      expect(await tipOf(switcher())).toMatch(
        /^Wallet 0 · All wallets 1\.50000000 BTC · €150.000\.00$/,
      );
    });

    it("heads the menu, which the open rail does not repeat", async () => {
      const user = userEvent.setup();
      mount(rail(), { total: total({}), price: () => PRICE });
      await waitFor(() => expect(switcher()).toHaveAccessibleName(/€150/));
      await user.click(switcher());
      const head = () => document.querySelector("[data-menu-total]");
      expect(head()).toHaveTextContent(/^All wallets1\.50000000 BTC€150.000\.00$/);

      // The rail unfolds: the menu goes first.
      await user.click(screen.getByRole("button", { name: "Expand sidebar" }));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await user.click(switcher());
      expect(screen.getByRole("menu", { name: "Wallets" })).toBeInTheDocument();
      expect(head()).toBeNull();
    });

    it("says nothing of it with one wallet", async () => {
      byKeyboard();
      mount(rail({ wallets: 1 }), { total: total({ wallets: 1 }), price: () => PRICE });
      expect(await tipOf(switcher())).toBe("Wallet 0");
    });
  });
});

const FRESH: Freshness = { state: "fresh", stamp: WALLET.last_sync! };
const FAILED: Freshness = { state: "failed", stamp: WALLET.last_sync! };

/** The line of the open rail, over a sync that stands as `sync` says. */
const status = (sync: Freshness | null = null, lines: string[] = []) => (
  <StatusLine fresh={sync} lines={lines} />
);

describe("what the rail says of Tor", () => {
  const states: [TorActivity, RegExp][] = [
    [{ state: "off" }, /reached directly/],
    [{ state: "standby" }, /next sync/],
    [{ state: "connecting", percent: 40 }, /wait for Tor/],
    [{ state: "connecting", percent: null }, /wait for Tor/],
    [{ state: "on", via: "embedded" }, /built-in Tor/],
    [{ state: "on", via: "system" }, /running on this computer/],
    [{ state: "failed", error: "no Tor proxy answers at 127.0.0.1:9050" }, /127\.0\.0\.1:9050/],
  ];
  for (const [activity, detail] of states) {
    const { label } = torLine(activity);
    it(`says "${label}" for ${JSON.stringify(activity)}`, async () => {
      mount(status(), { tor: activity });
      const row = await screen.findByRole("button", { name: label });
      expect(row).toHaveAccessibleDescription(detail);
    });
  }

  it("draws each state in a shape of its own, never in the chain's red", async () => {
    const shapes = new Set<string>();
    for (const [activity] of states) {
      const { unmount } = mount(status(), { tor: activity });
      const row = await screen.findByRole("button", { name: torLine(activity).label });
      const mark = row.querySelector("svg");
      const shape = [...(mark?.classList ?? [])].find((name) =>
        /^lucide-(?!icon)/.test(name),
      );
      if (shape) shapes.add(`${activity.state}:${shape}`);
      expect(row.outerHTML).not.toMatch(/\b(text|bg|border)-alert\b/);
      unmount();
    }
    // One shape per state, whatever the detail of the state.
    const byState = new Map([...shapes].map((s) => s.split(":") as [string, string]));
    expect(byState.size).toBe(5);
    expect(new Set(byState.values()).size).toBe(5);
  });

  it("gives the reason of a failure as a sentence, to the pointer and to the keyboard", async () => {
    byKeyboard();
    const tor: TorActivity = {
      state: "failed",
      error: "no Tor proxy answers at 127.0.0.1:9050",
    };
    const { label, detail } = torLine(tor);
    const { unmount } = mount(status(), { tor });
    const row = await screen.findByRole("button", { name: label });
    expect(row).toHaveAccessibleDescription(detail);
    expect(await tipOf(row)).toBe(detail);
    unmount();

    mount(<TorIcon />, { tor });
    const folded = await screen.findByRole("button", { name: label });
    expect(folded).toHaveAccessibleDescription(detail);
    expect(await tipOf(folded)).toBe(`${label}. ${detail}`);
  });

  it("keeps its name folded, and opens the Tor settings", async () => {
    const tor: TorActivity = { state: "on", via: "embedded" };
    mount(<TorIcon />, { tor });
    const row = await screen.findByRole("button", { name: torLine(tor).label });
    await userEvent.setup().click(row);
    expect(useUi.getState().view).toBe("settings");
    expect(useUi.getState().settingsSection).toBe("network");
  });
});

describe("the status line", () => {
  const ON: TorActivity = { state: "on", via: "embedded" };

  /** Side by side: Tor's button and the date under one parent, with a
      dot between them. */
  const oneLine = () => screen.queryByText("·") !== null;

  it("is one line while Tor and the sync are settled", async () => {
    for (const tor of [ON, { state: "off" } as const]) {
      const { unmount } = mount(status(FRESH, ["Synced 2 min ago"]), { tor });
      await screen.findByRole("button", { name: torLine(tor).label });
      expect(screen.getByText("Synced 2 min ago")).toBeInTheDocument();
      expect(oneLine()).toBe(true);
      unmount();
    }
  });

  it("gives each its own line when one is on its way or failed", async () => {
    const cases: [TorActivity, Freshness, string[]][] = [
      [{ state: "standby" }, FRESH, ["Synced 2 min ago"]],
      [{ state: "connecting", percent: 40 }, FRESH, ["Synced 2 min ago"]],
      [{ state: "failed", error: "no answer" }, FRESH, ["Synced 2 min ago"]],
      [ON, FAILED, ["Sync failed", "last sync 14 min ago"]],
      [ON, { state: "never" }, ["Never synced"]],
    ];
    for (const [tor, sync, lines] of cases) {
      const { unmount } = mount(status(sync, lines), { tor });
      await screen.findByRole("button", { name: torLine(tor).label });
      for (const line of lines) expect(screen.getByText(line)).toBeInTheDocument();
      expect(oneLine()).toBe(false);
      unmount();
    }
  });

  it("dates the wallets before Tor has answered, and guesses nothing of it", () => {
    mount(status(FRESH, ["Synced 2 min ago"]), {});
    expect(screen.getByText("Synced 2 min ago")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the actions", () => {
  const names = () =>
    screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"))
      .filter((name) => /^(Sync all|Hide amounts|Show amounts|Lock|Settings)$/.test(name ?? ""));

  it("stand in one order, with Lock only where a lock is set", () => {
    const first = mount(rail({ onLock: () => {} }), {});
    expect(names()).toEqual(["Sync all", "Hide amounts", "Lock", "Settings"]);
    first.unmount();
    mount(rail(), {});
    expect(names()).toEqual(["Sync all", "Hide amounts", "Settings"]);
  });

  it("name themselves to the eye too, open and folded, and Lock gives its keys", async () => {
    byKeyboard();
    const onLock = vi.fn();
    for (const collapsed of [false, true]) {
      act(() => useUi.setState({ sidebarCollapsed: collapsed }));
      const { unmount } = mount(rail({ onLock }), {});
      expect(await tipOf(screen.getByRole("button", { name: "Lock" }))).toBe("LockCtrl+L");
      unmount();
    }
    mount(rail({ onLock }), {});
    await userEvent.setup().click(screen.getByRole("button", { name: "Lock" }));
    expect(onLock).toHaveBeenCalledOnce();
  });

  it("toggle the amounts and say which way", async () => {
    mount(rail(), {});
    const user = userEvent.setup();
    const eye = screen.getByRole("button", { name: "Hide amounts", pressed: false });
    await user.click(eye);
    expect(screen.getByRole("button", { name: "Show amounts", pressed: true })).toBe(eye);
  });

  it("mark Settings while its page is open", () => {
    act(() => useUi.setState({ view: "settings" }));
    mount(rail(), {});
    expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
