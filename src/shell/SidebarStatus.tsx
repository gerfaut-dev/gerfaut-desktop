import { clsx } from "clsx";
import {
  ChevronRight,
  LoaderCircle,
  type LucideIcon,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import { type ReactNode, createContext, useContext, useId, useRef } from "react";
import { useFiatValue } from "../components/Amount";
import { SyncGlyph } from "../components/SyncIndicator";
import { MASKED, UNKNOWN, formatAmount, relativeTime } from "../lib/format";
import type { Network, SyncStamp, TorActivity } from "../lib/ipc";
import { useExit, useSwap } from "../lib/motion";
import type { Freshness } from "../lib/syncState";
import { torLine } from "../lib/torLine";
import {
  priceReading,
  quoteOf,
  useFiatRate,
  useTorActivity,
  useTotalBalance,
} from "../state/queries";
import { useUi } from "../state/store";
import { RailTip } from "./RailTip";

/** The rail folds in two moments: its words fade where they stand, then
    it narrows and what it rearranges glides along with its width.
    `folded` is that second moment. Unfolding is the same way back: the
    width first, the words once they have their room.

    `place` goes on what shows on one side only, or not at the same place
    on both: it fades out with the words and back in once the rail has
    settled. Nothing at launch, when nothing folds. */
export interface Fold {
  /** Which way the button was last pressed. */
  collapsed: boolean;
  folded: boolean;
  place: string | undefined;
}

export function useFold(collapsed: boolean): Fold {
  const { mounted, leaving } = useExit(!collapsed, "fast");
  const folded = !mounted;
  const seen = useRef({ folded, open: mounted });
  if (folded) seen.current.folded = true;
  else seen.current.open = true;
  const place = leaving
    ? "opacity-0 transition-opacity duration-fast"
    : folded
      ? seen.current.open && "animate-fold"
      : seen.current.folded && "animate-unfold";
  return { collapsed, folded, place: place || undefined };
}

const FoldContext = createContext<Fold>({ collapsed: false, folded: false, place: undefined });

/** The one fold of the rail, for all it holds: with a timer of its own,
    a part could start to glide a frame before the width. */
export const FoldProvider = FoldContext.Provider;
export const useRail = () => useContext(FoldContext);

/** What glides with the width of the rail. */
export const RAIL_GLIDE = "motion-safe:duration-base";

/** What has a place on one side of the fold only: it closes as the rail
    changes width, so nothing around it jumps. Closed, it is out of
    sight and out of the reading order. */
export function RailFold({ folded, children }: { folded: boolean; children: ReactNode }) {
  return (
    <span
      className={clsx(
        "grid w-full shrink-0 motion-safe:transition-[grid-template-rows]",
        RAIL_GLIDE,
        folded ? "invisible grid-rows-[0fr]" : "grid-rows-[1fr]",
      )}
    >
      <span className="block min-h-0 overflow-hidden">{children}</span>
    </span>
  );
}

/** What the folded rail has no room for: the words of a row, the name of
    the app, the wallet on screen. As the rail folds they fade where they
    stand, then go; the row's own name still says them. */
export function RailLabel({ className, children }: { className?: string; children: ReactNode }) {
  const { collapsed, folded, place } = useRail();
  if (folded) return null;
  return (
    <span
      aria-hidden={collapsed || undefined}
      className={clsx("min-w-0 truncate", place, className)}
    >
      {children}
    </span>
  );
}

/** The mark before the label, one shape per state as on Android: the
    shield checked while Tor carries the connections, struck through
    when it carries none, bare while it waits for a sync, marked when it
    failed, the turning loader while it connects. Amber, not red, for
    the failure: red is the chain's. */
const TOR_MARKS: Record<
  TorActivity["state"],
  { icon: LucideIcon; tone: string }
> = {
  on: { icon: ShieldCheck, tone: "text-confirmed" },
  off: { icon: ShieldOff, tone: "" },
  standby: { icon: Shield, tone: "" },
  connecting: {
    icon: LoaderCircle,
    tone: "text-pending motion-safe:animate-spin",
  },
  failed: { icon: ShieldAlert, tone: "text-pending" },
};

/** Whether the connections go through Tor right now, read from the
    core's transport, never from the settings. Opens the Tor card, in
    Settings › Network.

    `line` shares its line with the date of the sync, `row` has one of
    its own, `icon` is the folded rail's, where the word under the
    shield says which shield it is. */
function TorButton({
  activity,
  shape,
}: {
  activity: TorActivity;
  shape: "line" | "row" | "icon";
}) {
  const openSettings = useUi((state) => state.openSettings);
  const detailId = useId();
  const { label, detail } = torLine(activity);
  const { icon: Icon, tone } = TOR_MARKS[activity.state];
  const failed = activity.state === "failed";
  const icon = shape === "icon";
  return (
    <>
      <RailTip tip={icon ? `${label}. ${detail}` : detail} side={icon ? "right" : "top"}>
        <button
          type="button"
          data-tor={activity.state}
          onClick={() => openSettings("network")}
          aria-label={icon ? label : undefined}
          aria-describedby={detailId}
          className={clsx(
            "flex shrink-0 cursor-pointer items-center rounded-md font-ui font-medium",
            // Inside: the line closes with the fold, which would cut a
            // ring drawn around it.
            "transition-colors focus-visible:-outline-offset-2",
            icon
              ? "h-11 w-11 flex-col justify-center gap-0.5"
              : "gap-2.5 whitespace-nowrap pl-3.5 text-left text-xs",
            shape === "line" && "h-8 pr-2 tall:h-10",
            shape === "row" && "h-8 w-full pr-3",
            failed
              ? "bg-pending/10 text-pending hover:bg-pending/16"
              : "text-muted hover:bg-sunken/60 hover:text-text",
          )}
        >
          <Icon
            size={icon ? 20 : 16}
            strokeWidth={1.5}
            aria-hidden
            data-tor-mark={activity.state}
            className={clsx("shrink-0", !icon && "mr-0.5", tone)}
          />
          {icon ? (
            <span aria-hidden className="text-[11px] leading-[14px] text-muted">
              Tor
            </span>
          ) : (
            <span className={clsx(activity.state === "connecting" && "text-pending")}>{label}</span>
          )}
          {failed && !icon && (
            // Its stroke, narrower than its box, ends on the edge the
            // amounts share.
            <ChevronRight
              size={14}
              strokeWidth={1.5}
              aria-hidden
              className="-mr-[3px] ml-auto shrink-0"
            />
          )}
        </button>
      </RailTip>
      {/* Beside the button, not in it: in it, the sentence would join
        the button's name. */}
      <span id={detailId} className="sr-only">
        {detail}
      </span>
    </>
  );
}

/** Tor at the head of the folded rail's actions. Its room is kept until
    the first answer, so the actions under it stay put. */
export function TorIcon() {
  const activity = useTorActivity().data;
  return (
    <span className="relative flex h-11 w-11 shrink-0">
      {activity && <TorButton activity={activity} shape="icon" />}
    </span>
  );
}

/** What the sync has to say, a line each. While a sync runs, the button
    that started it says "Syncing…" and this adds the date before it, if
    any. */
export function syncLineOf(fresh: Freshness, now: number): string[] {
  const ago = (stamp: SyncStamp) => relativeTime(stamp.at, now);
  switch (fresh.state) {
    case "syncing":
      return fresh.stamp ? [`last sync ${ago(fresh.stamp)}`] : [];
    case "failed":
      return fresh.stamp ? ["Sync failed", `last sync ${ago(fresh.stamp)}`] : ["Sync failed"];
    case "stale":
    case "fresh":
      return [`Synced ${ago(fresh.stamp)}`];
    case "never":
      return ["Never synced"];
  }
}

/** Above the actions: whether the connections go through Tor, and when
    the wallets were last synced. One line while both are settled; a
    state on its way, or a trouble, takes a line of its own, and pushes
    the pages rather than the actions under it.

    Nothing of Tor until its first answer: a guess would be the one
    thing this line must never show. */
export function StatusLine({
  fresh,
  lines,
}: {
  /** Where the sync of the wallets stands; null without a wallet. */
  fresh: Freshness | null;
  lines: string[];
}) {
  const { folded, place } = useRail();
  const activity = useTorActivity().data;
  const settled =
    (!activity || activity.state === "on" || activity.state === "off") &&
    (!fresh || fresh.state === "fresh");
  return (
    <RailFold folded={folded}>
      <span
        className={clsx(
          "relative flex font-ui text-xs font-medium text-muted",
          settled ? "h-8 items-center whitespace-nowrap tall:h-10" : "min-h-8 flex-col gap-1 tall:mb-1",
          place,
        )}
      >
        {activity && <TorButton activity={activity} shape={settled ? "line" : "row"} />}
        {settled && activity && fresh && <span aria-hidden>·</span>}
        {fresh && (
          <SyncLine
            fresh={fresh}
            lines={lines}
            className={
              !activity
                ? "py-2 pl-[42px]"
                : settled
                  ? "pl-2"
                  : // Under Tor's words, close to them; a step lower under
                    // the ground a failure stands on.
                    activity.state === "failed"
                    ? "pb-1.5 pl-[42px] pt-0.5"
                    : "-mt-2 pb-2 pl-[42px]"
            }
          />
        )}
      </span>
    </RailFold>
  );
}

/** The date of the wallets' last sync: text, not a second button. Not
    announced: the page's own line says it when the page dates the data,
    and two would say it twice. The reason of a failure stays on the
    Overview. */
function SyncLine({
  fresh,
  lines,
  className,
}: {
  fresh: Freshness;
  lines: string[];
  /** Where it stands when there is nothing to look at. */
  className: string;
}) {
  const warned = fresh.state === "failed" || fresh.state === "stale" ? fresh.state : null;
  return (
    <span
      data-sync-line={fresh.state}
      className={clsx(
        "flex",
        warned
          ? "min-h-8 gap-3 rounded-md bg-pending/10 py-1.5 pl-3.5 pr-3 text-pending"
          : ["text-muted", className],
      )}
    >
      {warned && (
        // On the first line, at the size of the shield above it.
        <span className="flex shrink-0 [&_svg]:size-4">
          <SyncGlyph state={warned} />
        </span>
      )}
      <span className="flex min-w-0 flex-col">
        {fresh.state === "syncing" ? (
          // The button that says it shows only a turning icon.
          <span>
            Syncing… <span>{lines.join(" · ")}</span>
          </span>
        ) : (
          lines.map((line) => (
            // A line of its own here, the end of a sentence in the
            // tooltip: the capital is this line's.
            <span key={line} className="block first-letter:uppercase">
              {line}
            </span>
          ))
        )}
      </span>
    </span>
  );
}

/** The value under the total: `waiting` keeps its room until the price
    is read, so the pages do not jump when it lands; `none` when there
    is no price to wait for. The price card says why. */
type TotalFiat =
  | { state: "none" }
  | { state: "waiting" }
  | { state: "hidden" }
  | { state: "shown"; text: string };

/** What the wallets of the network hold together, as the rail says it. */
export interface AllWallets {
  amount: string;
  fiat: TotalFiat;
  /** Wallets the amount counts for nothing: they never synced. */
  unsynced: number;
}

/** What every wallet of the network holds together, each coin once: the
    core's total, never a sum made here. Null with one wallet, whose
    balance already says it, and for a total the core could not give,
    rather than a sum it does not vouch for. */
export function useAllWallets(network: Network, walletCount: number): AllWallets | null {
  const several = walletCount > 1;
  const query = useTotalBalance(network, several);
  const { masked, unit, fiatEnabled, fiatCurrency } = useUi();
  const total = query.data;
  // Nothing read yet, or no wallet synced: the zero of the vault is no
  // answer, and the line shows the dash instead; a hidden amount stays
  // hidden either way.
  const known = total !== undefined && total.unsynced < total.wallets;
  const rate = useFiatRate(several);
  const priced = quoteOf(priceReading(rate), fiatCurrency) !== null;
  const value = useFiatValue(known ? total.total_sats : 0, several);
  if (!several || (query.isError && total === undefined)) return null;

  const fiat = (): TotalFiat => {
    if (!fiatEnabled) return { state: "none" };
    if (known && !rate.isPending && !priced) return { state: "none" };
    // Two lines hidden for two lines shown: hiding moves nothing.
    if (masked) return { state: "hidden" };
    if (!known || rate.isPending) return { state: "waiting" };
    return value === null ? { state: "none" } : { state: "shown", text: value };
  };
  return {
    amount: masked ? MASKED : known ? formatAmount(total.total_sats, unit) : UNKNOWN,
    fiat: fiat(),
    unsynced: known ? total.unsynced : 0,
  };
}

/** The total in a sentence: "1.17067652 BTC · €71 973.19". */
export function allWalletsWords({ amount, fiat }: AllWallets): string {
  return fiat.state === "shown" ? `${amount} · ${fiat.text}` : amount;
}

/** The total in the card of the wallet on screen, under its balance. An
    amount too long to stand beside its label goes under it, whole. As
    wide as the open rail, so no line breaks again while the rail folds. */
export function AllWalletsLine({ total: { amount, fiat, unsynced } }: { total: AllWallets }) {
  const { place } = useRail();
  const arrived = fiat.state === "shown" || fiat.state === "hidden";
  const arrive = useSwap(arrived);
  return (
    <span
      data-all-wallets
      className={clsx(
        "mx-3 flex w-[204px] flex-wrap items-baseline justify-between gap-x-2 border-t border-border/60 pb-2 pt-[7px]",
        "text-left font-ui text-xs text-muted",
        place,
      )}
    >
      <span>All wallets</span>
      <span className="ml-auto flex flex-col items-end whitespace-nowrap">
        <span className="tabular text-[13px] font-medium leading-4 text-text [word-spacing:0.08em]">
          {amount}
        </span>
        {fiat.state !== "none" && (
          <span key={String(arrived)} className={clsx("tabular", arrive)}>
            {fiat.state === "shown" ? fiat.text : fiat.state === "hidden" ? MASKED : "\u00a0"}
          </span>
        )}
      </span>
      {unsynced > 0 && (
        <span className="w-full">
          {unsynced === 1 ? "1 wallet not synced yet" : `${unsynced} wallets not synced yet`}
        </span>
      )}
    </span>
  );
}
