import { listen } from "@tauri-apps/api/event";
import { Download, FlaskConical } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useUi } from "../state/store";
import { CANDIDATE, updateAddress, useUpdate, VERIFY_URL } from "../state/update";
import type { Offer } from "../state/update";
import { APP_VERSION } from "../views/settings/AboutSection";
import { Button } from "./Button";
import { OpenFailure, useOpenExternal } from "./ExternalLink";
import { Modal } from "./Modal";

/** How long the click that brings Gerfaut back to the front may take to
    reach the page, just after the focus. It is no answer to the window of
    a version: after a focus, the version waits that long to open, and one
    already open, left to read how to check the file, is not closed by it. */
export const AFTER_THE_CLICK_MS = 300;

/** Said by the Rust side when a click on a notification brought the window
    above the others without the keyboard, as Windows does from its
    notification center: the page gets no focus then. */
export const RAISED = "window://raised";

/** Says once that a newer Gerfaut is out, and what is new in it.
 *
 *  It opens on the Overview and nowhere else, when the person gets there
 *  or comes back to the window, over nothing else that is open (see
 *  `visit` in `state/update`): never over a broadcast, an export or a
 *  scan, and never under a finger already on its way. The lock takes it
 *  down with the shell.
 *
 *  Whatever closes it closes it for that version: Later, the cross,
 *  Escape, a click beside it, and Download once the browser took the
 *  file. Settings › About still offers it. The focus starts on Later, so
 *  an Enter typed too fast downloads nothing. */
export function UpdateWindow() {
  const offer = useUpdate((state) => state.offer);
  const home = useUi((state) => state.view === "home");
  const { visit, dismiss } = useUpdate.getState();
  const cameBack = useRef(-Infinity);

  useEffect(() => {
    if (!home) return;
    visit();
    let coming: ReturnType<typeof setTimeout> | undefined;
    const back = (event: FocusEvent) => {
      cameBack.current = event.timeStamp;
      clearTimeout(coming);
      coming = setTimeout(visit, AFTER_THE_CLICK_MS);
    };
    window.addEventListener("focus", back);
    const raised = listen(RAISED, visit).catch(() => undefined);
    return () => {
      clearTimeout(coming);
      window.removeEventListener("focus", back);
      // A listener that cannot be removed, because the bridge is already
      // gone, is a listener nobody will call.
      void raised.then((stop) => stop?.()).catch(() => {});
    };
  }, [home, visit]);

  // Taken down unanswered, by the lock: it is not closed, and opens
  // again at the next visit.
  useEffect(() => () => useUpdate.setState({ offer: null }), []);

  return (
    <Modal
      open={offer !== null}
      onClose={dismiss}
      title={offer ? `Gerfaut ${offer.version} is available` : ""}
      width={480}
      centered
      answers={(pressedAt) => pressedAt - cameBack.current > AFTER_THE_CLICK_MS}
    >
      {offer && <Offered key={offer.version} offer={offer} onClose={dismiss} />}
    </Modal>
  );
}

function Offered({ offer, onClose }: { offer: Offer; onClose: () => void }) {
  const link = useOpenExternal();
  const heading = useId();
  const [asked, setAsked] = useState(false);

  const download = async () => {
    if (asked) return;
    setAsked(true);
    // Nothing opened it: the window stays, with the address to copy.
    if (await link.open(await updateAddress(offer.candidate))) onClose();
    else setAsked(false);
  };

  return (
    <div className="font-ui text-sm leading-normal text-text">
      {offer.candidate && (
        <p className="mb-3 flex gap-2 rounded-md bg-sunken px-3 py-2.5">
          <span className="flex h-[21px] shrink-0 items-center">
            <FlaskConical size={16} strokeWidth={1.5} aria-hidden />
          </span>
          {CANDIDATE}
        </p>
      )}
      {offer.notes.length > 0 ? (
        <>
          <p id={heading} className="text-muted">
            New in this version
          </p>
          {/* Plain text, whatever it says. The role is said out loud:
              WebKit takes it off a list drawn without its markers. */}
          <ul role="list" aria-labelledby={heading} className="mt-1">
            {offer.notes.map((line) => (
              <li key={line} className="flex py-1 last:pb-0">
                <span aria-hidden className="w-[1em] shrink-0 text-muted">
                  •
                </span>
                <span className="min-w-0 text-pretty break-words">{line}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-muted">
          You are running <span className="tabular">{APP_VERSION}</span>.
        </p>
      )}
      {/* Download hands over the file without its page, which says how to
          check it. Reading that is no answer: the window stays. */}
      <button
        type="button"
        onClick={() => void link.open(VERIFY_URL)}
        className="mt-3 rounded-sm text-muted underline underline-offset-4 hover:text-text"
      >
        Verify your download
      </button>
      <OpenFailure url={link.failed} className="mt-4" />
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" data-autofocus onClick={onClose}>
          Later
        </Button>
        <Button variant="primary" icon={Download} onClick={() => void download()}>
          Download
        </Button>
      </div>
    </div>
  );
}
