// Knowing that a newer Gerfaut exists, and saying so once.
//
// The core decides all of it and keeps it in the vault: when the app
// asks on its own (at most once a day, never within a day of the
// first session, and a day Tor is needed and not running does not
// count), which release is worth announcing (a release candidate only
// to who asked for them) and which one the user closed. This store holds what the core said last,
// and tells it when the window is unlocked and when the user answers.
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
// No address the network answers is ever opened: a version is
// downloaded from `RELEASES_URL` or `CANDIDATE_URL`, written here. Behind the lock nothing
// here runs, and the commands refuse.

import { useEffect } from "react";
import { create } from "zustand";
import { ipc, type UpdateStatus } from "../lib/ipc";
import { useLock } from "./lock";

/** Where a release is downloaded from: the download page of the site. */
export const RELEASES_URL = "https://gerfaut-wallet.com/download";

/** Where a release candidate is downloaded from, since the download page
    only has releases: the site sends it on to the candidate being
    tested. An installed app keeps this address. */
export const CANDIDATE_URL = "https://gerfaut-wallet.com/candidate/desktop";

/** What is said beside a version that is a release candidate. */
export const CANDIDATE = "Release candidate, for testing.";

/** How often an open window tells the core it is still open, so that
    a day gone by brings the next check. */
const TICK_MS = 60 * 60 * 1000;

interface UpdateState {
  /** What the core said last; null until it has said anything. */
  status: UpdateStatus | null;
  /** The notice sent the user to About: the card takes the focus. */
  arriving: boolean;
  /** A session the window opened is on its way to the core. */
  checking: boolean;

  /** Reads what the core says, asking the site nothing. A core that does
      not answer, or answers from behind the lock, leaves everything as
      it was. */
  load: () => Promise<void>;
  /** The window is unlocked: the core checks if a check is due, and
      says what to announce. Never throws. */
  session: () => Promise<void>;
  /** Takes what the button's check answered. */
  record: (status: UpdateStatus) => void;
  setAuto: (auto: boolean) => void;
  /** Offers release candidates too, or releases only. The site is asked
      nothing: the core answers from its last check. */
  setCandidates: (candidates: boolean) => void;
  /** Closes the notice on the release it announces. */
  dismiss: () => void;
  setArriving: (arriving: boolean) => void;
}

export const useUpdate = create<UpdateState>((set, get) => ({
  status: null,
  arriving: false,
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
      if (!useLock.getState().locked) set({ status });
    } catch {
      // Locked meanwhile, or a core that did not answer: nothing to say.
    } finally {
      set({ checking: false });
    }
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

  dismiss: () => {
    const { status } = get();
    const version = status?.announce;
    if (!status || !version) return;
    set({ status: { ...status, announce: null } });
    // What the core kept is the truth: a vault that could not write it
    // brings the notice back.
    void ipc
      .dismissUpdate(version)
      .catch(() => {})
      .then(() => get().load());
  },

  setArriving: (arriving) => set({ arriving }),
}));

/** Opens a session while `enabled`, which is while the app is unlocked:
    once as it becomes true, so at every unlock, then every hour an open
    window stays open. A release already known shows at once, before
    any check is answered. */
export function useUpdateCheck(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const run = () => {
      if (live) void useUpdate.getState().session();
    };
    void useUpdate.getState().load().then(run);
    const timer = setInterval(run, TICK_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [enabled]);
}
