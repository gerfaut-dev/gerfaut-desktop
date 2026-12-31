import { clsx } from "clsx";
import { Eye, EyeOff, Lock, RefreshCw, Settings } from "lucide-react";
import { type CSSProperties, type ReactNode, useId } from "react";
import { SpinIcon } from "../components/SpinIcon";
import { SyncGlyph } from "../components/SyncIndicator";
import { NETWORK_LABEL } from "../lib/format";
import type { Network, WalletMeta } from "../lib/ipc";
import { freshnessOf, leastFresh } from "../lib/syncState";
import { useNow } from "../state/clock";
import { useUi } from "../state/store";
import { useWalletSyncOf } from "../state/walletSync";
import { RailTip } from "./RailTip";
import { RAIL_GLIDE, RailFold, StatusLine, TorIcon, syncLineOf, useRail } from "./SidebarStatus";

/** What the app does whatever the page: the status on one line, then
    four icons, side by side in the open rail and one under the other in
    the folded one. */
export function SidebarFoot({
  wallets,
  network,
  syncing,
  walletsReading,
  onSyncAll,
  onLock,
}: {
  wallets: WalletMeta[];
  network: Network;
  syncing: boolean;
  walletsReading: boolean;
  onSyncAll: () => void;
  onLock?: () => void;
}) {
  const { view, setView, masked, toggleMasked } = useUi();
  const { folded, place } = useRail();
  const hasWallets = wallets.length > 0;
  const syncOf = useWalletSyncOf();
  const now = useNow();
  const syncLabel = syncing ? "Syncing…" : "Sync all";
  // One line dates every wallet of the network, from any page: the
  // least fresh of them, since it speaks for all. None without a wallet.
  const fresh = hasWallets
    ? freshnessOf(
        {
          stamp: leastFresh(wallets.map((wallet) => wallet.last_sync)),
          phase: syncing
            ? "syncing"
            : wallets.some((wallet) => syncOf(wallet.id).state === "failed")
              ? "failed"
              : "idle",
          settled: !walletsReading,
        },
        now,
      )
    : null;
  const lines = fresh ? syncLineOf(fresh, now) : [];

  return (
    <>
      {/* Open, the network stands in the header, beside the name. */}
      {network !== "mainnet" && (
        <RailFold folded={!folded}>
          <span className={clsx("flex w-16 justify-center pb-2 short:pb-1", folded && place)}>
            <RailTip tip={NETWORK_LABEL[network]}>
              <span
                role="img"
                aria-label={NETWORK_LABEL[network]}
                className="rounded-full bg-sunken px-1.5 py-0.5 font-ui text-[11px] font-medium leading-4 text-pending"
              >
                {NETWORK_LABEL[network].charAt(0)}
              </span>
            </RailTip>
          </span>
        </RailFold>
      )}
      <div
        aria-hidden
        className="mx-3 h-px shrink-0 bg-gradient-to-r from-transparent via-border to-transparent"
      />

      <div
        className={clsx(
          "shrink-0 px-2.5 pb-3 pt-2 motion-safe:transition-[padding]",
          RAIL_GLIDE,
          folded && "short:pb-2 short:pt-1.5",
        )}
      >
        <StatusLine fresh={fresh} lines={lines} />
        {/* The height of the row, then of the column, said in full: only
            a length glides. Tor stands first in the column. */}
        <div
          style={{ "--actions": onLock ? 4 : 3 } as CSSProperties}
          className={clsx(
            "motion-safe:transition-[height,margin]",
            RAIL_GLIDE,
            folded
              ? "h-[calc(44px+var(--actions)*38px)] tall:h-[calc(44px+var(--actions)*42px)]"
              : "mt-1 h-10 tall:mt-0",
          )}
        >
          {/* Lengths, not shares of the width: the icons keep their
              place while the rail changes its own. The same distance
              between them, with a lock and without. */}
          <div
            className={clsx(
              folded
                ? "flex flex-col items-start gap-0.5"
                : onLock
                  ? "grid grid-cols-[repeat(4,45px)] gap-4"
                  : "grid grid-cols-[repeat(3,46px)] gap-[45px]",
              place,
            )}
          >
            {folded && <TorIcon />}
            <ActionButton
              label={syncLabel}
              beside={lines.join(" · ")}
              icon={
                <span className="relative inline-flex">
                  <SpinIcon icon={RefreshCw} active={syncing} size={20} />
                  {/* Folded, the line above is gone: an old or failed sync
                      stays in sight as a mark on the icon, never as its
                      colour alone. */}
                  {folded && fresh && (fresh.state === "failed" || fresh.state === "stale") && (
                    <span
                      aria-hidden
                      data-mark={fresh.state}
                      className="absolute -bottom-1 -right-1.5 rounded-full bg-shell text-pending"
                    >
                      <SyncGlyph state={fresh.state} />
                    </span>
                  )}
                </span>
              }
              folded={folded}
              disabled={syncing || !hasWallets}
              busy={syncing}
              onClick={onSyncAll}
            />
            <ActionButton
              label={masked ? "Show amounts" : "Hide amounts"}
              icon={
                masked ? (
                  <EyeOff size={20} strokeWidth={1.5} aria-hidden className="text-primary" />
                ) : (
                  <Eye size={20} strokeWidth={1.5} aria-hidden />
                )
              }
              folded={folded}
              pressed={masked}
              onClick={toggleMasked}
            />
            {onLock && (
              <ActionButton
                label="Lock"
                shortcut="Ctrl+L"
                icon={<Lock size={20} strokeWidth={1.5} aria-hidden />}
                folded={folded}
                onClick={onLock}
              />
            )}
            <ActionButton
              label="Settings"
              icon={<Settings size={20} strokeWidth={1.5} aria-hidden />}
              folded={folded}
              active={view === "settings"}
              onClick={() => setView("settings")}
            />
          </div>
        </div>
      </div>
    </>
  );
}

function ActionButton({
  label,
  beside,
  shortcut,
  icon,
  folded,
  active = false,
  disabled = false,
  busy = false,
  pressed,
  onClick,
}: {
  label: string;
  /** Folded, what the button has to say beside its label, which the
      open rail writes above it: the end of the tooltip, and to a screen
      reader the description, so the name stays the label. */
  beside?: string;
  shortcut?: "Ctrl+L";
  icon: ReactNode;
  folded: boolean;
  /** The page on screen is the one it opens. */
  active?: boolean;
  disabled?: boolean;
  /** Working right now: not clickable, but not dimmed either. Dimmed
      reads as unavailable, and a turning icon at 40 % looks broken. */
  busy?: boolean;
  /** For a toggle (hide amounts). */
  pressed?: boolean;
  onClick: () => void;
}) {
  const besideId = useId();
  const more = folded && beside ? beside : null;
  return (
    <>
      <RailTip
        tip={more ? `${label} · ${more}` : label}
        shortcut={shortcut}
        side={folded ? "right" : "top"}
      >
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          aria-busy={busy || undefined}
          aria-current={active ? "page" : undefined}
          aria-pressed={pressed}
          aria-describedby={more ? besideId : undefined}
          aria-keyshortcuts={shortcut && "Control+L"}
          className={clsx(
            // The icon is set from the left, not centred: in both rails it
            // stands on the axis of the icons of the pages.
            "flex shrink-0 cursor-pointer items-center rounded-md pl-3",
            "transition-colors disabled:cursor-default",
            !busy && "disabled:opacity-40",
            folded ? "h-9 w-11 tall:h-10" : "h-10",
            active
              ? "bg-sunken text-primary"
              : "text-muted enabled:hover:bg-sunken/60 enabled:hover:text-text",
          )}
        >
          {icon}
        </button>
      </RailTip>
      {more && (
        <span id={besideId} hidden>
          {more}
        </span>
      )}
    </>
  );
}
