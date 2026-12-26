import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type {
  LockVerdict,
  Settings,
  WalletMeta,
  WalletSnapshot,
  WatchLimitsChoice,
} from "./lib/ipc";
import { createAppClient } from "./state/client";
import { useBackendSave } from "./state/backendSave";
import { useLock } from "./state/lock";
import { useUi } from "./state/store";
import { coreCase } from "./test/core";
import { PREFERENCES, PRICE_TABLE } from "./test/fixtures";
import {
  FINGERPRINT,
  openSettings,
  PRICE_HISTORY,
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

/** jsdom lays nothing out: reorderable rows are declared 40px tall and
    48px apart, in the order they stand in the document. */
function mockRowGeometry() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const rows = [...document.querySelectorAll("[data-reorder-row]")];
    const index = rows.indexOf(this);
    const top = index === -1 ? 0 : index * 48;
    const bottom = index === -1 ? 0 : top + 40;
    return { top, bottom, height: bottom - top, left: 0, right: 0, width: 0, x: 0, y: top } as DOMRect;
  });
}

beforeEach(resetApp);

describe("empty workspace", () => {
  beforeEach(() => {
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_settings":
          return SETTINGS;
        case "list_wallets":
          return [];
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
  });

  it("shows the empty state and disables the wallet pages", async () => {
    renderApp();
    expect(await screen.findByText("No wallets watched yet")).toBeInTheDocument();
    // One action in the canvas, one in the sidebar switcher slot.
    expect(screen.getAllByRole("button", { name: /add a wallet/i })).toHaveLength(2);
    // The overview is the empty page itself: open, and marked so.
    const overview = sidebar().getByRole("button", { name: "Overview" });
    expect(overview).toBeEnabled();
    expect(overview).toHaveAttribute("aria-current", "page");
    for (const name of ["Transactions", "UTXOs", "Policy", "Receive", "Broadcast", "Export"]) {
      expect(sidebar().getByRole("button", { name })).toBeDisabled();
    }
    // Settings stays reachable without a wallet.
    expect(sidebar().getByRole("button", { name: "Settings" })).toBeEnabled();
  });

  /** A first launch often goes to Settings before adding a wallet: the
      overview brings it back to the empty page. */
  it("comes back from Settings to the empty page", async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("No wallets watched yet");
    await openSettings(user, "General");
    expect(screen.queryByText("No wallets watched yet")).not.toBeInTheDocument();
    const overview = sidebar().getByRole("button", { name: "Overview" });
    expect(overview).not.toHaveAttribute("aria-current");

    await user.click(overview);
    expect(await screen.findByText("No wallets watched yet")).toBeInTheDocument();
    expect(overview).toHaveAttribute("aria-current", "page");
    expect(sidebar().getByRole("button", { name: "Settings" })).not.toHaveAttribute("aria-current");
  });

  /** The first screen of an empty vault presents the app by name, once;
      a network that only lacks wallets keeps the watermark. */
  it("shows the lockup on an empty vault only", async () => {
    const first = renderApp();
    const main = () => within(screen.getByRole("main"));
    await screen.findByText("No wallets watched yet");
    await waitFor(() =>
      expect(main().getByRole("img", { name: "Gerfaut" })).toBeInTheDocument(),
    );
    first.unmount();

    mockIPC((cmd, args) => {
      switch (cmd) {
        case "get_settings":
          return SETTINGS;
        case "list_wallets":
          // A wallet on another network than the one shown.
          return (args as { network?: string }).network == null ? [WALLET] : [];
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
    renderApp();
    await screen.findByText("No wallets watched yet");
    expect(main().queryByRole("img", { name: "Gerfaut" })).not.toBeInTheDocument();
  });
});

describe("a vault that did not open", () => {
  /** A second Gerfaut on the same vault: the window says so and how to
      get out of it, and a retry once the other one is closed opens the
      app where it was. */
  it("says another Gerfaut holds the vault, and opens once it lets go", async () => {
    let held = true;
    mockIPC((cmd) => {
      switch (cmd) {
        case "startup_failure":
          return held
            ? {
                kind: "vault_in_use",
                message: "the vault is already open in another Gerfaut process",
              }
            : null;
        case "retry_open":
          held = false;
          return undefined;
        case "get_settings":
          if (held) throw "state not managed for field `state` on command `get_settings`";
          return SETTINGS;
        case "list_wallets":
          return [];
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
    renderApp();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Gerfaut is already open");
    expect(alert).toHaveTextContent("Switch to that window, or close it and try again.");
    // Never the screen of a broken vault.
    expect(screen.queryByText(/could not be opened/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No wallets watched yet")).toBeInTheDocument();
    expect(screen.queryByText("Gerfaut is already open")).not.toBeInTheDocument();
  });

  it("says why any other open failed, and keeps the retry", async () => {
    mockIPC((cmd) => {
      switch (cmd) {
        case "startup_failure":
          return { kind: "vault", message: "vault i/o error: access is denied" };
        case "retry_open":
          throw { kind: "vault", message: "vault i/o error: the disk is gone" };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
    renderApp();
    expect(await screen.findByText("The vault could not be opened")).toBeInTheDocument();
    expect(screen.getByText("Vault i/o error: access is denied.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    // The new reason takes the old one's place.
    expect(await screen.findByText("Vault i/o error: the disk is gone.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });
});

describe("navigation", () => {
  beforeEach(() => walletIpc());
  afterEach(() => vi.restoreAllMocks());

  it("moves between pages from the sidebar", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");

    await user.click(sidebar().getByRole("button", { name: "Transactions" }));
    expect(await screen.findByRole("heading", { name: /transactions/i })).toBeInTheDocument();
    expect(screen.getByText("Received")).toBeInTheDocument();

    await user.click(sidebar().getByRole("button", { name: "UTXOs" }));
    expect(await screen.findByRole("heading", { name: /utxos/i })).toBeInTheDocument();
    expect(screen.getByText("Outpoint")).toBeInTheDocument();

    await user.click(sidebar().getByRole("button", { name: "Receive" }));
    expect(await screen.findByRole("heading", { name: /receive/i })).toBeInTheDocument();
    expect(sidebar().queryByRole("button", { name: "Addresses" })).not.toBeInTheDocument();

    await user.click(sidebar().getByRole("button", { name: "Broadcast" }));
    expect(await screen.findByRole("heading", { name: /broadcast/i })).toBeInTheDocument();

    await user.click(sidebar().getByRole("button", { name: "Export" }));
    expect(await screen.findByRole("heading", { name: /export/i })).toBeInTheDocument();

    await user.click(sidebar().getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: /settings/i })).toBeInTheDocument();
  });

  it("collapses the sidebar to icons and back", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    expect(sidebar().getByText("Overview")).toBeInTheDocument();
    // The network badge sits in the bottom info area.
    expect(sidebar().getByText("Signet")).toBeInTheDocument();
    await user.click(sidebar().getByRole("button", { name: /collapse sidebar/i }));
    // Labels fade, then go; icon buttons stay reachable by name; the
    // network badge survives as its initial.
    await waitFor(() => expect(sidebar().queryByText("Overview")).not.toBeInTheDocument());
    expect(sidebar().getByRole("button", { name: "Overview" })).toBeInTheDocument();
    expect(sidebar().getByText("S")).toBeInTheDocument();
    await user.click(sidebar().getByRole("button", { name: /expand sidebar/i }));
    expect(sidebar().getByText("Overview")).toBeInTheDocument();
  });

  it("switches wallets from the dropdown, keeping the page", async () => {
    const second: WalletMeta = {
      ...WALLET,
      id: "w-2",
      name: "Lightning float",
      cached: { ...WALLET.cached, balance: { ...WALLET.cached.balance, total: 42_000 } },
    };
    const snapshots: Record<string, WalletSnapshot> = {
      "w-1": SNAPSHOT,
      "w-2": { ...SNAPSHOT, meta: second, txs: [] },
    };
    walletIpc({
      list_wallets: () => [WALLET, second],
      wallet_snapshot: (args) => snapshots[String(args.id)],
    });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");

    await user.click(sidebar().getByRole("button", { name: "Transactions" }));
    await screen.findByRole("heading", { name: /transactions/i });

    await user.click(sidebar().getByRole("button", { name: /wallet: cold storage/i }));
    await user.click(screen.getByRole("menuitemradio", { name: /lightning float/i }));
    // Same page, other wallet.
    expect(await screen.findByRole("heading", { name: /transactions/i })).toBeInTheDocument();
    expect(await screen.findByText("No transactions yet")).toBeInTheDocument();
    expect(useUi.getState().activeWalletId).toBe("w-2");
  });

  it("shows each wallet's own icon in the switcher, a drawn device like a Lucide symbol", async () => {
    const second: WalletMeta = {
      ...WALLET,
      id: "w-2",
      name: "Lightning float",
      icon: "swivel_key",
    };
    walletIpc({ list_wallets: () => [WALLET, second] });
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");

    const trigger = sidebar().getByRole("button", { name: /wallet: cold storage/i });
    const symbol = trigger.querySelector("[data-icon='wallet']");
    expect(symbol).not.toBeNull();
    await user.click(trigger);
    expect(
      screen.getByRole("menuitemradio", { name: /cold storage/i }).querySelector("[data-icon='wallet']"),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("menuitemradio", { name: /lightning float/i })
        .querySelector("[data-icon='swivel_key']"),
    ).not.toBeNull();

    await user.click(screen.getByRole("menuitemradio", { name: /lightning float/i }));
    const next = sidebar().getByRole("button", { name: /wallet: lightning float/i });
    const device = next.querySelector("[data-icon='swivel_key']");
    expect(next.querySelector("[data-icon='wallet']")).toBeNull();
    // Drawn with the same frame as the symbol it replaced: an svg of the
    // same size and stroke, hidden from screen readers like it.
    expect(device?.tagName.toLowerCase()).toBe("svg");
    for (const attribute of ["width", "height", "viewBox", "stroke", "stroke-width", "fill", "aria-hidden"]) {
      expect(device?.getAttribute(attribute), attribute).toBe(symbol?.getAttribute(attribute));
    }
  });

  it("reorders wallets by dragging them in the switcher", async () => {
    const second: WalletMeta = { ...WALLET, id: "w-2", name: "Lightning float", icon: "key" };
    const reordered: unknown[] = [];
    walletIpc({
      list_wallets: () => [WALLET, second],
      reorder_wallets: (args) => {
        reordered.push(args.ids);
        return undefined;
      },
    });
    mockRowGeometry();
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: /wallet: cold storage/i }));
    const menu = screen.getByRole("menu", { name: "Wallets" });
    const names = () =>
      within(menu)
        .getAllByRole("menuitemradio")
        .map((item) => within(item).getByText(/storage|float/).textContent);
    expect(names()).toEqual(["Cold storage", "Lightning float"]);

    // The grip is the pointer's handle only; the settings rows carry the
    // keyboard's.
    const grips = menu.querySelectorAll("[title='Drag to reorder']");
    expect(grips).toHaveLength(2);
    fireEvent.pointerDown(grips[0], { button: 0, clientY: 20 });
    fireEvent.pointerMove(grips[0], { clientY: 80 });
    fireEvent.pointerUp(grips[0]);
    // The menu shows the new order at once and stays open; the vault is
    // told the whole order.
    expect(names()).toEqual(["Lightning float", "Cold storage"]);
    expect(screen.getByRole("menu", { name: "Wallets" })).toBeInTheDocument();
    await waitFor(() => expect(reordered).toEqual([["w-2", "w-1"]]));
  });

  it("lets Escape put a dragged row back without closing the switcher", async () => {
    const second: WalletMeta = { ...WALLET, id: "w-2", name: "Lightning float", icon: "key" };
    const reordered: unknown[] = [];
    walletIpc({
      list_wallets: () => [WALLET, second],
      reorder_wallets: (args) => {
        reordered.push(args.ids);
        return undefined;
      },
    });
    mockRowGeometry();
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: /wallet: cold storage/i }));
    const menu = screen.getByRole("menu", { name: "Wallets" });
    const grips = menu.querySelectorAll("[title='Drag to reorder']");
    fireEvent.pointerDown(grips[0], { button: 0, clientY: 20 });
    fireEvent.pointerMove(grips[0], { clientY: 80 });
    // The first Escape is the drag's: the row goes back, the menu stays.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("menu", { name: "Wallets" })).toBeInTheDocument();
    fireEvent.pointerUp(grips[0]);
    expect(reordered).toEqual([]);
    // The next one is the menu's.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: "Wallets" })).not.toBeInTheDocument();
    expect(sidebar().getByRole("button", { name: /wallet: cold storage/i })).toHaveFocus();
  });

  it("opens Settings on the section asked for, and comes back to the last one", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");

    act(() => useUi.getState().openSettings("wallets"));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
    const nav = () => within(screen.getByRole("navigation", { name: "Settings sections" }));
    expect(nav().getByRole("button", { name: "Wallets" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("textbox", { name: /gap limit/i })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Display" })).not.toBeInTheDocument();

    // Leaving and coming back through the sidebar lands where one left off.
    await user.click(nav().getByRole("button", { name: "Network" }));
    await user.click(sidebar().getByRole("button", { name: "Overview" }));
    await screen.findByText("Bitcoin price");
    await user.click(sidebar().getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: "Network" })).toBeInTheDocument();
    expect(nav().getByRole("button", { name: "Network" })).toHaveAttribute("aria-current", "page");
  });

  // The canvas scrolls as one box for every page: a page reached from
  // another one starts at its top.
  it("opens every page at its top, whatever the last one was scrolled to", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    const canvas = document.querySelector<HTMLElement>("[data-canvas-scroll]")!;

    await openSettings(user, "Network");
    canvas.scrollTop = 900;
    await user.click(sidebar().getByRole("button", { name: "Overview" }));
    await screen.findByText("Bitcoin price");
    expect(canvas.scrollTop).toBe(0);

    canvas.scrollTop = 400;
    await user.click(sidebar().getByRole("button", { name: "Transactions" }));
    expect(await screen.findByRole("heading", { name: /transactions/i })).toBeInTheDocument();
    expect(canvas.scrollTop).toBe(0);

    canvas.scrollTop = 400;
    await user.click(sidebar().getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
    expect(canvas.scrollTop).toBe(0);
  });

  // A page's visually hidden labels are placed absolutely: positioned,
  // the canvas holds them and scrolls them with the page. Held by the
  // window instead, one below the fold gave the document room to
  // scroll, and opening a Settings section lifted the whole window.
  it("holds what a page places absolutely in the canvas, not the window", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByText("Bitcoin price");
    const canvas = document.querySelector<HTMLElement>("[data-canvas-scroll]")!;
    expect(canvas).toHaveClass("relative");

    await openSettings(user, "Network");
    const hidden = within(canvas).getByText("Chain data source");
    expect(hidden).toHaveClass("sr-only");
    // The box it is placed in, its nearest positioned ancestor, is the
    // canvas or lies inside it.
    let box = hidden.parentElement;
    while (box && !/\b(relative|absolute|fixed|sticky)\b/.test(box.className)) {
      box = box.parentElement;
    }
    expect(box !== null && canvas.contains(box)).toBe(true);
  });
});

describe("the app lock", () => {
  const LOCKED: Settings = {
    ...SETTINGS,
    app_lock: { kind: "pin", biometric: false },
  };

  beforeEach(() => {
    useLock.setState({ lock: null, locked: false, seen: false });
    document.documentElement.removeAttribute("data-theme");
  });

  afterEach(() => {
    useLock.setState({ lock: null, locked: false, seen: false });
    useUi.setState({ theme: "light" });
    document.documentElement.removeAttribute("data-theme");
  });

  function mockLocked(
    verdicts: LockVerdict[],
    prefs?: Record<string, string>,
    seen?: string[],
  ) {
    const settings = prefs ? { ...LOCKED, app_prefs: prefs } : LOCKED;
    let attempt = 0;
    mockIPC((cmd) => {
      seen?.push(cmd);
      switch (cmd) {
        case "lock_app":
          return undefined;
        case "get_settings":
          return settings;
        case "app_lock":
          return settings.app_lock;
        case "verify_app_lock":
          return verdicts[Math.min(attempt++, verdicts.length - 1)];
        case "list_wallets":
          return [WALLET];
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
  }

  it("opens locked, with nothing of a wallet behind it", async () => {
    mockLocked([{ unlocked: false, failures: 1, retry_after_secs: 0 }]);
    renderApp();

    expect(await screen.findByText("Locked")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Navigation" })).not.toBeInTheDocument();
    expect(screen.queryByText(WALLET.name)).not.toBeInTheDocument();
  });

  // A Save backend whose certificate question was still open when the
  // vault locked: nothing of it shows on the lock screen, and the
  // question comes back once the vault is open, rather than the choice
  // being dropped without a word.
  it("keeps a certificate question behind the lock, and asks it after the unlock", async () => {
    mockLocked([{ unlocked: true, failures: 0, retry_after_secs: 0 }]);
    useBackendSave.setState({
      ask: {
        network: "signet",
        url: "ssl://node.example.org:50002",
        config: { type: "custom_electrum", url: "ssl://node.example.org:50002" },
        report: {
          host: "node.example.org:50002",
          status: "unknown",
          fingerprint: FINGERPRINT,
          reason: "self-signed",
          subject: null,
          expires: null,
        },
      },
    });
    renderApp();
    const user = userEvent.setup();

    await screen.findByText("Locked");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText(/node\.example\.org/)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/No public authority vouches/)).toBeInTheDocument();
  });

  it("syncs nothing while the curtain is drawn", async () => {
    // A sync behind the lock screen posts a *new* notification naming
    // a wallet and an amount over it. Locking cannot take back the ones
    // the system already showed — that is what masking is for — but it
    // must not add to them. The refresh is not dropped, only held back.
    let syncs = 0;
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_settings":
          return LOCKED;
        case "app_lock":
          return LOCKED.app_lock;
        case "verify_app_lock":
          return { unlocked: true, failures: 0, retry_after_secs: 0 };
        case "list_wallets":
          return [WALLET];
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
          syncs += 1;
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
    renderApp();
    const user = userEvent.setup();

    await screen.findByText("Locked");
    expect(syncs).toBe(0);

    await user.type(screen.getByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findByRole("navigation", { name: "Navigation" });

    await waitFor(() => expect(syncs).toBe(1));
  });

  /** Behind the lock the vault answers the theme alone. After the
      unlock the whole set of preferences comes back slower than the
      wallet list: the shell waits for it, and the balances never show
      for a frame with "Hide amounts" on. */
  it("keeps the amounts hidden from the first frame after the unlock", async () => {
    let unlocked = false;
    const pending: (() => void)[] = [];
    const seen: string[] = [];
    const full: Settings = {
      ...LOCKED,
      app_prefs: {},
      preferences: { ...PREFERENCES, masked: true },
    };
    mockIPC((cmd) => {
      seen.push(cmd);
      switch (cmd) {
        case "get_settings":
          if (!unlocked) return { ...LOCKED, app_prefs: {} };
          return new Promise((resolve) => pending.push(() => resolve(full)));
        case "app_lock":
          return LOCKED.app_lock;
        case "verify_app_lock":
          unlocked = true;
          return { unlocked: true, failures: 0, retry_after_secs: 0 };
        case "list_wallets":
          return [WALLET];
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

    await user.type(await screen.findByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await waitFor(() => expect(seen).toContain("list_wallets"));
    await waitFor(() => expect(pending.length).toBeGreaterThan(0));
    expect(screen.queryByRole("navigation", { name: "Navigation" })).not.toBeInTheDocument();
    expect(screen.queryByText(/0\.00150000/)).not.toBeInTheDocument();

    act(() => pending.forEach((release) => release()));
    await screen.findByRole("navigation", { name: "Navigation" });
    expect(screen.queryByText(/0\.00150000/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/•••••/).length).toBeGreaterThan(0);
  });

  it("keeps the amounts hidden when the unlock happens offline", async () => {
    let unlocked = false;
    const shut: Settings = { ...LOCKED, app_prefs: { "onboarding.seen": "1" } };
    walletIpc({
      get_settings: () =>
        unlocked ? { ...shut, preferences: { ...PREFERENCES, masked: true } } : shut,
      app_lock: () => LOCKED.app_lock,
      verify_app_lock: () => {
        unlocked = true;
        return { unlocked: true, failures: 0, retry_after_secs: 0 };
      },
    });
    renderApp(createAppClient());
    const user = userEvent.setup();
    try {
      const pin = await screen.findByLabelText("PIN");
      act(() => onlineManager.setOnline(false));
      await user.type(pin, "1234");
      await user.click(screen.getByRole("button", { name: /unlock/i }));
      await screen.findByRole("navigation", { name: "Navigation" });
      expect((await screen.findAllByText(/•••••/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/0\.00150000/)).not.toBeInTheDocument();
    } finally {
      act(() => onlineManager.setOnline(true));
    }
  });

  it("says a wrong PIN plainly and stays", async () => {
    mockLocked([{ unlocked: false, failures: 1, retry_after_secs: 0 }]);
    renderApp();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("PIN"), "9999");
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    expect(await screen.findByText("Wrong PIN")).toBeInTheDocument();
    expect(screen.getByText("Locked")).toBeInTheDocument();
  });

  it("marks a refused PIN in Alerte until the next keystroke", async () => {
    mockLocked([{ unlocked: false, failures: 1, retry_after_secs: 0 }]);
    renderApp();
    const user = userEvent.setup();
    const field = await screen.findByLabelText("PIN");
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(field).toHaveClass("border-border");

    await user.type(field, "9999");
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    // Read out by the live line, which says it in Alerte, fading in on the spot.
    const status = screen.getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent("Wrong PIN"));
    expect(status).toHaveClass("text-alert");
    expect(within(status).getByText("Wrong PIN")).toHaveClass("animate-swap");
    // The field takes an Alerte edge, focused as it is.
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveClass("border-alert", "focus-visible:border-alert");
    expect(field).not.toHaveClass("border-border");

    // The next keystroke clears both.
    await user.keyboard("1");
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(field).toHaveClass("border-border");
    expect(field).not.toHaveClass("border-alert");
    expect(status.textContent).toBe("");
  });

  it("counts down the wait the core imposes, and refuses to try meanwhile", async () => {
    mockLocked([{ unlocked: false, failures: 3, retry_after_secs: 5 }]);
    renderApp();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("PIN"), "0000");
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Too many attempts. Try again in 5 s",
      );
    });
    expect(screen.getByRole("button", { name: /unlock/i })).toBeDisabled();
    expect(screen.getByLabelText("PIN")).toBeDisabled();
  });

  it("the right PIN opens the app", async () => {
    mockLocked([{ unlocked: true, failures: 0, retry_after_secs: 0 }]);
    renderApp();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    expect(
      await screen.findByRole("navigation", { name: "Navigation" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Locked")).not.toBeInTheDocument();
  });

  it("Ctrl+L draws the curtain again", async () => {
    mockLocked([{ unlocked: true, failures: 0, retry_after_secs: 0 }]);
    renderApp();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findByRole("navigation", { name: "Navigation" });

    await user.keyboard("{Control>}l{/Control}");

    expect(await screen.findByText("Locked")).toBeInTheDocument();
    expect(screen.queryByText(WALLET.name)).not.toBeInTheDocument();
  });

  it("decides the lock before a wallet or a theme reaches the screen", async () => {
    // The frame that matters is the one where the vault answers with
    // the wallet list already in hand — a refetch, a remount, a slow
    // keychain. Everything is ready to be drawn, and the lock and the
    // theme both live in the answer that has only just landed. Read
    // from an ordinary effect they arrive a frame late, and the
    // sidebar, the wallet names and the light ramp are drawn once
    // before the lock screen takes their place.
    mockLocked([{ unlocked: false, failures: 1, retry_after_secs: 0 }], {
      "onboarding.seen": "1",
      "desktop.theme": "dark",
    });

    // One observer for the document and the theme alike, so what it
    // collects comes back in the order the screen actually changed.
    const drawn: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          drawn.push(`theme:${document.documentElement.dataset.theme}`);
          continue;
        }
        for (const node of Array.from(record.addedNodes)) {
          const text = node.textContent ?? "";
          if (text.includes(WALLET.name)) drawn.push("wallet");
          else if (text.includes("Locked")) drawn.push("lock");
        }
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
      childList: true,
      subtree: true,
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(["wallets", "signet"], [WALLET]);
    try {
      render(
        <QueryClientProvider client={client}>
          <App />
        </QueryClientProvider>,
      );
      await screen.findByText("Locked");
    } finally {
      observer.disconnect();
    }

    expect(drawn).not.toContain("wallet");
    expect(drawn).toContain("lock");
    // And the theme is the first thing the vault's answer changes, so
    // no frame is ever painted on the wrong ramp.
    expect(drawn[0]).toBe("theme:dark");
  });

  it("asks the vault for nothing of a wallet while it is shut", async () => {
    // The lock screen used to be a curtain in front of a cache the
    // vault had already filled: the wallet list, its balances, its
    // descriptors. Behind the curtain nothing is asked for at all.
    const seen: string[] = [];
    mockLocked([{ unlocked: true, failures: 0, retry_after_secs: 0 }], undefined, seen);
    renderApp();
    const user = userEvent.setup();

    await screen.findByText("Locked");
    expect(seen).not.toContain("list_wallets");

    await user.type(screen.getByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findByRole("navigation", { name: "Navigation" });

    // And once a secret went through, the vault is read normally.
    expect(seen).toContain("list_wallets");
  });

  it("Ctrl+L shuts the vault and empties what it had answered", async () => {
    const seen: string[] = [];
    mockLocked([{ unlocked: true, failures: 0, retry_after_secs: 0 }], undefined, seen);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findByRole("navigation", { name: "Navigation" });
    expect(client.getQueryData(["wallets", "signet"])).toBeDefined();
    const limits = coreCase<WatchLimitsChoice>("WatchLimitsChoice", "current");
    client.setQueryData(["price-table"], PRICE_TABLE);
    client.setQueryData(["live-limits"], limits);

    await user.keyboard("{Control>}l{/Control}");
    await screen.findByText("Locked");

    // The Rust side is told, so the commands stop answering there too.
    await waitFor(() => expect(seen).toContain("lock_app"));
    // And what it had already answered is gone from the webview.
    expect(client.getQueryData(["wallets", "signet"])).toBeUndefined();
    expect(client.getQueryData(["snapshot", WALLET.id])).toBeUndefined();
    const kept = client.getQueryData<Settings>(["settings"]);
    expect(kept?.app_lock).toEqual(LOCKED.app_lock);
    expect(kept?.electrum_certs).toEqual({});
    // The constants of the build stay: the currency and source menus,
    // the ranges of the price card, come back with the screen.
    expect(client.getQueryData(["price-table"])).toEqual(PRICE_TABLE);
    expect(client.getQueryData(["live-limits"])).toEqual(limits);
  });

  it("Ctrl+L keeps the startup answer, so the lock screen comes straight up", async () => {
    let asked = 0;
    mockIPC((cmd) => {
      switch (cmd) {
        case "startup_failure":
          asked += 1;
          return null;
        case "lock_app":
        case "set_app_pref":
          return undefined;
        case "get_settings":
          return LOCKED;
        case "app_lock":
          return LOCKED.app_lock;
        case "verify_app_lock":
          return { unlocked: true, failures: 0, retry_after_secs: 0 };
        case "list_wallets":
          return [WALLET];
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
        case "sync_all":
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findByRole("navigation", { name: "Navigation" });

    await user.keyboard("{Control>}l{/Control}");
    expect(screen.queryByText("Opening vault…")).not.toBeInTheDocument();
    await screen.findByText("Locked");
    expect(client.getQueryData(["startup"])).toBeNull();
    expect(asked).toBe(1);
  });

  it("asks the vault about its own network from the first read after an unlock", async () => {
    // The settings answered behind the lock carry the vault's network,
    // and that is what the first list and the first sync go out with.
    // Answered as the default instead, a signet vault was asked for
    // its mainnet wallets — none — and drawn empty, tour and all.
    const asked: { cmd: string; network: unknown }[] = [];
    mockIPC((cmd, args) => {
      const payload = (args ?? {}) as { network?: unknown };
      if (cmd === "list_wallets" || cmd === "sync_all") {
        asked.push({ cmd, network: payload.network });
      }
      switch (cmd) {
        case "get_settings":
          return LOCKED;
        case "app_lock":
          return LOCKED.app_lock;
        case "verify_app_lock":
          return { unlocked: true, failures: 0, retry_after_secs: 0 };
        case "list_wallets":
          return payload.network === "signet" ? [WALLET] : [];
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

    await user.type(await screen.findByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findAllByText(WALLET.name);
    await waitFor(() => expect(asked.some((call) => call.cmd === "sync_all")).toBe(true));

    // The read of every network's wallets names none, by design: it only
    // tells a first launch from a network without wallets.
    const scoped = asked.filter((call) => !(call.cmd === "list_wallets" && call.network === null));
    expect(scoped.length).toBeGreaterThan(0);
    for (const call of scoped) expect(call.network).toBe("signet");
    expect(screen.queryByText(/no wallets watched yet/i)).not.toBeInTheDocument();
  });

  it("reads a command refused by the lock as the lock, not a broken vault", async () => {
    // A read in flight when the curtain falls comes back refused. The
    // answer is the lock screen, not "the vault could not be opened".
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_settings":
          return LOCKED;
        case "app_lock":
          return LOCKED.app_lock;
        case "lock_app":
          return undefined;
        case "list_wallets":
          throw { kind: "locked", message: "Gerfaut is locked." };
        default:
          return undefined;
      }
    });
    renderApp();

    expect(await screen.findByText("Locked")).toBeInTheDocument();
    expect(screen.queryByText(/vault could not be opened/i)).not.toBeInTheDocument();
  });

  it("a PIN field takes digits only", async () => {
    mockLocked([{ unlocked: false, failures: 1, retry_after_secs: 0 }]);
    renderApp();
    const user = userEvent.setup();

    const field = await screen.findByLabelText("PIN");
    await user.type(field, "12ab34");
    expect(field).toHaveValue("1234");
    expect(field).toHaveAttribute("inputmode", "numeric");
  });
});

describe("the welcome tour", () => {
  // Both stores live at module scope: a test that turned the tour off
  // would otherwise decide for the next one.
  beforeEach(() => {
    useUi.setState({ tour: "closed", tourDismissed: false });
    useLock.setState({ lock: null, locked: false, seen: false });
  });

  function mockEmptyVault(prefs: Record<string, string>) {
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_settings":
          return { ...SETTINGS, app_prefs: prefs };
        case "list_wallets":
          return [];
        case "app_lock":
          return null;
        case "set_app_pref":
          return undefined;
        case "sync_all":
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
  }

  it("introduces the app on a vault with nothing in it", async () => {
    mockEmptyVault({});
    renderApp();

    expect(await screen.findByText("Watch, never spend")).toBeInTheDocument();
  });

  it("is not shown again once seen", async () => {
    mockEmptyVault({ "onboarding.seen": "1" });
    renderApp();

    expect(await screen.findByText(/no wallets watched yet/i)).toBeInTheDocument();
    expect(screen.queryByText("Watch, never spend")).not.toBeInTheDocument();
  });

  it("never greets a vault that holds wallets, not even across a lock", async () => {
    // The tour stands in front of an empty vault and nothing else. A
    // vault that holds wallets and never wrote the flag used to be
    // greeted at every launch and every unlock, because the list was
    // read as empty for the frame before it was read at all — and an
    // unlock always starts from that frame, the curtain having emptied
    // the cache.
    const LOCKED: Settings = {
      ...SETTINGS,
      app_prefs: {},
      app_lock: { kind: "pin", biometric: false },
    };
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_settings":
          return LOCKED;
        case "app_lock":
          return LOCKED.app_lock;
        case "lock_app":
          return undefined;
        case "verify_app_lock":
          return { unlocked: true, failures: 0, retry_after_secs: 0 };
        case "list_wallets":
          return [WALLET];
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

    await user.type(await screen.findByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findByRole("navigation", { name: "Navigation" });
    await screen.findAllByText(WALLET.name);
    expect(screen.queryByText("Watch, never spend")).not.toBeInTheDocument();

    await user.keyboard("{Control>}l{/Control}");
    await screen.findByText("Locked");
    await user.type(screen.getByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findByRole("navigation", { name: "Navigation" });
    await screen.findAllByText(WALLET.name);

    expect(screen.queryByText("Watch, never spend")).not.toBeInTheDocument();
  });

  it("walking to the end remembers it", async () => {
    const prefs: Record<string, string> = {};
    mockIPC((cmd, args) => {
      switch (cmd) {
        case "get_settings":
          return { ...SETTINGS, app_prefs: prefs };
        case "list_wallets":
          return [];
        case "app_lock":
          return null;
        case "set_app_pref": {
          const { key, value } = args as { key: string; value: string };
          prefs[key] = value;
          return undefined;
        }
        case "sync_all":
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
    renderApp();
    const user = userEvent.setup();

    await screen.findByText("Watch, never spend");
    for (let step = 0; step < 3; step++) {
      await user.click(screen.getByRole("button", { name: /^next$/i }));
    }
    expect(screen.getByText("Keep it yours")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /get started/i }));

    await waitFor(() => {
      expect(prefs["onboarding.seen"]).toBe("1");
    });
    expect(screen.queryByText("Keep it yours")).not.toBeInTheDocument();
  });

  it("is taken down by the lock, and a replay does not come back behind it", async () => {
    const LOCKED: Settings = {
      ...SETTINGS,
      app_lock: { kind: "pin", biometric: false },
    };
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_settings":
          return LOCKED;
        case "app_lock":
          return LOCKED.app_lock;
        case "lock_app":
          return undefined;
        case "verify_app_lock":
          return { unlocked: true, failures: 0, retry_after_secs: 0 };
        case "list_wallets":
          return [];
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
    await user.type(await screen.findByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findByRole("navigation", { name: "Navigation" });

    await openSettings(user, "About");
    await user.click(screen.getByRole("button", { name: "Show the welcome tour" }));
    expect(await screen.findByText("Watch, never spend")).toBeInTheDocument();

    await user.keyboard("{Control>}l{/Control}");
    await screen.findByText("Locked");
    await user.type(screen.getByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: /unlock/i }));
    await screen.findByRole("navigation", { name: "Navigation" });

    expect(screen.queryByText("Watch, never spend")).not.toBeInTheDocument();
  });

  it("is one tour, replayed from About and retired for good on Skip", async () => {
    const prefs: Record<string, string> = { "onboarding.seen": "1" };
    const written: string[] = [];
    mockIPC((cmd, args) => {
      switch (cmd) {
        case "get_settings":
          return { ...SETTINGS, app_prefs: prefs };
        case "list_wallets":
          return [];
        case "app_lock":
          return null;
        case "set_app_pref": {
          const { key, value } = args as { key: string; value: string };
          written.push(`${key}=${value}`);
          prefs[key] = value;
          return undefined;
        }
        case "sync_all":
          return { reports: [], failures: [] };
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
    renderApp();
    const user = userEvent.setup();
    expect(await screen.findByText(/no wallets watched yet/i)).toBeInTheDocument();
    expect(screen.queryByText("Watch, never spend")).not.toBeInTheDocument();

    await openSettings(user, "About");
    await user.click(screen.getByRole("button", { name: "Show the welcome tour" }));
    expect(await screen.findAllByText("Watch, never spend")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => {
      expect(screen.queryByText("Watch, never spend")).not.toBeInTheDocument();
    });
    expect(written).toEqual(["onboarding.seen=1"]);
  });
});
