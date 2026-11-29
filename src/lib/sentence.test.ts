import { describe, expect, it } from "vitest";
import { sentence } from "./sentence";

describe("sentence", () => {
  it("starts a reason of the core with a capital and ends it with a full stop", () => {
    expect(sentence("no Tor proxy answers at 127.0.0.1:9050")).toBe(
      "No Tor proxy answers at 127.0.0.1:9050.",
    );
  });

  it("keeps the stop a reason already has", () => {
    expect(sentence("Tor stopped before it started!")).toBe("Tor stopped before it started!");
    expect(sentence("  the vault is locked.  ")).toBe("The vault is locked.");
  });

  it("says so when there is no reason", () => {
    expect(sentence("   ")).toBe("No reason was given.");
  });
});
