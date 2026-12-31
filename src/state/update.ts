// Knowing that a newer Gerfaut exists, and saying so once.
//
// The core decides all of it and keeps it in the vault: when the app
// asks on its own (at most once a day, never within a day of the
// first session, and a day Tor is needed and not running does not
// count), which release is worth announcing (a release candidate only
// to who asked for them), what is new in it, and which one the user
// closed. This store holds what the core said last, tells it when the
// window is unlocked and when the user answers, and decides the moment
// the version is said: in a window on the Overview, or in a system
// notification while Gerfaut is not the window in front.
//
// The check asks the site (gerfaut-wallet.com/releases/desktop.json) for
// the latest release and nothing else: no identifier goes with it, nor
// whether release candidates are wanted, but the site sees the address
// it comes from. It takes the route the syncs
// take: with a backend through Tor the core sends it through Tor, and when
// Tor cannot be had it
// sends nothing and says so. The check of a session never starts the
// built-in Tor for itself: it goes through the system's Tor or the one
// a sync or Live brought up, or waits for the next hour. The button in
// Settings › About goes the same way, and may start Tor.
//
// No address the network answers is ever opened: the Rust side names the
// file to download (src-tauri/src/links.rs), or `RELEASES_URL` or
// `CANDIDATE_URL` when it cannot tell which. Behind the lock nothing
// here runs, and the commands refuse.

import { useEffect } from "react";
import { create } from "zustand";
import { ipc, type UpdateStatus } from "../lib/ipc";
import { downloadAddress } from "../lib/links";
import { useLock } from "./lock";
import { useUi } from "./store";

/** The files of the latest release: the download page of the site. */
export const RELEASES_URL = "https://gerfaut-wallet.com/download";

/** The files of the release candidate: the site leads to the one being
    tested. An installed app keeps this address. */
export const CANDIDATE_URL = "https://gerfaut-wallet.com/candidate/desktop";

/** How to check the file once it is downloaded: that section of the
    download page. An installed app keeps this address. */
export const VERIFY_URL = "https://gerfaut-wallet.com/download#verify";

/** What is said beside a version that is a release candidate. */
export const CANDIDATE = "Release candidate, for testing.";

/** What the browser opens to get a version: the file of the kind
    Gerfaut was installed from, or the page that lists them all. Named
    by this app, whatever the network answered. */
export function updateAddress(candidate: boolean): Promise<string> {
  return downloadAddress(candidate).catch(() => (candidate ? CANDIDATE_URL : RELEASES_URL));
}

/** What is open over the page, and what a window must not come over. */
const OPEN_OVER_THE_PAGE =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** A version as the window shows it: what the core said as it opened,
    which a check answered meanwhile does not change on screen. */
export interface Offer {
  version: string;
  candidate: boolean;
  notes: string[];
}

/** How often an open window tells the core it is still open, so that
    a day gone by brings the next check. */
const TICK_MS = 60 * 60 * 1000;

interface UpdateState {
  /** What the core said last; null until it has said anything. */
  status: UpdateStatus | null;
  /** The version the window is open on; null while it is closed. */
  offer: Offer | null;
  /** A session the window opened is on its way to the core. */
  checking: boolean;

  /** Reads what the core says, asking the site nothing. A core that does
      not answer, or answers from behind the lock, leaves everything as
      it was. */
  load: () => Promise<void>;
  /** The window is unlocked: the core checks if a check is due, and
      says what to announce. A version it finds waits for the next visit
      to open, and is notified when Gerfaut is not in front. Never
      throws. */
  session: () => Promise<void>;
  /** The person got to the Overview, or came back to it: a version
      known by now opens its window. Only there, and only over nothing
      else, so a page added later is kept clear of it from the start. */
  visit: () => void;
  /** Takes what the button's check answered. */
  record: (status: UpdateStatus) => void;
  setAuto: (auto: boolean) => void;
  /** Offers release candidates too, or releases only. The site is asked
      nothing: the core answers from its last check. */
  setCandidates: (candidates: boolean) => void;
  /** Turns the system notification of a new version on or off. */
  setNotify: (notify: boolean) => void;
  /** Closes the window, for the version it is open on. */
  dismiss: () => void;
}

export const useUpdate = create<UpdateState>((set, get) => ({
  status: null,
  offer: null,
  checking: false,

  load: async () => {
    try {
      const status = await ipc.updateStatus();
      if (!useLock.getState().locked) set({ status });
    } catch {
      // Nothing read, nothing known: no notice.
    }
  },

  session: async () => {
    if (get().checking) return;
    // A lock that fell meanwhile ends it here, with nothing sent.
    if (useLock.getState().locked) return;
    set({ checking: true });
    try {
      const status = await ipc.updateSession();
      if (useLock.getState().locked) return;
      set({ status });
      // In front, the person is about to see the window.
      if (status.notice !== null && !document.hasFocus()) await ipc.notifyUpdate();
    } catch {
      // Locked meanwhile, or a core that did not answer: nothing to say.
    } finally {
      set({ checking: false });
    }
  },

  visit: () => {
    const { status, offer } = get();
    if (!status || status.announce === null || offer || useLock.getState().locked) return;
    const { view, tour } = useUi.getState();
    if (view !== "home" || tour === "open") return;
    if (document.querySelector(OPEN_OVER_THE_PAGE)) return;
    set({
      offer: {
        version: status.announce,
        candidate: status.is_candidate,
        notes: status.notes,
      },
    });
  },

  record: (status) => set({ status }),

  setAuto: (auto) => {
    const { status } = get();
    if (status) set({ status: { ...status, automatic: auto } });
    void ipc
      .setUpdateAutomatic(auto)
      .then(() => (auto ? get().session() : get().load()))
      .catch(() => get().load());
  },

  setCandidates: (candidates) => {
    const { status } = get();
    if (status) set({ status: { ...status, candidates } });
    // Kept or not, what the core says next is what to offer.
    void ipc
      .setUpdateCandidates(candidates)
      .catch(() => {})
      .then(() => get().load());
  },

  setNotify: (notify) => {
    const { status } = get();
    if (status) set({ status: { ...status, notify } });
    void ipc
      .setUpdateNotify(notify)
      .catch(() => {})
      .then(() => get().load());
  },

  dismiss: () => {
    const { status, offer } = get();
    if (!offer) return;
    set({ offer: null, status: status && { ...status, announce: null, notice: null } });
    // What the core kept is the truth: a vault that could not write it
    // brings the window back at the next visit.
    void ipc
      .dismissUpdate(offer.version)
      .catch(() => {})
      .then(() => get().load());
  },
}));

/** Opens a session while `enabled`, which is while the app is unlocked:
    once as it becomes true, so at every unlock, then every hour an open
    window stays open. A version already known opens its window at once,
    before any check is answered; one found by the check waits. */
export function useUpdateCheck(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const run = () => {
      if (live) void useUpdate.getState().session();
    };
    void useUpdate
      .getState()
      .load()
      .then(() => {
        if (live) useUpdate.getState().visit();
        run();
      });
    const timer = setInterval(run, TICK_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [enabled]);
}
