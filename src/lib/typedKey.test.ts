import { expect, it } from "vitest";
import { hostLooksLikeKey } from "./typedKey";

const HEX = "0123456789abcdef".repeat(4);

it.each([
  ["raw hex as an Electrum host", `ssl://${HEX}:50002`],
  ["a key with its port in the host field", `ssl://[${"K".repeat(52)}:50002]:50002`],
  ["a key behind a scheme of its own", `ssl://[ssl://${"K".repeat(52)}]:50002`],
  ["a key as an Esplora server", `https://${HEX}/api`],
  ["a key alone", HEX],
  ["a key as a proxy", `${"K".repeat(51)}:9050`],
])("knows %s", (_, address) => {
  expect(hostLooksLikeKey(address)).toBe(true);
});

it.each([
  ["an onion name", `ssl://${"a".repeat(56)}.onion:50002`],
  ["a local name as long as an onion", `https://${"a".repeat(56)}.local/api`],
  ["a long token in the path", `https://node.example.org/${HEX}/api`],
  ["a long password", `https://user:${HEX}@node.example.org/api`],
  ["an address", "ssl://node.example.org:50002"],
  ["a proxy", "127.0.0.1:9050"],
])("leaves %s alone", (_, address) => {
  expect(hostLooksLikeKey(address)).toBe(false);
});
