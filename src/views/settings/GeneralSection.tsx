import { Coins, Monitor, Moon, Sun, SunMoon } from "lucide-react";
import { Button } from "../../components/Button";
import { Notice } from "../../components/Notice";
import { Select } from "../../components/Select";
import type { CurrencyEntry, PriceTable, PriceTrouble } from "../../lib/ipc";
import { formatCurrency, relativeTime } from "../../lib/format";
import {
  priceReading,
  quoteOf,
  useFiatRate,
  usePriceTable,
  useRetryPrice,
} from "../../state/queries";
import { useNow } from "../../state/clock";
import { useUi } from "../../state/store";
import type { ThemePref } from "../../state/store";
import { SectionCard, Segmented, SettingRow, Toggle } from "./primitives";

/** How the app reads: amounts and theme. */
export function GeneralSection() {
  return (
    <>
      <DisplayCard />
      <AppearanceCard />
    </>
  );
}

/** Unit, fiat value and currency: how amounts read. */
function DisplayCard() {
  const {
    unit,
    setUnit,
    fiatEnabled,
    setFiatEnabled,
    fiatCurrency,
    setFiatCurrency,
  } = useUi();
  // What is on offer, in the core's order.
  const table = usePriceTable().data;
  const chosen = table?.currencies.find((entry) => entry.currency === fiatCurrency);

  return (
    <SectionCard icon={<Coins size={20} strokeWidth={1.5} />} title="Display">
      <div className="flex flex-col gap-4">
        <SettingRow title="Unit" hint="Applies to every amount in the app.">
          <Segmented
            label="Amount unit"
            value={unit}
            onChange={setUnit}
            options={[
              { value: "btc", label: "BTC" },
              { value: "sats", label: "sats" },
            ]}
          />
        </SettingRow>
        <SettingRow
          title="Fiat value"
          hint="Shows the fiat value next to every amount."
        >
          <Toggle checked={fiatEnabled} onChange={setFiatEnabled} label="Show fiat value" />
        </SettingRow>
        <SettingRow title="Currency">
          <Select
            id="fiat-currency"
            label="Fiat currency"
            size="sm"
            // The list is wider than the field, which ends its row at the
            // card's right edge: kept to that edge, it opens leftwards
            // instead of running past the card and the window.
            align="end"
            className="w-40"
            value={fiatCurrency}
            onChange={setFiatCurrency}
            options={(table?.currencies ?? []).map((entry) => ({
              value: entry.currency,
              label: entry.code,
              hint: entry.name,
            }))}
          />
        </SettingRow>
        {table && <SettingRow title="Price source" hint={sourceText(table, chosen)} />}
        {fiatEnabled && <RatePreview />}
      </div>
    </SectionCard>
  );
}

/** Who gives the price, in the order they are asked, and for a currency
    they do not quote who gives its exchange rate: whoever is named here
    is who a request goes to. */
function sourceText(table: PriceTable, chosen: CurrencyEntry | undefined): string {
  const sources = table.sources.map((entry) => entry.label).join(", then ");
  const asked = `${sources} if it does not answer.`;
  return chosen?.converted
    ? `${asked} ${chosen.code} is converted from US dollars at the daily rate from ${table.rates_label}.`
    : asked;
}

/** The theme: light by default, dark, or the system's. */
function AppearanceCard() {
  const { theme, setTheme } = useUi();

  return (
    <SectionCard icon={<SunMoon size={20} strokeWidth={1.5} />} title="Appearance">
      <SettingRow title="Theme">
        <Segmented
          label="Theme"
          value={theme}
          onChange={(value) => setTheme(value as ThemePref)}
          options={[
            {
              value: "light",
              label: "Light",
              icon: <Sun size={16} strokeWidth={1.5} />,
            },
            {
              value: "dark",
              label: "Dark",
              icon: <Moon size={16} strokeWidth={1.5} />,
            },
            {
              value: "system",
              label: "System",
              icon: <Monitor size={16} strokeWidth={1.5} />,
            },
          ]}
        />
      </SettingRow>
    </SectionCard>
  );
}

function RatePreview() {
  const reading = priceReading(useFiatRate());
  const { fiatCurrency } = useUi();
  const now = useNow();
  // The line says what the amounts do: the same quote, by the same
  // rule. A kept quote reads like a fresh one, its age growing from
  // `quote.at`: one failure says nothing, the core keeps the price.
  const quote = quoteOf(reading, fiatCurrency);
  // Only a trouble the core calls lasting is said: two rounds in a row
  // without a price, or Tor missing.
  const trouble =
    reading && reading.state !== "fresh" && reading.trouble.lasting ? reading.trouble : null;
  return (
    <div className="flex flex-col gap-2">
      {quote ? (
        // The price itself, not a wallet's amount: it stays what
        // bitcoin fetches whichever network is open.
        <p className="tabular text-xs text-muted">
          1 BTC = {formatCurrency(quote.rate, fiatCurrency)} · updated{" "}
          {relativeTime(quote.at, now)}
        </p>
      ) : (
        !trouble && <p className="font-ui text-xs text-muted">Fetching the current price…</p>
      )}
      {trouble && <PriceTroubleNote trouble={trouble} kept={quote !== null} nowMs={now} />}
    </div>
  );
}

/** What sources that keep failing mean for the amounts, and what the
    person can do about it. */
function PriceTroubleNote({
  trouble,
  kept,
  nowMs,
}: {
  trouble: PriceTrouble;
  /** Whether the amounts still use a kept quote. */
  kept: boolean;
  nowMs: number;
}) {
  const { retry, isPending } = useRetryPrice();
  const { what, until } = said(trouble);
  const sentences = [
    what,
    kept ? `Amounts use the last price ${until}` : `Amounts show without fiat ${until}`,
  ];
  if (!trouble.retry) {
    // They asked for the wait: a button would send nothing, so the note
    // says when the core asks again.
    sentences.push(`Gerfaut asks again ${waitText(trouble.next_try, nowMs)}.`);
  }
  return (
    // No live region: the note comes on its own after two failures, and
    // its wait changes every minute, which a screen reader would read
    // out each time. Its button carries the state of a retry.
    <Notice tone="info">
      {sentences.join(" ")}
      {trouble.retry && (
        // Below the sentence, at the right, as the mobile's note puts
        // its actions: the sentence keeps the whole width.
        <div className="mt-2 flex justify-end">
          <Button
            variant="secondary"
            size="sm"
            onTint
            busy={isPending}
            busyLabel="Trying…"
            onClick={retry}
          >
            Try again
          </Button>
        </div>
      )}
    </Notice>
  );
}

/** What went wrong, and what ends it. Without an exchange rate the
    price sources may well answer: the note does not blame them. */
function said({ kind, lacks }: PriceTrouble): { what: string; until: string } {
  if (kind === "tor") {
    return { what: "Tor is not available, so no price was asked.", until: "until Tor is back." };
  }
  if (lacks === "exchange_rate") {
    return {
      what: {
        rate_limited: "The exchange rate source is limiting requests from this connection.",
        unreachable: "The exchange rate source is not answering.",
        refused: "The exchange rate source refused the request.",
      }[kind],
      until: "until it answers.",
    };
  }
  return {
    what: {
      rate_limited: "The price sources are limiting requests from this connection.",
      unreachable: "The price sources are not answering.",
      refused: "The price sources refused the request.",
    }[kind],
    until: "until one answers.",
  };
}

/** "in N min" to `nextTry`, rounded up, or "in a minute" under one. */
function waitText(nextTry: number, nowMs: number): string {
  const seconds = nextTry - nowMs / 1000;
  return seconds < 60 ? "in a minute" : `in ${Math.ceil(seconds / 60)} min`;
}
