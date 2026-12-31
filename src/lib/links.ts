import { invoke } from "@tauri-apps/api/core";

/** Opens one of the pages Gerfaut links to in the browser, through the
    app's own command: it opens the explorer, the download page, the
    files of a release and the issues page, and refuses any other address
    (src-tauri/src/links.rs).
    Rejects when nothing opened it. */
export function openLink(url: string): Promise<void> {
  return invoke<void>("open_link", { url });
}

/** Where the browser gets a new version for this computer: the file of
    the kind Gerfaut was installed from, or the page that lists them all.
    The app names it, whatever the network answered. */
export function downloadAddress(candidate: boolean): Promise<string> {
  return invoke<string>("download_address", { candidate });
}
