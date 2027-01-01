import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UpdateStatus } from "../lib/ipc";
import { useLock } from "../state/lock";
import { useUi } from "../state/store";
import { CANDIDATE_URL, RELEASES_URL, useUpdate, VERIFY_URL } from "../state/update";
import { renderApp, SETTINGS } from "../test/app";
import { APP_VERSION } from "../views/settings/AboutSection";
import { AFTER_THE_CLICK_MS, RAISED } from "./UpdateWindow";

const { openLink, downloadAddress } = vi.hoisted(() => ({
  openLink: vi.fn(),
  downloadAddress: vi.fn<(candidate: boolean) => Promise<string>>(),
}));
vi.mock("../lib/links", () => ({ openLink, downloadAddress }));

/** What the Rust side names on a computer that took the .deb. */
const DEB = "https://gerfaut-wallet.com/get/desktop/linux-deb";
const CANDIDATE_DEB = "https://gerfaut-wallet.com/get/candidate/desktop/linux-deb";

/** What a check finds: a newer release, nothing newer, or no answer.
    Which release is newer, when a check is due and what was closed are
    the core's to decide, and tested there: this one only does what the
    test tells it, so that the screens can be held to what it says. */
type User = ReturnType<typeof userEvent.setup>;
type Finding = string | null | "offline" | "no-tor";

interface Core {
  /** What the next check finds. */
  finds: Finding;
  /** A session asks the site: the core found a check due. */
  due: boolean;
  automatic: boolean;
  /** Release candidates are offered too. */
  candidates: boolean;
  /** The newer release known. */
  available: string | null;
  /** The release candidate known, newer than that release. */
  candidate: string | null;
  /** What is new in the version offered, signed. */
  notes: string[];
  /** The release the window was closed on. */
  dismissed: string | null;
  notify: boolean;
  /** The version said last in a system notification. */
  notified: string | null;
  torUnavailable: boolean;
  /** How many sessions the window opened, counted as they are asked:
      one asked behind the lock counts too, refused or not. */
  sessions: number;
  /** How many times the site was asked. */
  checks: number;
  /** The app lock is set and the window has not been unlocked yet. */
  locked: boolean;
  /** The core answers nothing about releases. */
  silent: boolean;
}

function statusOf(core: Core): UpdateStatus {
  const isCandidate = core.candidates && core.candidate !== null;
  const available = isCandidate ? core.candidate : core.available;
  const announce = core.automatic && available !== core.dismissed ? available : null;
  return {
    automatic: core.automatic,
    candidates: core.candidates,
    announce,
    available,
    is_candidate: isCandidate,
    notes: available === null ? [] : core.notes,
    notify: core.notify,
    notice: core.notify && announce !== core.notified ? announce : null,
    tor_unavailable: core.torUnavailable,
  };
}

const NOTES = ["Tapsigner and Satscard are recognized", "Faster first sync over Electrum"];

const LOCKED = { kind: "locked", message: "Gerfaut is locked." };
const SILENT = { kind: "internal", message: "no answer" };

/** A vault with no wallet, which is all the window needs, and a core
    that answers about releases as `options` say. */
function mockCore(options: Partial<Core> & { lock?: boolean } = {}): Core {
  const { lock, ...rest } = options;
  const core: Core = {
    finds: "0.2.0",
    due: true,
    automatic: true,
    candidates: false,
    available: null,
    candidate: null,
    notes: NOTES,
    dismissed: null,
    notify: true,
    notified: null,
    torUnavailable: false,
    sessions: 0,
    checks: 0,
    locked: lock ?? false,
    silent: false,
    ...rest,
  };
  /** One request to the site, as the core would make it. */
  const ask = () => {
    if (core.finds === "no-tor") {
      core.torUnavailable = true;
      return false;
    }
    core.checks += 1;
    core.torUnavailable = false;
    if (core.finds !== "offline") core.available = core.finds;
    return true;
  };
  mockIPC((cmd, args) => {
    const payload = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "get_settings":
        return {
          ...SETTINGS,
          app_lock: lock ? { kind: "pin", biometric: false } : null,
        };
      case "verify_app_lock":
        core.locked = false;
        return { unlocked: true, failures: 0, retry_after_secs: 0 };
      case "lock_app":
        core.locked = true;
        return undefined;
      case "list_wallets":
        return [];
      case "set_app_pref":
        return undefined;
      case "update_status":
        if (core.locked) return Promise.reject(LOCKED);
        if (core.silent) return Promise.reject(SILENT);
        return statusOf(core);
      case "update_session":
        core.sessions += 1;
        if (core.locked) return Promise.reject(LOCKED);
        if (core.silent) return Promise.reject(SILENT);
        if (core.automatic && core.due && ask()) core.due = false;
        return statusOf(core);
      case "check_update": {
        if (core.locked) return Promise.reject(LOCKED);
        if (!ask()) return Promise.reject({ kind: "tor", message: "tor: no proxy answers" });
        if (core.finds === "offline") {
          return Promise.reject({ kind: "sync", message: "releases: error sending request" });
        }
        // The answer is on screen: the core counts it as seen.
        core.dismissed = statusOf(core).available;
        return statusOf(core);
      }
      case "dismiss_update":
        if (core.locked) return Promise.reject(LOCKED);
        core.dismissed = String(payload.version);
        return undefined;
      case "set_update_automatic":
        if (core.locked) return Promise.reject(LOCKED);
        core.automatic = Boolean(payload.automatic);
        return undefined;
      case "set_update_candidates":
        if (core.locked) return Promise.reject(LOCKED);
        core.candidates = Boolean(payload.candidates);
        return undefined;
      case "set_update_notify":
        if (core.locked) return Promise.reject(LOCKED);
        core.notify = Boolean(payload.notify);
        return undefined;
      case "notify_update":
        if (core.locked) return Promise.reject(LOCKED);
        core.notified = statusOf(core).notice ?? core.notified;
        return undefined;
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  }, { shouldMockEvents: true });
  return core;
}

const NAME = /^Gerfaut .* is available$/;
const offer = () => screen.queryByRole("dialog", { name: NAME });
const findOffer = () => screen.findByRole("dialog", { name: NAME });

/** The window opened on the Overview, closed to get to the rest. */
async function later(user: User) {
  await user.click(within(await findOffer()).getByRole("button", { name: "Later" }));
  await waitFor(() => expect(offer()).not.toBeInTheDocument());
}

/** An hour later: the check is due, and finds `version`. */
async function checkFinds(core: Core, version: string) {
  core.finds = version;
  core.due = true;
  await act(() => useUpdate.getState().session());
}

/** The person comes back to the window from another one, long enough for
    a version to have opened, had one been known. */
async function comeBack() {
  fireEvent.focus(window);
  await act(() => new Promise((resolve) => setTimeout(resolve, AFTER_THE_CLICK_MS + 20)));
}

/** The app is up and its session has been answered. */
async function settled(core: Core, sessions = 1) {
  expect(await screen.findByText("No wallets watched yet")).toBeInTheDocument();
  await waitFor(() => expect(core.sessions).toBe(sessions));
  await waitFor(() => expect(useUpdate.getState().checking).toBe(false));
}

function reset() {
  useLock.setState({ lock: null, locked: false, seen: false });
  useUi.setState({ view: "home", settingsSection: "general", toast: null });
  useUpdate.setState({ status: null, offer: null, checking: false });
}

beforeEach(() => {
  reset();
  openLink.mockReset();
  downloadAddress.mockReset();
  downloadAddress.mockImplementation(async (candidate) => (candidate ? CANDIDATE_DEB : DEB));
});
afterEach(reset);

describe("the window of a new version", () => {
  it("says what is new, with the focus on Later", async () => {
    const core = mockCore({ due: false, available: "0.2.0" });
    renderApp();

    const dialog = await findOffer();
    expect(dialog).toHaveAccessibleName("Gerfaut 0.2.0 is available");
    const list = within(dialog).getByRole("list", { name: "New in this version" });
    expect(within(list).getAllByRole("listitem").map((item) => item.lastChild?.textContent)).toEqual(
      NOTES,
    );
    // An Enter typed too fast downloads nothing.
    expect(within(dialog).getByRole("button", { name: "Later" })).toHaveFocus();
    expect(within(dialog).queryByText(/Release candidate/)).not.toBeInTheDocument();
    await waitFor(() => expect(core.sessions).toBe(1));
    expect(core.checks).toBe(0);
  });

  it("gives the number alone when no list can be trusted", async () => {
    mockCore({ due: false, available: "0.2.0", notes: [] });
    renderApp();

    const dialog = await findOffer();
    expect(dialog).toHaveTextContent(`You are running ${APP_VERSION}.`);
    expect(within(dialog).queryByRole("list")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("New in this version")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Download" })).toBeInTheDocument();
  });

  it("shows a line as the text it is, whatever it holds", async () => {
    const line = '<a href="https://evil.example">Update</a> **now**';
    mockCore({ due: false, available: "0.2.0", notes: [line] });
    renderApp();

    const dialog = await findOffer();
    expect(within(dialog).getByText(line)).toBeInTheDocument();
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
  });

  it("lets a version found by the check wait for the next visit", async () => {
    const core = mockCore({ finds: null });
    renderApp();
    await settled(core);
    await checkFinds(core, "0.2.0");
    // Known by now, and not thrown over a click on its way.
    expect(useUpdate.getState().status?.announce).toBe("0.2.0");
    expect(offer()).not.toBeInTheDocument();

    await comeBack();
    expect(await findOffer()).toBeInTheDocument();
  });

  it("opens when Gerfaut is brought above the others without the keyboard", async () => {
    const core = mockCore({ finds: null });
    renderApp();
    await settled(core);
    await checkFinds(core, "0.2.0");
    expect(offer()).not.toBeInTheDocument();

    await act(() => emit(RAISED));
    expect(await findOffer()).toBeInTheDocument();
  });

  it("is not closed by the click that brings the window back", async () => {
    const core = mockCore({ finds: null });
    renderApp();
    const user = userEvent.setup();
    await settled(core);
    await checkFinds(core, "0.2.0");

    // The focus first, then the click itself, as every system sends them.
    fireEvent.focus(window);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    await user.click(screen.getByText("No wallets watched yet"));

    expect(await findOffer()).toBeInTheDocument();
    expect(core.dismissed).toBeNull();
  });

  it.each([
    ["Later", (user: User) => user.click(screen.getByRole("button", { name: "Later" }))],
    ["the cross", (user: User) => user.click(screen.getByRole("button", { name: "Close" }))],
    ["Escape", (user: User) => user.keyboard("{Escape}")],
  ])("closes for that version with %s, and stays closed the next time", async (_, close) => {
    const core = mockCore({ due: false, available: "0.2.0" });
    const first = renderApp();
    const user = userEvent.setup();
    await findOffer();
    await close(user);

    await waitFor(() => expect(offer()).not.toBeInTheDocument());
    await waitFor(() => expect(core.dismissed).toBe("0.2.0"));
    expect(openLink).not.toHaveBeenCalled();
    await comeBack();
    expect(offer()).not.toBeInTheDocument();

    // The next launch, from what the core kept.
    first.unmount();
    reset();
    renderApp();
    await settled(core, 2);
    await comeBack();
    expect(useUpdate.getState().status?.available).toBe("0.2.0");
    expect(offer()).not.toBeInTheDocument();

    // The version after it opens it again.
    core.available = "0.3.0";
    await act(() => useUpdate.getState().load());
    await comeBack();
    expect(await findOffer()).toHaveAccessibleName("Gerfaut 0.3.0 is available");
  });

  it("downloads the file this app names, then closes", async () => {
    const core = mockCore({ due: false, available: "0.2.0" });
    renderApp();
    const user = userEvent.setup();
    await user.click(within(await findOffer()).getByRole("button", { name: "Download" }));

    await waitFor(() => expect(offer()).not.toBeInTheDocument());
    expect(openLink.mock.calls).toEqual([[DEB]]);
    expect(core.dismissed).toBe("0.2.0");
  });

  it.each([[NOTES], [[]]])("says how to check the file, and stays unanswered", async (notes) => {
    const core = mockCore({ due: false, available: "0.2.0", notes });
    renderApp();
    const user = userEvent.setup();
    const dialog = await findOffer();
    await user.click(within(dialog).getByRole("button", { name: "Verify your download" }));

    expect(openLink.mock.calls).toEqual([[VERIFY_URL]]);
    expect(offer()).toBeInTheDocument();
    expect(core.dismissed).toBeNull();
    // Download goes on as before.
    await user.click(within(dialog).getByRole("button", { name: "Download" }));
    await waitFor(() => expect(core.dismissed).toBe("0.2.0"));
  });

  it("is not closed by the click that comes back from the browser", async () => {
    const core = mockCore({ due: false, available: "0.2.0" });
    renderApp();
    const user = userEvent.setup();
    await findOffer();
    const beside = () =>
      user.click(document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!);

    fireEvent.focus(window);
    await beside();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(offer()).toBeInTheDocument();
    expect(core.dismissed).toBeNull();

    // A later one beside it is an answer.
    await act(() => new Promise((resolve) => setTimeout(resolve, AFTER_THE_CLICK_MS + 20)));
    await beside();
    await waitFor(() => expect(offer()).not.toBeInTheDocument());
    expect(core.dismissed).toBe("0.2.0");
  });

  it("stays, with the address to copy, when nothing opened it", async () => {
    const core = mockCore({ due: false, available: "0.2.0" });
    openLink.mockRejectedValue({ kind: "link", message: "no browser" });
    renderApp();
    const user = userEvent.setup();
    const dialog = await findOffer();
    await user.click(within(dialog).getByRole("button", { name: "Download" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(DEB);
    expect(offer()).toBeInTheDocument();
    expect(core.dismissed).toBeNull();
  });

  it("opens on the Overview only, and over nothing else", async () => {
    const core = mockCore({ finds: null });
    renderApp();
    const user = userEvent.setup();
    await settled(core);

    // On another page, coming back to the window opens nothing.
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await checkFinds(core, "0.2.0");
    await comeBack();
    await act(() => emit(RAISED));
    expect(offer()).not.toBeInTheDocument();

    // On the Overview, not over what is open there.
    act(() => useUi.getState().setAddWalletOpen(true));
    act(() => useUi.getState().setView("home"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await comeBack();
    await act(() => emit(RAISED));
    expect(offer()).not.toBeInTheDocument();

    act(() => useUi.getState().setAddWalletOpen(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await comeBack();
    expect(await findOffer()).toBeInTheDocument();
  });

  it("asks nothing and shows nothing while the app is locked, then both once it opens", async () => {
    const core = mockCore({ available: "0.2.0", lock: true, locked: true });
    renderApp();
    const user = userEvent.setup();

    expect(await screen.findByText("Locked")).toBeInTheDocument();
    await comeBack();
    // Long enough for a session to have opened, had one been started.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(core.sessions).toBe(0);
    expect(core.notified).toBeNull();
    expect(offer()).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await findOffer()).toBeInTheDocument();
    await waitFor(() => expect(core.sessions).toBe(1));

    // The curtain again: the window goes with the rest of the shell,
    // unanswered, and what is new is not left on the lock screen.
    act(() => useLock.getState().lockNow());
    expect(await screen.findByText("Locked")).toBeInTheDocument();
    await act(() => emit(RAISED));
    expect(offer()).not.toBeInTheDocument();
    expect(screen.queryByText(NOTES[0]!)).not.toBeInTheDocument();
    expect(core.dismissed).toBeNull();

    await user.type(screen.getByLabelText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await findOffer()).toBeInTheDocument();
  });

  it("says so quietly when Tor is needed and cannot be had", async () => {
    const core = mockCore({ finds: "no-tor" });
    renderApp();
    const user = userEvent.setup();
    await settled(core);

    expect(offer()).not.toBeInTheDocument();
    expect(core.checks).toBe(0);

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "About" }));
    expect(
      await screen.findByText("Tor is not available, so the check was not sent."),
    ).toBeInTheDocument();

    // The button goes the same way, and a check that lands clears the line.
    core.finds = null;
    await user.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText("You are up to date.")).toBeInTheDocument();
    expect(
      screen.queryByText("Tor is not available, so the check was not sent."),
    ).not.toBeInTheDocument();
  });
});

describe("the system notification", () => {
  const focused = vi.spyOn(document, "hasFocus");
  afterEach(() => focused.mockReset());

  it("goes out once for a version found while Gerfaut is behind", async () => {
    focused.mockReturnValue(false);
    const core = mockCore({ finds: "0.2.0" });
    renderApp();
    await settled(core);
    await waitFor(() => expect(core.notified).toBe("0.2.0"));

    // Said once: the hour after brings nothing.
    core.notified = "said";
    core.notify = false;
    await act(() => useUpdate.getState().session());
    expect(core.notified).toBe("said");

    // Coming back, which is what a click on it does, opens the window.
    await comeBack();
    expect(await findOffer()).toBeInTheDocument();
  });

  it("stays out while Gerfaut is the window in front", async () => {
    focused.mockReturnValue(true);
    const core = mockCore({ finds: "0.2.0" });
    renderApp();
    await settled(core);
    expect(core.notified).toBeNull();
  });

  it("is turned off in About, and off with the check itself", async () => {
    focused.mockReturnValue(false);
    const core = mockCore({ finds: null });
    renderApp();
    const user = userEvent.setup();
    await settled(core);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "About" }));
    const toggle = await screen.findByRole("switch", { name: "Notify me about new versions" });
    expect(toggle).toBeChecked();

    await user.click(toggle);
    await waitFor(() => expect(core.notify).toBe(false));
    expect(toggle).not.toBeChecked();
    await checkFinds(core, "0.2.0");
    expect(core.notified).toBeNull();

    await user.click(toggle);
    await waitFor(() => expect(core.notify).toBe(true));
    await user.click(screen.getByRole("switch", { name: "Check for updates automatically" }));
    expect(toggle).toBeDisabled();
    expect(toggle).not.toBeChecked();
  });
});

describe("release candidates", () => {
  const candidates = () => screen.findByRole("switch", { name: "Include release candidates" });

  async function openAbout(user: User) {
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "About" }));
  }

  it("are off until asked for, and asking sends nothing to the site", async () => {
    const core = mockCore({ finds: null, due: false, candidate: "9.0.0-rc.1" });
    renderApp();
    const user = userEvent.setup();
    await settled(core);
    expect(offer()).not.toBeInTheDocument();

    await openAbout(user);
    expect(await candidates()).not.toBeChecked();
    expect(screen.queryByText(/9\.0\.0-rc\.1/)).not.toBeInTheDocument();

    await user.click(await candidates());
    expect(await candidates()).toBeChecked();
    expect(
      await screen.findByText("Gerfaut 9.0.0-rc.1 is available. Release candidate, for testing."),
    ).toBeInTheDocument();
    expect(core.candidates).toBe(true);
    expect(core.checks).toBe(0);
    expect(core.sessions).toBe(1);
  });

  it("are named as such, and downloaded from their own address", async () => {
    const core = mockCore({ due: false, candidates: true, candidate: "0.2.0-rc.1" });
    renderApp();
    const user = userEvent.setup();

    const dialog = await findOffer();
    expect(dialog).toHaveAccessibleName("Gerfaut 0.2.0-rc.1 is available");
    expect(within(dialog).getByText("Release candidate, for testing.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Download" }));
    await waitFor(() => expect(core.dismissed).toBe("0.2.0-rc.1"));
    expect(openLink.mock.calls).toEqual([[CANDIDATE_DEB]]);
  });

  it("leave the screen when they are turned off, and the release takes their place", async () => {
    mockCore({
      due: false,
      candidates: true,
      candidate: "0.3.0-rc.1",
      available: "0.2.0",
    });
    renderApp();
    const user = userEvent.setup();
    await later(user);
    await openAbout(user);
    expect(await screen.findByRole("button", { name: "Get 0.3.0-rc.1" })).toBeInTheDocument();

    await user.click(await candidates());
    await user.click(await screen.findByRole("button", { name: "Get 0.2.0" }));
    expect(openLink.mock.calls).toEqual([[DEB]]);
    expect(screen.queryByText(/Release candidate, for testing/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "General" }));
    expect(offer()).not.toBeInTheDocument();
    act(() => useUi.getState().setView("home"));
    expect(await findOffer()).toHaveAccessibleName("Gerfaut 0.2.0 is available");
  });
});

describe("the About card", () => {
  async function openAbout(user: User) {
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "About" }));
    return screen.findByRole("switch", { name: "Check for updates automatically" });
  }

  it("shows the address of the file when nothing opened it", async () => {
    mockCore({ due: false, available: "0.3.0" });
    openLink.mockRejectedValue({ kind: "link", message: "no browser" });
    renderApp();
    const user = userEvent.setup();
    await later(user);
    await openAbout(user);

    await user.click(await screen.findByRole("button", { name: "Get 0.3.0" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(DEB);
  });

  it("does not leave the address of a candidate under a release", async () => {
    mockCore({ due: false, candidates: true, candidate: "0.3.0-rc.1", available: "0.2.0" });
    openLink.mockRejectedValue({ kind: "link", message: "no browser" });
    renderApp();
    const user = userEvent.setup();
    await later(user);
    await openAbout(user);
    await user.click(await screen.findByRole("button", { name: "Get 0.3.0-rc.1" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(CANDIDATE_DEB);

    await user.click(screen.getByRole("switch", { name: "Include release candidates" }));
    expect(await screen.findByRole("button", { name: "Get 0.2.0" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["the download page", { available: "0.3.0" }, "Get 0.3.0", RELEASES_URL],
    ["the page of the candidate", { candidates: true, candidate: "0.3.0-rc.1" }, "Get 0.3.0-rc.1", CANDIDATE_URL],
  ])("opens %s when no file is named", async (_, known, button, page) => {
    mockCore({ due: false, ...known });
    downloadAddress.mockRejectedValue(new Error("no answer"));
    renderApp();
    const user = userEvent.setup();
    await later(user);
    await openAbout(user);

    await user.click(await screen.findByRole("button", { name: button }));
    await waitFor(() => expect(openLink.mock.calls).toEqual([[page]]));
  });

  it("turns the automatic check off in the core, and on again with a session", async () => {
    const core = mockCore({ finds: "offline", due: false });
    const first = renderApp();
    const user = userEvent.setup();
    await settled(core);
    let toggle = await openAbout(user);

    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    await waitFor(() => expect(core.automatic).toBe(false));

    // The next launch reads it from the core.
    first.unmount();
    reset();
    renderApp();
    toggle = await openAbout(user);
    await waitFor(() => expect(toggle).not.toBeChecked());

    const sessions = core.sessions;
    await user.click(toggle);
    await waitFor(() => expect(core.automatic).toBe(true));
    await waitFor(() => expect(core.sessions).toBe(sessions + 1));
    expect(toggle).toBeChecked();
  });

  it("draws no switch before the core has said whether the check is on", async () => {
    const core = mockCore({ automatic: false, due: false, silent: true });
    renderApp();
    const user = userEvent.setup();
    await settled(core);
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "About" }));
    expect(await screen.findByText("Check for updates automatically")).toBeInTheDocument();
    // Long enough for the card's own read to have come back refused.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole("switch", { name: "Check for updates automatically" })).toBeNull();

    // The core answers: the card asks again when it opens next.
    core.silent = false;
    await user.click(screen.getByRole("button", { name: "General" }));
    const toggle = await openAbout(user);
    expect(toggle).not.toBeChecked();
  });

  it("answers a check asked by hand, and the window stays closed about it", async () => {
    const core = mockCore({ finds: "0.2.0", automatic: false });
    renderApp();
    const user = userEvent.setup();
    await openAbout(user);

    await user.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByRole("button", { name: "Get 0.2.0" })).toBeInTheDocument();
    expect(screen.getByText("Gerfaut 0.2.0 is available.")).toBeInTheDocument();
    expect(core.checks).toBe(1);

    await user.click(screen.getByRole("button", { name: "General" }));
    expect(offer()).not.toBeInTheDocument();
  });

  it("says so when there is nothing newer, or no answer", async () => {
    const core = mockCore({ finds: null, automatic: false });
    renderApp();
    const user = userEvent.setup();
    await openAbout(user);

    await user.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText("You are up to date.")).toBeInTheDocument();

    core.finds = "offline";
    await user.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(
      await screen.findByText("Could not check for updates."),
    ).toBeInTheDocument();
    expect(openLink).not.toHaveBeenCalled();
  });
});
