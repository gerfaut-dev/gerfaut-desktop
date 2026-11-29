/** The core writes its reasons in lower case, without a full stop, to
    sit inside a longer sentence. Shown on their own, they start with a
    capital and end with a full stop. */
export function sentence(words: string): string {
  const trimmed = words.trim();
  if (trimmed.length === 0) return "No reason was given.";
  const capital = trimmed[0].toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}
