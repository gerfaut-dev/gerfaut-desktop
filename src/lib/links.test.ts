import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { downloadAddress } from "./links";

const lib = import.meta.glob("../../src-tauri/src/lib.rs", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

afterEach(() => clearMocks());

/** The button falls back to the download page when the command fails, so
    a name that no longer matches would go unseen. */
describe("the address of a new version", () => {
  it("is asked of the command the Rust side registers, for the offer on screen", async () => {
    const asked: unknown[] = [];
    mockIPC((cmd, args) => {
      asked.push([cmd, args]);
      return "https://gerfaut-wallet.com/get/desktop/linux-deb";
    });
    await downloadAddress(false);
    await expect(downloadAddress(true)).resolves.toBe(
      "https://gerfaut-wallet.com/get/desktop/linux-deb",
    );
    expect(asked).toEqual([
      ["download_address", { candidate: false }],
      ["download_address", { candidate: true }],
    ]);
    const [source] = Object.values(lib);
    expect(source).toMatch(/fn download_address\(candidate: bool\)/);
    expect(source).toMatch(/generate_handler!\[[^\]]*\bdownload_address,/);
  });
});
