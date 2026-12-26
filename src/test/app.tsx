import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../App";
import type {
  AddressEntry,
  AddressReuse,
  PolicySnapshot,
  PreferencesChange,
  Settings,
  WalletMeta,
  WalletSnapshot,
} from "../lib/ipc";
import { useBackendSave } from "../state/backendSave";
import { useUi } from "../state/store";
import { PREFERENCES, PRICE_TABLE, fresh, preferencesHeld } from "./fixtures";

/** What the core answers about Tor on a machine with no daemon. */
export const TOR_STATUS = {
  mode: "auto" as const,
  socks_proxy: "127.0.0.1:9050",
  via: null,
  socks: null,
  running: false,
  bootstrapped: false,
  bootstrap_percent: 0,
  error: null,
  embedded_available: false,
};

/** A vault opened before: the welcome tour is behind this user, so the
    app lands on itself the way it does every other day. */
export const SETTINGS: Settings = {
  active_network: "signet",
  backends: {},
  gap_limit: 20,
  app_prefs: { "onboarding.seen": "1" },
  electrum_certs: {},
  app_lock: null,
  tor: { mode: "auto", socks_proxy: null },
  preferences: PREFERENCES,
};

/** A SHA-256 fingerprint in the shape openssl prints, as the core sends it. */
export const FINGERPRINT =
  "4B:CD:74:8E:B9:34:A1:16:FD:6E:8D:08:D3:21:AC:2B:BE:03:50:E1:56:B6:21:92:9C:CA:55:18:BC:A7:36:4F";

export const WALLET: WalletMeta = {
  id: "w-1",
  name: "Cold storage",
  icon: "wallet",
  network: "signet",
  kind: {
    type: "descriptors",
    external: "wpkh(tpub.../0/*)#aaaaaaaa",
    internal: "wpkh(tpub.../1/*)#bbbbbbbb",
    script: "segwit",
  },
  recognized_as: "extended_key",
  created_at: 1_755_000_000,
  gap_limit: 20,
  scan_gap: 20,
  labels: {},
  last_sync: { at: 1_755_000_100, tip_height: 200_000, backend: "mempool.space" },
  cached: {
    balance: {
      confirmed: 150_000,
      trusted_pending: 0,
      untrusted_pending: 0,
      pending_net_sats: null,
      immature: 0,
      total: 150_000,
    },
    tx_count: 1,
  },
};

export const SNAPSHOT: WalletSnapshot = {
  meta: WALLET,
  balance: WALLET.cached.balance,
  txs: [
    {
      txid: "ab".repeat(32),
      net_sats: 150_000,
      fee_sats: 210,
      status: { state: "confirmed", height: 199_990, timestamp: 1_755_000_000 },
      confirmations: 11,
    },
  ],
  tip_height: 200_000,
  truncated: false,
};

/** What the core answers when no address was paid twice. */
export const NO_REUSE: AddressReuse = {
  kind: "addresses",
  count: 0,
  external: [],
  internal: [],
  truncated: false,
};

export const POLICY_AT = 1_755_000_100;

/** The core's reading of the fixture wallet: one key, nothing else. */
export const SINGLE_KEY_POLICY: PolicySnapshot = {
  kind: "single_key",
  script: "segwit",
  descriptor: "wpkh([9a6a2580/84'/1'/0']tpub.../<0;1>/*)#aaaaaaaa",
  policy: "pk(Key A)",
  keys: [
    {
      id: "k0",
      label: "Key A",
      fingerprint: "9a6a2580",
      origin_path: "m/84'/1'/0'",
      key_short: "tpubDDnG…so9Kks",
    },
  ],
  branches: [
    {
      id: "b0",
      role: "primary",
      label: "Primary",
      summary: "Key A",
      condition: { kind: "key", key_id: "k0" },
      timelocks: [],
      state: { kind: "spendable_now" },
      spendable_now: true,
      tone: "confirmed",
      coins: [],
    },
  ],
  tip_height: 200_000,
  computed_at: POLICY_AT,
  time_basis: "wall_clock",
  coins: 1,
  has_timelocks: false,
};

export const PRICE_HISTORY = {
  points: [
    { t: 1_754_000_000, rate: 90_000 },
    { t: 1_754_500_000, rate: 95_000 },
    { t: 1_755_000_000, rate: 100_000 },
  ],
  currency: "eur",
  source: "coingecko",
  range: "month",
  at: 1_755_000_000,
};

/** The live watch as the core reports it while it does not run. */
export const LIVE_OFF = {
  state: "off",
  transport: null,
  server: null,
  detail: null,
  watched_scripts: 0,
  pushed_scripts: 0,
  left_out_scripts: 0,
  left_out_wallets: 0,
  wallets: [],
};

/** What the core publishes for signet, the workspace network here. */
export const PUBLIC_SERVERS = [
  {
    id: "mempool.space",
    label: "mempool.space",
    protocol: "esplora",
    url: "https://mempool.space/signet/api",
    self_signed: false,
  },
  {
    id: "blockstream.info",
    label: "blockstream.info",
    protocol: "esplora",
    url: "https://blockstream.info/signet/api",
    self_signed: false,
  },
  {
    id: "electrum:mempool.space",
    label: "mempool.space:60602",
    protocol: "electrum",
    url: "ssl://mempool.space:60602",
    self_signed: false,
  },
  {
    id: "electrum:own.example",
    label: "own.example:50002",
    protocol: "electrum",
    url: "ssl://own.example:50002",
    self_signed: true,
  },
];

/** `revealedUpTo`: the last index handed out before, by an earlier
    visit or a sync; none by default, as for a wallet just added. */
export function receiveEntries(lookahead: number, revealedUpTo = -1): AddressEntry[] {
  return Array.from({ length: lookahead + 1 }, (_, index) => ({
    index,
    address: `tb1qexampleaddress${index}xxxxxxxxxxxxxxxxxxxx`,
    used: false,
    derivation: `m/84'/1'/0'/0/${index}`,
    revealed: index <= revealedUpTo,
  }));
}

/** The same vault with fiat display turned on, which is what the
    overview price follows. The preference lives in the vault, so
    setting the store alone is undone by the hydration on open. */
export function withFiat(overrides: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
  return walletIpc({
    get_settings: () => ({
      ...SETTINGS,
      preferences: { ...PREFERENCES, fiat: true },
    }),
    ...overrides,
  });
}

/** The IPC surface shared by most suites; tests override per case. */
export function walletIpc(
  overrides: Record<string, (args: Record<string, unknown>) => unknown> = {},
  { events = false }: { events?: boolean } = {},
) {
  // What the core holds of the preferences: the ones the vault answers,
  // with every change applied.
  const vault = (overrides.get_settings?.({}) ?? SETTINGS) as Settings;
  const held = preferencesHeld(vault.preferences);
  // The source the price comes from, as the core answers it: the
  // preferences' own.
  let source = vault.preferences.price_source;
  mockIPC((cmd, args) => {
    const payload = (args ?? {}) as Record<string, unknown>;
    if (overrides[cmd]) return overrides[cmd](payload);
    switch (cmd) {
      case "get_settings":
        return SETTINGS;
      case "public_servers":
        return PUBLIC_SERVERS;
      case "list_wallets":
        return [WALLET];
      case "wallet_snapshot":
        return SNAPSHOT;
      case "utxos":
        return [
          {
            txid: "cd".repeat(32),
            vout: 0,
            address: "tb1qutxoaddress",
            value_sats: 150_000,
            status: { state: "confirmed", height: 199_990, timestamp: 1_755_000_000 },
            confirmations: 11,
            keychain: "external",
            derivation_index: 0,
            reused: false,
          },
        ];
      case "receive_addresses":
        return receiveEntries(Number(payload.lookahead ?? 0));
      case "reveal_receive_address":
        return null;
      // The address is read before it is saved; these tests type good
      // ones.
      case "parse_backend":
        return {
          kind: "electrum",
          url: String(payload.input),
          host: "",
          port: null,
          tls: true,
          onion: false,
        };
      case "wallet_policy":
        return SINGLE_KEY_POLICY;
      case "recent_broadcasts":
        return [];
      case "sync_all":
        return { reports: [], failures: [] };
      case "set_app_pref":
        return undefined;
      case "set_preferences": {
        const stored = held(payload.change as PreferencesChange);
        source = stored.price_source;
        return stored;
      }
      case "price_table":
        return PRICE_TABLE;
      case "fetch_price":
        return fresh({ rate: 100_000, currency: "eur", source, at: 1_755_000_000 });
      case "fetch_price_history":
        return { ...PRICE_HISTORY, source };
      // The live watch is off unless a test turns it on.
      case "live_status":
        return { enabled: false, status: LIVE_OFF };
      case "address_list":
        return {
          external: [
            { index: 0, address: "tb1qexternalzero", used: true, balance_sats: 0 },
            { index: 1, address: "tb1qexternalone", used: false, balance_sats: 150_000 },
          ],
          internal: [
            { index: 0, address: "tb1qchangezero", used: true, balance_sats: 0 },
          ],
          truncated: false,
          reuse: NO_REUSE,
        };
      default:
        throw new Error(`unexpected command ${cmd} ${JSON.stringify(args)}`);
    }
  }, { shouldMockEvents: events });
}

export function renderApp(
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
) {
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

export function sidebar() {
  return within(screen.getByRole("navigation", { name: "Navigation" }));
}

/** Opens Settings from the sidebar, then one of its sections. */
export async function openSettings(user: ReturnType<typeof userEvent.setup>, section: string) {
  await user.click(sidebar().getByRole("button", { name: "Settings" }));
  const nav = await screen.findByRole("navigation", { name: "Settings sections" });
  await user.click(within(nav).getByRole("button", { name: section }));
}

/** Picks a row of the shared Select by its visible label. */
export async function choose(user: ReturnType<typeof userEvent.setup>, name: string | RegExp, label: string) {
  await user.click(screen.getByRole("combobox", { name }));
  const list = await screen.findByRole("listbox", { name });
  await user.click(within(list).getByRole("option", { name: new RegExp(`^${label}`) }));
}

/** What every suite of the app starts from. */
export function resetApp() {
  useUi.setState({
    view: "home",
    settingsSection: "general",
    activeWalletId: null,
    selectedTxid: null,
    addWalletOpen: false,
    sidebarCollapsed: false,
    masked: false,
    theme: "light",
    unit: "btc",
    fiatEnabled: false,
    fiatCurrency: "eur",
    fiatSource: "coingecko",
    priceRange: "month",
    explorerAck: false,
    toast: null,
    syncErrors: {},
    tour: "closed",
    tourDismissed: false,
    syncTurns: {},
    syncingAll: null,
    syncAllEnded: {},
  });
  useBackendSave.setState(useBackendSave.getInitialState());
}
