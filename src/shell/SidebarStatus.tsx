import { clsx } from "clsx";
import { LoaderCircle } from "lucide-react";
import { useId } from "react";
import { useFiatValue } from "../components/Amount";
import { MASKED, UNKNOWN, formatAmount } from "../lib/format";
import type { Network, TorActivity, TotalBalance } from "../lib/ipc";
import { useTorActivity, useTotalBalance } from "../state/queries";
import { useUi } from "../state/store";

/** What the Tor row says: a short label, and the sentence behind it. */
export function torLine(activity: TorActivity): {
  label: string;
  detail: string;
} {
  switch (activity.state) {
    case "off":
      return {
        label: "Tor off",
        detail: "Your server is reached directly, without Tor.",
      };
    case "standby":
      return {
        label: "Tor not started",
        detail: "Tor starts with the next sync.",
      };
    case "connecting":
      return {
        label:
          activity.percent === null
            ? "Connecting to Tor…"
            : `Connecting to Tor… ${activity.percent}%`,
        detail: "Connections to your server wait for Tor.",
      };
    case "on":
      return {
        label: "Tor on",
        detail:
          activity.via === "embedded"
            ? "Connections go through the built-in Tor."
            : "Connections go through the Tor running on this computer.",
      };
    case "failed":
      return { label: "Tor failed", detail: activity.error };
  }
}

/** The mark before the label: a filled dot when Tor carries the
    connections or failed to, a ring when it carries none, the turning
    loader while it connects. The words say the state; the mark only
    lets the eye find it. */
function TorMark({ activity }: { activity: TorActivity }) {
  if (activity.state === "connecting") {
    return (
      <LoaderCircle
        size={16}
        strokeWidth={1.5}
        aria-hidden
        className="text-pending motion-safe:animate-spin"
      />
    );
  }
  return (
    <span
      aria-hidden
      data-tor-mark={activity.state}
      className={clsx(
        "block size-2 rounded-full",
        activity.state === "on" && "bg-confirmed",
        activity.state === "failed" && "bg-alert",
        (activity.state === "off" || activity.state === "standby") &&
          "border border-muted",
      )}
    />
  );
}

/** Whether the connections go through Tor right now, read from the
    core's transport, never from the settings. Opens the Tor card, in
    Settings › Network. Nothing until the first answer: a guess would
    be the one thing this row must never show. */
export function TorRow({ collapsed }: { collapsed: boolean }) {
  const activity = useTorActivity().data;
  const openSettings = useUi((state) => state.openSettings);
  const detailId = useId();
  if (!activity) return null;
  const { label, detail } = torLine(activity);
  return (
    <>
      <button
        type="button"
        data-tor={activity.state}
        onClick={() => openSettings("network")}
        title={collapsed ? `${label}. ${detail}` : detail}
        aria-label={collapsed ? label : undefined}
        aria-describedby={detailId}
        className={clsx(
          "flex w-full cursor-pointer items-center rounded-md text-left font-ui text-sm font-medium",
          "transition-colors duration-150 hover:bg-sunken/60 hover:text-text",
          activity.state === "failed" ? "text-alert" : "text-muted",
          collapsed ? "h-10 justify-center" : "gap-2.5 px-3 py-2",
        )}
      >
        {/* As wide as the icons of the rows below, so the labels line up. */}
        <span className="inline-flex size-[18px] shrink-0 items-center justify-center">
          <TorMark activity={activity} />
        </span>
        {!collapsed && <span className="truncate">{label}</span>}
      </button>
      {/* Beside the button, not in it: in it, the sentence would join
        the button's name. */}
      <span id={detailId} className="sr-only">
        {detail}
      </span>
    </>
  );
}

/** What every wallet of the network holds together, each coin once,
    above the actions of the rail. Unfolded only: folded, the rail has
    no room for a figure, and the Overview keeps the wallet's own. */
export function AllWallets({
  network,
  walletCount,
}: {
  network: Network;
  walletCount: number;
}) {
  const total = useTotalBalance(network, walletCount > 0).data;
  const masked = useUi((state) => state.masked);
  if (walletCount === 0) return null;
  // Nothing read yet, or no wallet synced: the zero of the vault is no
  // answer, and the line shows the dash instead; a hidden amount stays
  // hidden either way.
  const known = total !== undefined && total.unsynced < total.wallets;
  return (
    <div data-all-wallets className="selectable flex flex-col px-6 pb-3">
      <span className="font-ui text-[11px] text-muted">All wallets</span>
      {known ? (
        <AllWalletsFigure total={total} />
      ) : (
        <Figure text={masked ? MASKED : UNKNOWN} />
      )}
    </div>
  );
}

function AllWalletsFigure({ total }: { total: TotalBalance }) {
  const { masked, unit } = useUi();
  // Asked only once a figure is on screen: a fiat value marks its
  // source for the credit of the page.
  const fiat = useFiatValue(total.total_sats);
  const behind = total.unsynced;
  return (
    <>
      <Figure text={masked ? MASKED : formatAmount(total.total_sats, unit)} />
      {fiat && <span className="tabular text-[11px] text-muted">{fiat}</span>}
      {behind > 0 && (
        <span className="font-ui text-[11px] text-muted">
          {behind === 1
            ? "1 wallet not synced yet"
            : `${behind} wallets not synced yet`}
        </span>
      )}
    </>
  );
}

function Figure({ text }: { text: string }) {
  return (
    <span className="tabular truncate text-[13px] font-medium text-text">
      {text}
    </span>
  );
}
