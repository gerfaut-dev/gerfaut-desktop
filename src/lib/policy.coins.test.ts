import { describe, expect, it } from "vitest";
import type { CoinStanding, PolicyBranch, PolicySnapshot, Remaining } from "./ipc";
import { coinWords, digestBranch, policyDigest } from "./policy";
import { ABSOLUTE, MULTISIG, RECOVERY_PATHS, RELATIVE } from "../test/corePolicies";

// Each coin on the branch the Overview's policy row names, read from
// snapshots the core wrote: the figures are the core's, the words ours.

const outpoint = (tag: string) => `${tag.repeat(32)}:0`;

function named(snapshot: PolicySnapshot): { name: string; branch: PolicyBranch } {
  const found = digestBranch(snapshot);
  if (!found) throw new Error("no branch named");
  return found;
}

/** Each coin as a line of the UTXO table would read it. */
function column(snapshot: PolicySnapshot, tags: string[]): (string | null)[] {
  const { branch } = named(snapshot);
  return tags.map((tag) => {
    const words = coinWords(branch, outpoint(tag));
    return words && `${words.text} · ${words.tone} · ${words.glyph}`;
  });
}

describe("each coin's delay on the branch the digest names", () => {
  it("counts a relative lock coin by coin", () => {
    expect(named(RELATIVE).name).toBe("Recovery");
    expect(column(RELATIVE, ["aa", "bb"])).toEqual([
      // 100 001 blocks old: past the 52 560-block lock.
      "unlocked · confirmed · check",
      // 10 001 blocks old: 42 559 to go.
      "in 296 days · neutral · clock",
    ]);
  });

  it("follows the nearest of several recovery paths, as the digest does", () => {
    expect(named(RECOVERY_PATHS).name).toBe("Recovery");
    expect(column(RECOVERY_PATHS, ["aa", "bb", "cc"])).toEqual([
      "unlocked · confirmed · check",
      // 4 001 blocks old on a 4 320-block lock: 319 blocks, under thirty days.
      "in 2 days · pending · clock",
      // Not in a block: the whole lock is still ahead of it.
      "after 30 days · neutral · clock",
    ]);
  });

  it("gives every coin the same date under an absolute lock", () => {
    expect(named(ABSOLUTE).name).toBe("Recovery");
    expect(column(ABSOLUTE, ["aa"])).toEqual(["in 10 days · pending · clock"]);
  });

  it("matches the digest: the wallet's figure is its nearest coin's", () => {
    const { name, branch } = named(RELATIVE);
    const nearest = coinWords(branch, outpoint("bb"));
    expect(policyDigest(RELATIVE)).toEqual({ figure: name, label: nearest?.text });
  });

  it("has nothing to say of a policy without a timed path", () => {
    expect(digestBranch(MULTISIG)).toBeNull();
  });

  it("knows nothing of a coin the branch does not list", () => {
    const { branch } = named(RELATIVE);
    expect(coinWords(branch, outpoint("ff"))).toBeNull();
  });
});

describe("a coin before the first sync, and a primary path that waits", () => {
  const unknown: Remaining = { remaining_blocks: null, remaining_seconds: null, unlocks_at_unix: null };
  const coin = (state: CoinStanding["state"]): CoinStanding => ({
    outpoint: "dd:0",
    state,
    tone: "neutral",
  });
  const waiting: PolicyBranch = {
    id: "b0",
    role: "primary",
    label: "Primary",
    summary: "Key A, once a coin has waited 4,320 blocks",
    condition: {
      kind: "thresh",
      k: 2,
      n: 2,
      items: [
        { kind: "key", key_id: "k0" },
        { kind: "older", lock: { kind: "blocks", blocks: 4_320 } },
      ],
    },
    timelocks: [
      {
        lock: { kind: "relative", lock: { kind: "blocks", blocks: 4_320 } },
        required: true,
        state: { kind: "per_coin", unlocked: 0, waiting: 0, locked: 1, next: unknown },
      },
    ],
    state: { kind: "per_coin", unlocked: 0, waiting: 0, locked: 1, next: unknown },
    spendable_now: false,
    tone: "neutral",
    coins: [coin({ kind: "locked", until: unknown })],
  };

  it("says the coin is locked, for a time nobody knows yet", () => {
    expect(coinWords(waiting, "dd:0")).toEqual({ text: "locked", tone: "neutral", glyph: "clock" });
  });

  it("names the only way to spend when it is the one that waits", () => {
    const snapshot: PolicySnapshot = { ...RELATIVE, branches: [waiting] };
    expect(digestBranch(snapshot)).toEqual({ name: "Spendable", branch: waiting });
  });
});
