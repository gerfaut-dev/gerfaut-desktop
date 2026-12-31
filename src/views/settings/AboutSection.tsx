import {
  ClipboardList,
  Compass,
  FlaskConical,
  Info,
  MessageSquareWarning,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/Button";
import { CardFoot } from "../../components/Strip";
import { OpenFailure, useOpenExternal } from "../../components/ExternalLink";
import { Pill } from "../../components/StatusPill";
import { isKind } from "../../lib/ipc";
import { useCheckUpdate } from "../../state/queries";
import { useUi } from "../../state/store";
import { CANDIDATE, updateAddress, useUpdate } from "../../state/update";
import { DiagnosticsDialog } from "./DiagnosticsDialog";
import { SectionCard, SettingRow, Toggle } from "./primitives";

export const APP_VERSION = "0.2.0-rc.4";

/** Every 0.x version is a public beta; the label goes away by itself at
    1.0.0. */
export const BETA = APP_VERSION.startsWith("0.");

/** Where a problem is reported: the site sends it on to the issues of
    this repository. An installed app keeps this address. */
export const ISSUES_URL = "https://gerfaut-wallet.com/issues/desktop";

/** What Gerfaut sends and to whom, on the site. */
export const PRIVACY_URL = "https://gerfaut-wallet.com/privacy";

/** The version, the way to a newer one, and the tour again.

    Every 0.x version is a public beta: the card says so next to the
    version, with one line on what that asks of you and a button to
    report a problem. Both go away by themselves at 1.0.0; the
    diagnostics beside them stay.

    A newer release already known, from the daily check or from an
    earlier press of the button, is offered as soon as the card opens,
    long after its window was closed. Which release that is comes from
    the core. The download button opens an address this app
    names itself, never one the network answered: the file of the kind it
    was installed from, or the download page when that is not certain.

    The check takes the route the syncs take, so with a backend through
    Tor (an onion, or Automatic through Tor) it goes through Tor. When Tor cannot be had nothing is sent, and one
    quiet line says so. */
export function AboutSection() {
  const check = useCheckUpdate();
  const [result, setResult] = useState<"current" | "failed" | null>(null);
  const openTour = useUi((state) => state.openTour);
  const available = useUpdate((state) => state.status?.available ?? null);
  // Null until the core has said: no switch is drawn on a guess.
  const auto = useUpdate((state) => state.status?.automatic ?? null);
  const candidates = useUpdate((state) => state.status?.candidates ?? null);
  const isCandidate = useUpdate((state) => state.status?.is_candidate ?? false);
  const notify = useUpdate((state) => state.status?.notify ?? null);
  const torUnavailable = useUpdate((state) => state.status?.tor_unavailable ?? false);
  const link = useOpenExternal();
  // Said beside the button that was pressed, not at the end of the page.
  const failedOf = (url: string) => (link.failed === url ? url : null);
  const [diagnostics, setDiagnostics] = useState(false);
  /** What the "Get" button opened last, and for which offer: the address
      of a release candidate is not said under a release. */
  const [download, setDownload] = useState<{ url: string; candidate: boolean } | null>(null);
  const downloadFailed =
    download !== null && download.candidate === isCandidate ? failedOf(download.url) : null;

  const get = async () => {
    const url = await updateAddress(isCandidate);
    setDownload({ url, candidate: isCandidate });
    await link.open(url);
  };

  // A status the window could not read at startup is asked again
  // here, where the switch needs it.
  useEffect(() => {
    if (useUpdate.getState().status === null) void useUpdate.getState().load();
  }, []);

  return (
    <>
      <SectionCard
        icon={<Info size={20} strokeWidth={1.5} />}
        title="About"
      >
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-ui text-sm text-text">
          Gerfaut {APP_VERSION}
          {BETA && (
            <Pill
              tone="pending"
              icon={<FlaskConical size={12} strokeWidth={2} aria-hidden className="shrink-0" />}
            >
              Beta
            </Pill>
          )}
          <span className="font-ui text-xs text-muted">for Linux, macOS, and Windows</span>
        </p>
        {/* The diagnostics stay past the beta; the line and the report
            button go with it. */}
        {BETA && (
          <p className="mt-2 max-w-xl font-ui text-xs text-muted">
            This is a public beta. Check addresses and amounts on your signing device, and report
            anything that looks wrong.
          </p>
        )}
        <OpenFailure url={failedOf(ISSUES_URL)} className="mt-4" />
        <CardFoot className="flex flex-wrap gap-2">
          {BETA && (
            <Button variant="primary" onClick={() => void link.open(ISSUES_URL)} icon={MessageSquareWarning}>
              Report a problem
            </Button>
          )}
          <Button
            variant="secondary"
            onTint="strip"
            onClick={() => setDiagnostics(true)}
            icon={ClipboardList}
          >
            Copy diagnostics
          </Button>
        </CardFoot>
        <DiagnosticsDialog open={diagnostics} onClose={() => setDiagnostics(false)} />
      </SectionCard>

      <SectionCard icon={<RefreshCw size={20} strokeWidth={1.5} />} title="Updates">
        <div className="flex flex-col gap-4">
          <SettingRow
            title="Check for updates automatically"
            hint="Asks gerfaut-wallet.com for the latest version at most once a day while Gerfaut is unlocked, through Tor when a backend goes through it, and downloads nothing."
          >
            {auto === null ? (
              // The switch's room, kept so the row does not move when
              // the core answers.
              <span aria-hidden className="block h-6 w-11" />
            ) : (
              <Toggle
                checked={auto}
                onChange={(on) => useUpdate.getState().setAuto(on)}
                label="Check for updates automatically"
              />
            )}
          </SettingRow>
          <SettingRow
            title="Notify me about new versions"
            hint="Once for each version, while Gerfaut is open behind other windows."
          >
            {notify === null || auto === null ? (
              <span aria-hidden className="block h-6 w-11" />
            ) : (
              <Toggle
                checked={auto && notify}
                disabled={!auto}
                onChange={(on) => useUpdate.getState().setNotify(on)}
                label="Notify me about new versions"
              />
            )}
          </SettingRow>
          <SettingRow
            title="Include release candidates"
            hint="Also offers test versions, published before a release. They can have bugs."
          >
            {candidates === null ? (
              <span aria-hidden className="block h-6 w-11" />
            ) : (
              <Toggle
                checked={candidates}
                onChange={(on) => useUpdate.getState().setCandidates(on)}
                label="Include release candidates"
              />
            )}
          </SettingRow>
        </div>
        {torUnavailable && (
          <p role="status" className="mt-1.5 font-ui text-xs text-muted">
            Tor is not available, so the check was not sent.
          </p>
        )}
        <OpenFailure url={available ? downloadFailed : null} className="mt-4" />
        <CardFoot className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {available && (
            <Button variant="primary" onClick={() => void get()}>
              Get {available}
            </Button>
          )}
          {/* Beside "Get" it is the second choice; alone, the card's action. */}
          <Button
            variant={available ? "secondary" : "primary"}
            onTint="strip"
            icon={RefreshCw}
            busy={check.isPending}
            busyLabel="Checking…"
            onClick={() =>
              check.mutate(undefined, {
                onSuccess: (status) => {
                  // The core counts the release found here as seen:
                  // the window has nothing left to announce.
                  useUpdate.getState().record(status);
                  setResult("current");
                },
                onError: (error) => {
                  const tor = isKind(error, "tor");
                  setResult(tor ? null : "failed");
                  // Whether Tor stood in the way is the core's to say.
                  void useUpdate.getState().load();
                },
              })
            }
          >
            Check for updates
          </Button>
          <span role="status" className="font-ui text-xs text-muted">
            {available
              ? `Gerfaut ${available} is available.${isCandidate ? ` ${CANDIDATE}` : ""}`
              : result === "failed"
                ? "Could not check for updates."
                : result === "current"
                  ? "You are up to date."
                  : ""}
          </span>
        </CardFoot>
      </SectionCard>

      <OpenFailure url={failedOf(PRIVACY_URL)} className="" />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={openTour} icon={Compass}>
          Show the welcome tour
        </Button>
        <Button
          variant="secondary"
          onTint
          onClick={() => void link.open(PRIVACY_URL)}
          icon={ShieldCheck}
        >
          Privacy policy
        </Button>
      </div>
    </>
  );
}
