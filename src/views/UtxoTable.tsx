import { clsx } from "clsx";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Copy } from "lucide-react";
import { useState } from "react";
import type { UtxoInfo } from "../lib/ipc";
import { MASKED, formatAmount, truncateMiddle } from "../lib/format";
import { useFiatValue } from "../components/Amount";
import { EmptyState } from "../components/EmptyState";
import { SETTLED } from "../components/ConfirmationPie";
import { HEADER_CELL, StateCell } from "../components/StateCell";
import { useClipboard } from "../state/clipboard";
import { useUi } from "../state/store";

type SortKey = "amount" | "age";
type Sort = { key: SortKey; dir: "ascending" | "descending" } | null;

/** 31px and the 1px hairline: a header of 32px. */
const TH = clsx(
  "h-[31px] border-b border-border bg-surface px-3 py-0 text-left align-middle",
  HEADER_CELL,
);

/** Under 760px of table, the outpoint gives its room to the address:
    both cut in the middle no longer fit beside the figures. */
const OUTPOINT = "@max-[760px]:hidden";

/** Age as a coin tells it: the count of confirmations under six, then
    its depth in blocks, with no hour made up. A screen reader hears the
    count in words, never the short form. */
function Age({ confirmations }: { confirmations: number }) {
  if (confirmations === 0) return <>In mempool</>;
  if (confirmations < SETTLED) {
    return (
      <span className="relative">
        <span aria-hidden>{`${confirmations} conf`}</span>
        <span className="sr-only">{`${confirmations} confirmations`}</span>
      </span>
    );
  }
  return <>{`${confirmations.toLocaleString("en-US")} blocks`}</>;
}

/** Dense UTXO table at 40px a row: amount and fiat in columns of their
    own on one line, identifiers as bare mono text whose copy icon shows
    on row hover and on focus, Amount and Age sortable, the state first
    with the same check rule as the transactions. */
export function UtxoTable({ utxos }: { utxos: UtxoInfo[] }) {
  const { fiatEnabled, masked } = useUi();
  const [sort, setSort] = useState<Sort>(null);

  if (utxos.length === 0) {
    return (
      <EmptyState
        title="No unspent outputs"
        hint="UTXOs appear here as soon as the wallet holds coins."
      />
    );
  }

  const showFiat = fiatEnabled && !masked;
  const rows = sort
    ? [...utxos].sort((a, b) => {
        const d =
          sort.key === "amount" ? a.value_sats - b.value_sats : a.confirmations - b.confirmations;
        return sort.dir === "ascending" ? d : -d;
      })
    : utxos;
  // None, then descending, then ascending, then back to the core's order.
  const cycle = (key: SortKey) =>
    setSort((s) =>
      s?.key !== key
        ? { key, dir: "descending" }
        : s.dir === "descending"
          ? { key, dir: "ascending" }
          : null,
    );

  const sortHeader = (key: SortKey, label: string, width: string) => {
    const dir = sort?.key === key ? sort.dir : undefined;
    const Arrow = dir === "ascending" ? ArrowUp : dir === "descending" ? ArrowDown : ArrowUpDown;
    return (
      <th scope="col" aria-sort={dir ?? "none"} className={clsx(TH, width, "text-right")}>
        <button
          type="button"
          onClick={() => cycle(key)}
          className="inline-flex h-[31px] cursor-pointer flex-row-reverse items-center gap-1 uppercase hover:text-text focus-visible:outline-offset-[-2px]"
        >
          {label}
          <Arrow
            size={12}
            strokeWidth={2}
            aria-hidden
            className={dir ? "opacity-100" : "opacity-60"}
          />
        </button>
      </th>
    );
  };

  // The widths ride on the header cells, which a fixed table reads:
  // a column hidden by the table's width then takes its width away.
  return (
    <div className="@container">
      <table className="w-full table-fixed border-separate border-spacing-0">
        {/* Pinned while long lists scroll under it, on an opaque paint. */}
        <thead className="sticky top-0 z-10">
          <tr>
            <th scope="col" className={clsx(TH, "w-[112px]")}>
              Status
            </th>
            {sortHeader("amount", "Amount", "w-[152px]")}
            {showFiat && (
              <th scope="col" className={clsx(TH, "w-[112px] text-right")}>
                Value
              </th>
            )}
            <th scope="col" className={TH}>
              Address
            </th>
            <th scope="col" className={clsx(TH, OUTPOINT)}>
              Outpoint
            </th>
            {sortHeader("age", "Age", "w-[120px]")}
          </tr>
        </thead>
        <tbody>
          {rows.map((utxo) => (
            <UtxoRow key={`${utxo.txid}:${utxo.vout}`} utxo={utxo} showFiat={showFiat} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UtxoRow({ utxo, showFiat }: { utxo: UtxoInfo; showFiat: boolean }) {
  const { masked, unit } = useUi();
  const fiat = useFiatValue(utxo.value_sats);
  return (
    <tr className="group/row h-10 transition-colors hover:bg-sunken/60 [&>td]:h-10 [&>td]:py-0 [&>td]:shadow-[inset_0_-1px_0_var(--color-border)] last:[&>td]:shadow-none">
      <td className="px-3">
        <StateCell status={utxo.status} confirmations={utxo.confirmations} />
      </td>
      <td className="truncate px-3 text-right tabular text-[13px] font-medium text-text">
        <span className="selectable">{masked ? MASKED : formatAmount(utxo.value_sats, unit)}</span>
      </td>
      {showFiat && (
        <td className="truncate px-3 text-right tabular text-[13px] text-muted">{fiat ?? ""}</td>
      )}
      <td className="px-3">
        {utxo.address ? (
          <CopyText value={utxo.address} what="address" head={8} />
        ) : (
          <span className="font-ui text-[13px] text-muted">n/a</span>
        )}
      </td>
      <td className={clsx("px-3", OUTPOINT)}>
        <CopyText value={`${utxo.txid}:${utxo.vout}`} what="outpoint" head={8} />
      </td>
      <td className="truncate px-3 text-right tabular text-[13px] text-muted">
        <Age confirmations={utxo.confirmations} />
      </td>
    </tr>
  );
}

/** An identifier as bare mono text, cut in the middle; the whole cell
    height is its copy target, the icon shows on row hover and on focus. */
function CopyText({ value, what, head }: { value: string; what: string; head: number }) {
  const clipboard = useClipboard();
  return (
    <button
      type="button"
      onClick={() => void clipboard.copy(value)}
      title={value}
      aria-label={`Copy ${what}`}
      className="group/copy flex h-10 w-full min-w-0 cursor-pointer items-center gap-1.5 font-data text-[13px] text-muted hover:text-text focus-visible:outline-offset-[-2px]"
    >
      {/* A fixed cut, one ellipsis and no gap: a head cut to the room
          there is left the part of a glyph cell the ellipsis missed. */}
      <span className="min-w-0 whitespace-nowrap">{truncateMiddle(value, head, 6)}</span>
      {clipboard.copied ? (
        <Check size={14} strokeWidth={1.5} aria-hidden className="shrink-0 text-confirmed" />
      ) : (
        <Copy
          size={14}
          strokeWidth={1.5}
          aria-hidden
          className="shrink-0 opacity-0 group-hover/row:opacity-100 group-focus-visible/copy:opacity-100"
        />
      )}
    </button>
  );
}
