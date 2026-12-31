import { clsx } from "clsx";
import {
  ArrowLeftRight,
  Check,
  FileDown,
  ChevronsUpDown,
  Coins,
  GripVertical,
  House,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  QrCode,
  Radio,
  Route,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { DropLine, useDragReorder } from "../components/DragReorder";
import { FullNameTooltip } from "../components/FullNameTooltip";
import { TIMELOCK_INK, TimelockGlyph, TimelockMark } from "../components/TimelockBadge";
import { MASKED, MASKED_SPOKEN, NETWORK_LABEL, UNKNOWN, formatAmount } from "../lib/format";
import type { Network, TimelockAlert, WalletMeta } from "../lib/ipc";
import { isFirstSync } from "../lib/syncState";
import { alertWords, staleWords, standingWords } from "../lib/timelocks";
import { walletGlyph } from "../lib/walletIcons";
import type { CanvasView } from "../state/store";
import { useUi } from "../state/store";
import { useTimelockAlerts } from "../state/timelocks";
import { raisedFirst, useWalletOrder } from "../state/walletOrder";
import { useWalletSyncOf } from "../state/walletSync";
import { useExit } from "../lib/motion";
import mark from "../assets/gerfaut-mark-accent-dark.svg";
import { RailTip } from "./RailTip";
import { SidebarFoot } from "./SidebarFoot";
import {
  AllWalletsLine,
  FoldProvider,
  RAIL_GLIDE,
  RailFold,
  RailLabel,
  allWalletsWords,
  useAllWallets,
  useFold,
  useRail,
} from "./SidebarStatus";

/** The wallet pages of the sidebar: one word, one icon, every wallet. */
const PAGES: { view: CanvasView; label: string; icon: ReactNode }[] = [
  { view: "home", label: "Overview", icon: <House size={20} strokeWidth={1.5} aria-hidden /> },
  {
    view: "transactions",
    label: "Transactions",
    icon: <ArrowLeftRight size={20} strokeWidth={1.5} aria-hidden />,
  },
  { view: "utxos", label: "UTXOs", icon: <Coins size={20} strokeWidth={1.5} aria-hidden /> },
  { view: "policy", label: "Policy", icon: <Route size={20} strokeWidth={1.5} aria-hidden /> },
  { view: "receive", label: "Receive", icon: <QrCode size={20} strokeWidth={1.5} aria-hidden /> },
  {
    view: "broadcast",
    label: "Broadcast",
    icon: <Radio size={20} strokeWidth={1.5} aria-hidden />,
  },
  {
    view: "export",
    label: "Export",
    icon: <FileDown size={20} strokeWidth={1.5} aria-hidden />,
  },
];

/** The dark sidebar: brand, wallet switcher, pages, status and actions.
    It sits directly on the shell base and can collapse to an icon
    rail; the canvas floats beside it. */
export function Sidebar({
  wallets,
  activeWalletId,
  network,
  syncing,
  walletsReading,
  onSyncAll,
  onLock,
}: {
  wallets: WalletMeta[];
  /** Effective selection, derived by the app (fallback included). */
  activeWalletId: string | null;
  network: Network;
  syncing: boolean;
  /** The list of wallets is being read again: its dates may be from
      before the sync that just ended. */
  walletsReading: boolean;
  onSyncAll: () => void;
  /** Locks the app now; absent when no lock is set. */
  onLock?: () => void;
}) {
  const { view, setView, sidebarCollapsed, toggleSidebar } = useUi();
  const collapsed = sidebarCollapsed;
  const hasWallets = wallets.length > 0;
  const fold = useFold(collapsed);
  const { folded, place } = fold;

  const collapseLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const collapseButton = (
    <RailTip tip={collapseLabel}>
      <button
        type="button"
        onClick={toggleSidebar}
        aria-expanded={!collapsed}
        aria-label={collapseLabel}
        className={clsx(
          "absolute inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-sunken/60 hover:text-text",
          folded ? "left-3.5 top-[50px] short:top-9" : "right-3.5 top-4 short:top-2",
          place,
        )}
      >
        {folded ? (
          <PanelLeftOpen size={20} strokeWidth={1.5} aria-hidden />
        ) : (
          <PanelLeftClose size={20} strokeWidth={1.5} aria-hidden />
        )}
      </button>
    </RailTip>
  );

  return (
    <FoldProvider value={fold}>
      <nav
        aria-label="Navigation"
        className={clsx(
          "shell-rail flex h-full shrink-0 flex-col text-text",
          "motion-safe:transition-[width]",
          RAIL_GLIDE,
          folded ? "w-16" : "w-[248px]",
        )}
      >
        {/* The mark stands on the axis the page icons share, and stays
            there as the rail folds: only the button goes under it. */}
        <div
          className={clsx(
            "relative shrink-0 motion-safe:transition-[height]",
            RAIL_GLIDE,
            folded ? "h-[86px] short:h-[72px]" : "h-[68px] short:h-[52px]",
          )}
        >
          <img
            src={mark}
            alt=""
            aria-hidden
            className="absolute left-5 top-[22px] h-6 w-6 short:top-3.5"
          />
          <RailLabel
            className="absolute left-[54px] right-12 top-[22px] font-display text-[15px] font-bold leading-6 tracking-wide text-text short:top-3.5"
          >
            GERFAUT
          </RailLabel>
          {network !== "mainnet" && (
            <RailLabel
              className="absolute left-[132px] top-6 rounded-full bg-sunken px-2 py-0.5 font-ui text-[11px] font-medium leading-4 text-pending short:top-4"
            >
              {NETWORK_LABEL[network]}
            </RailLabel>
          )}
          {collapseButton}
        </div>

        {hasWallets ? (
          <WalletSwitcher
            wallets={wallets}
            activeWalletId={activeWalletId}
            network={network}
          />
        ) : (
          <AddWallet />
        )}

        {/* The pages take the room between the wallet and the foot, and
            scroll in it if they must: what the foot holds, "Hide amounts"
            among it, is never pushed out of the window. */}
        <ul
          className={clsx(
            "flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pb-2",
            "motion-safe:transition-[margin,padding]",
            RAIL_GLIDE,
            folded ? "mt-2.5 short:pb-1" : "mt-4 short:mt-2",
          )}
        >
          {PAGES.map((page) => (
            <li key={page.view}>
              <NavItem
                label={page.label}
                icon={page.icon}
                active={view === page.view}
                // Without a wallet, the overview is the empty page, the
                // way back to adding the first one; the others are shut.
                disabled={!hasWallets && page.view !== "home"}
                onClick={() => setView(page.view)}
              />
            </li>
          ))}
        </ul>

        <SidebarFoot
          wallets={wallets}
          network={network}
          syncing={syncing}
          walletsReading={walletsReading}
          onSyncAll={onSyncAll}
          onLock={onLock}
        />
      </nav>
    </FoldProvider>
  );
}

function NavItem({
  label,
  icon,
  active,
  disabled,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const { collapsed } = useRail();
  return (
    <RailTip tip={collapsed ? label : null}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-current={active ? "page" : undefined}
        aria-label={collapsed ? label : undefined}
        className={clsx(
          // The icon stands on the axis of the folded rail, so nothing
          // moves sideways when the rail folds.
          "relative flex h-9 w-full shrink-0 cursor-pointer items-center gap-2.5 overflow-hidden rounded-md px-3 text-left tall:h-10",
          // The list scrolls if it must, and would cut a ring around the
          // row: it is drawn inside.
          "font-ui text-sm font-medium transition-colors focus-visible:-outline-offset-2",
          "disabled:cursor-default disabled:opacity-40",
          active
            ? "bg-sunken text-text"
            : "text-muted enabled:hover:bg-sunken/60 enabled:hover:text-text",
        )}
      >
        {active && (
          <span
            aria-hidden
            className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-primary"
          />
        )}
        <span className={clsx("flex shrink-0", active && "text-primary")}>{icon}</span>
        <RailLabel>{label}</RailLabel>
      </button>
    </RailTip>
  );
}

/** Said of the closed selector when the marked wallet is not the one on
    screen: the way to it is the list. */
const ANOTHER_ALERT = "Another wallet has a timelock alert";

/** Under the wallet on screen, a near timelock, in the sentence of the
    phone and of the notification. The most pressing one of another
    wallet stands under that wallet's name, so it is never taken for this
    one's. It belongs to the button that opens the list, where that wallet
    is; the button's description says it to a screen reader. Read from an
    old sync, its date has a line of its own: beside the rest, it would be
    cut. */
function AlertLine({
  alert,
  of,
}: {
  alert: TimelockAlert;
  /** The other wallet it is about; absent for the one on screen. */
  of?: string;
}) {
  const { place } = useRail();
  const words = alertWords(alert);
  return (
    <span
      title={of === undefined ? words : `${of}: ${words}`}
      data-timelock-line={of === undefined ? "own" : "other"}
      className={clsx(
        "mx-3 flex w-[204px] items-center border-t border-border/60 py-1.5 pl-[3px] text-[11px] leading-4",
        place,
      )}
    >
      <span className={TIMELOCK_INK[alert.tone]}>
        <TimelockGlyph alert={alert} size={14} />
      </span>
      <span className="ml-[13px] flex min-w-0 flex-1 flex-col text-left">
        {of !== undefined && <span className="truncate text-text">{of}</span>}
        <span className={clsx("tabular truncate", TIMELOCK_INK[alert.tone])}>
          {standingWords(alert)}
        </span>
        {alert.stale && (
          <span className={clsx("tabular truncate", TIMELOCK_INK[alert.tone])}>
            {staleWords(alert)}
          </span>
        )}
      </span>
    </span>
  );
}

/** In the place of the selector while the network has no wallet. */
function AddWallet() {
  const { collapsed } = useRail();
  const { setAddWalletOpen } = useUi();
  return (
    <div className="px-2.5">
      <RailTip tip={collapsed ? "Add a wallet" : null}>
        <button
          type="button"
          onClick={() => setAddWalletOpen(true)}
          aria-label="Add a wallet"
          className={clsx(
            // The sign stands on the axis of the icons below, folded or not.
            "flex h-10 w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-md border border-dashed border-border px-[13px]",
            "font-ui text-sm text-muted transition-colors hover:bg-sunken/60 hover:text-text",
          )}
        >
          <Plus size={16} strokeWidth={1.5} aria-hidden className="shrink-0" />
          <RailLabel>Add a wallet</RailLabel>
        </button>
      </RailTip>
    </div>
  );
}

/** The wallet selector at the top of the sidebar: each wallet under
    its own icon, and what they all hold together; the dropdown switches
    the whole app to another wallet, and its rows can be dragged into the
    order the vault then keeps. A wallet whose timelock comes near is
    marked, and shown first, when the settings ask for it.

    Folded, no amount is written: the total is in the tooltip, in the
    button's name and at the head of the menu. */
function WalletSwitcher({
  wallets,
  activeWalletId,
  network,
}: {
  wallets: WalletMeta[];
  activeWalletId: string | null;
  network: Network;
}) {
  const { openWallet, setAddWalletOpen, masked, unit } = useUi();
  const syncOf = useWalletSyncOf();
  // Under a name, its balance: hidden when amounts are, and a dash
  // until the wallet's first sync has answered.
  const balanceOf = (wallet: WalletMeta) =>
    masked
      ? MASKED
      : isFirstSync(syncOf(wallet.id), wallet)
        ? UNKNOWN
        : formatAmount(wallet.cached.balance.total, unit);
  const { collapsed, folded, place } = useRail();
  const [open, setOpen] = useState(false);
  // The menu fades out like every anchored panel; while it leaves it is
  // out of reach of the keyboard and of assistive technologies.
  const menu = useExit(open, "fast");
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const active = wallets.find((wallet) => wallet.id === activeWalletId) ?? null;
  const ActiveGlyph = walletGlyph(active?.icon ?? "wallet");
  // Moved from here or from the settings, the new order shows at once.
  const { shown, reorder } = useWalletOrder(wallets);
  const alerts = useTimelockAlerts(network);
  const { raised, rest } = raisedFirst(shown, alerts);
  // Only the wallets in their own place move, among themselves: the drag
  // counts those rows alone, and the vault is told those alone.
  const drag = useDragReorder(rest, (wallet) => wallet.id, reorder);
  const movable = rest.length > 1;
  const marks = alerts.filter((alert) => alert.badge);
  const markOf = (id: string) => marks.find((alert) => alert.wallet_id === id);
  const activeMark = active ? markOf(active.id) : undefined;
  /** The most pressing one that is not the wallet on screen. */
  const otherMark = marks.find(
    (alert) =>
      alert.wallet_id !== active?.id && wallets.some((wallet) => wallet.id === alert.wallet_id),
  );
  const cornerMark = activeMark ?? otherMark;
  const alertLines = [
    ...(activeMark ? [alertWords(activeMark)] : []),
    ...(otherMark ? [ANOTHER_ALERT] : []),
  ];
  const alertsId = useId();
  const total = useAllWallets(network, wallets.length);
  const name = active?.name ?? "Switch wallet";

  // The menu hangs from the rail: it goes before the rail moves.
  const [was, setWas] = useState(collapsed);
  if (was !== collapsed) {
    setWas(collapsed);
    setOpen(false);
  }

  // Click outside and Escape both close; focus returns to the trigger.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const items = [
          ...(menuRef.current?.querySelectorAll<HTMLElement>("[role^='menuitem']") ?? []),
        ];
        if (items.length === 0) return;
        const index = items.indexOf(document.activeElement as HTMLElement);
        const next =
          event.key === "ArrowDown"
            ? items[(index + 1) % items.length]
            : items[(index - 1 + items.length) % items.length];
        next.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      menuRef.current?.querySelector<HTMLElement>("[aria-checked='true']")?.focus();
    }
  }, [open]);

  const switcher = (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => setOpen(!open)}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={[
        active ? `Wallet: ${name}` : name,
        ...(total ? [`all wallets ${masked ? MASKED_SPOKEN.toLowerCase() : allWalletsWords(total)}`] : []),
      ].join(", ")}
      // The name covers what is written inside: the alerts are told beside.
      aria-describedby={alertLines.length > 0 ? alertsId : undefined}
      className={clsx(
        "flex w-full cursor-pointer flex-col rounded-md bg-sunken/70",
        "transition-colors hover:bg-sunken",
      )}
    >
      {/* The glyph stands on the axis of the icons below, folded or not:
          set from the left, it only slides up to leave the chevrons their
          line. */}
      <span className="relative flex h-[52px] w-full items-center gap-1.5 pl-[42px] pr-3">
        <span
          aria-hidden
          className={clsx(
            "absolute left-2 inline-flex w-7 items-center justify-center rounded-lg text-primary",
            "motion-safe:transition-[top,height,background-color]",
            RAIL_GLIDE,
            folded ? "top-2 h-6" : "top-3 h-7 bg-surface",
          )}
        >
          {/* `data-icon` names the glyph for a test, which should not read
              a class. */}
          <ActiveGlyph size={16} strokeWidth={1.5} data-icon={active?.icon ?? "wallet"} />
          {/* Folded, the words have no room and the glyph stays, at the
              corner, clear of the chevrons. */}
          {folded && cornerMark && (
            <span
              data-timelock-corner
              className={clsx(
                "absolute -right-[7px] -top-[5px] rounded-full bg-shell",
                TIMELOCK_INK[cornerMark.tone],
                place,
              )}
            >
              <TimelockGlyph alert={cornerMark} size={14} />
            </span>
          )}
        </span>
        <RailLabel className="flex flex-1 flex-col text-left">
          <span data-full-name className="truncate font-ui text-sm font-medium text-text">
            {active?.name ?? "Select a wallet"}
          </span>
          {active && (
            <span className="tabular truncate text-[11px] leading-4 text-muted">
              {balanceOf(active)}
            </span>
          )}
        </RailLabel>
        {/* Its stroke, narrower than its box, ends on the edge the
            amounts share. */}
        <RailLabel className="-mr-0.5 shrink-0 text-muted">
          <ChevronsUpDown size={14} strokeWidth={1.5} aria-hidden />
        </RailLabel>
        {folded && (
          <span className={clsx("absolute left-4 top-8 text-muted", place)}>
            <ChevronsUpDown size={12} strokeWidth={1.5} aria-hidden />
          </span>
        )}
      </span>
      <RailFold folded={folded}>
        {total && <AllWalletsLine total={total} />}
        {activeMark && <AlertLine alert={activeMark} />}
        {otherMark && (
          <AlertLine
            alert={otherMark}
            of={wallets.find((wallet) => wallet.id === otherMark.wallet_id)?.name ?? ""}
          />
        )}
      </RailFold>
    </button>
  );

  return (
    <div
      ref={rootRef}
      className="relative px-2.5"
    >
      {/* Open, only a name cut short has more to say. */}
      <RailTip
        tip={
          collapsed
            ? [name, ...alertLines, ...(total ? [`All wallets ${allWalletsWords(total)}`] : [])].join(" · ")
            : (active?.name ?? null)
        }
        cut={!collapsed}
      >
        {switcher}
      </RailTip>
      {alertLines.length > 0 && (
        <span id={alertsId} className="sr-only">
          {alertLines.join(". ")}
        </span>
      )}

      {menu.mounted && (
        <div
          ref={open ? menuRef : undefined}
          role="menu"
          aria-label="Wallets"
          aria-hidden={menu.leaving || undefined}
          inert={menu.leaving}
          className={clsx(
            "absolute z-40 flex max-h-[60vh] flex-col rounded-md bg-surface p-1.5 shadow-overlay",
            menu.leaving ? "pointer-events-none animate-menu-out" : "animate-menu-in",
            // Wider than the rail it opens from: names are what is being
            // chosen, and a grip and a check stand beside them.
            folded ? "-ml-0.5 left-full top-0 w-72" : "left-2.5 top-full mt-1.5 w-72",
          )}
        >
          {/* Open, the card says it above the menu. */}
          {folded && total && (
            <>
              <div
                role="none"
                data-menu-total
                className="flex shrink-0 justify-between gap-3 px-2.5 pb-2 pt-1.5 font-ui text-xs leading-[18px] text-muted"
              >
                <span>All wallets</span>
                <span className="tabular flex flex-col items-end whitespace-nowrap">
                  <span className="text-[13px] font-medium text-text">{total.amount}</span>
                  {total.fiat.state === "shown" && <span>{total.fiat.text}</span>}
                </span>
              </div>
              <div aria-hidden className="mx-1 my-1 h-px shrink-0 bg-border/60" />
            </>
          )}
          {/* Only the wallets scroll: "Add a wallet" stays in sight under
              them, however many there are. The list takes the menu's
              padding inside it, so a row's focus ring is not cut. */}
          <div
            ref={drag.listRef}
            role="none"
            className="relative -m-1.5 min-h-0 overflow-y-auto p-1.5"
          >
          {[...raised, ...rest].map((wallet, position) => {
            const current = wallet.id === activeWalletId;
            const alert = markOf(wallet.id);
            const Glyph = walletGlyph(wallet.icon);
            // Its place among the rows that move; a raised one has none.
            const index = position - raised.length;
            const held = index < 0;
            const dragging = !held && drag.dragging === index;
            return (
              // The grip sits beside the item, not in it: a button holds
              // no second control, and a drag must not switch wallets. The
              // wrapper is nothing to the menu: its items are the buttons.
              <div
                key={wallet.id}
                role="none"
                data-raised={held || undefined}
                {...(held ? {} : drag.rowProps(index))}
                className={clsx(
                  "group relative",
                  dragging && "z-10 rounded-md bg-surface opacity-80",
                )}
              >
                <FullNameTooltip name={wallet.name}>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={current}
                    tabIndex={-1}
                    onClick={() => {
                      setOpen(false);
                      openWallet(wallet.id);
                    }}
                    className={clsx(
                      "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left",
                      "transition-colors group-hover:bg-sunken/70",
                      current ? "bg-sunken/50" : undefined,
                    )}
                  >
                    <Glyph
                      size={16}
                      strokeWidth={1.5}
                      aria-hidden
                      data-icon={wallet.icon}
                      className="shrink-0 text-muted"
                    />
                    {/* Two lines: the name gets the full width, the balance
                        reads below it — names are the thing being chosen. */}
                    <span
                      className={clsx(
                        "flex min-w-0 flex-1 flex-col",
                        // A long name makes room for the grip under the
                        // pointer; at the check there is room already.
                        movable && !held && !current && "group-hover:pr-6",
                      )}
                    >
                      <span data-full-name className="truncate font-ui text-sm font-medium text-text">
                        {wallet.name}
                      </span>
                      <span className="tabular truncate text-[11px] text-muted">
                        {balanceOf(wallet)}
                      </span>
                      {alert && <TimelockMark alert={alert} />}
                    </span>
                    {current && (
                      // The grip takes its place under the pointer: the
                      // row keeps the ground of the one on screen.
                      <Check
                        size={14}
                        strokeWidth={2}
                        aria-hidden
                        className={clsx(
                          "shrink-0 text-primary",
                          movable && !held && "transition-opacity group-hover:opacity-0",
                        )}
                      />
                    )}
                  </button>
                </FullNameTooltip>
                {movable && !held && (
                  // A 40px hand for a 14px glyph: the desktop minimum target.
                  <span
                    aria-hidden
                    title="Drag to reorder"
                    {...drag.handleProps(index)}
                    className={clsx(
                      "absolute -right-[3px] top-1/2 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-sm text-muted",
                      "transition-opacity group-hover:opacity-100",
                      dragging ? "cursor-grabbing opacity-100" : "cursor-grab opacity-0",
                    )}
                  >
                    <GripVertical size={14} strokeWidth={1.5} />
                  </span>
                )}
              </div>
            );
          })}
          <DropLine y={drag.lineY} />
          </div>
          <div aria-hidden className="mx-1 my-1 h-px shrink-0 bg-border/60" />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              setOpen(false);
              setAddWalletOpen(true);
            }}
            className="flex w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left font-ui text-sm text-muted transition-colors hover:bg-sunken/70 hover:text-text"
          >
            <Plus size={16} strokeWidth={1.5} aria-hidden className="shrink-0" />
            Add a wallet
          </button>
        </div>
      )}
    </div>
  );
}
