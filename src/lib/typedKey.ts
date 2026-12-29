/** Whether the host of an address typed by hand looks like a private key:
    one word without a dot, with as many letters and digits as a key has.
    The core knows a key by its prefix or its checksum, so one with a
    typo, or in raw hex, passes there for the name of a server: it would
    be stored, and asked of the system's resolver. An onion name is as
    long, and has its ending. */
export function hostLooksLikeKey(address: string): boolean {
  const host = address
    .replace(/[a-z]+:\/\//gi, "")
    .split(/[/?#]/, 1)[0]!
    .replace(/^.*@/, "");
  return /(^|[^a-z0-9.])[a-z0-9]{50,}(?![a-z0-9.])/i.test(host);
}
