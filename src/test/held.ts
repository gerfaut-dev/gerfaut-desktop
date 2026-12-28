/** Whether the React tree on screen holds `text` anywhere: in a prop, a
    state or a ref, whether or not it is drawn. What a component stays
    mounted with is in memory for as long as it is. */
export function treeHolds(container: HTMLElement, text: string): boolean {
  const key = Object.keys(container).find((name) => name.startsWith("__reactContainer$"));
  if (!key) throw new Error("not the container React renders in");
  type Fiber = {
    memoizedProps: unknown;
    memoizedState: unknown;
    child: Fiber | null;
    sibling: Fiber | null;
    stateNode: { current: Fiber };
  };
  const root = (container as unknown as Record<string, Fiber>)[key]!.stateNode.current;
  const seen = new WeakSet<object>();
  const holds = (value: unknown): boolean => {
    if (typeof value === "string") return value.includes(text);
    if (typeof value !== "object" || value === null || seen.has(value)) return false;
    // The DOM leads back to the whole tree, its past renders included.
    if (value instanceof Node) return false;
    seen.add(value);
    return Object.entries(value).some(([name, held]) => name !== "_owner" && holds(held));
  };
  const fibers: (Fiber | null)[] = [root.child];
  while (fibers.length > 0) {
    const fiber = fibers.pop();
    if (!fiber) continue;
    if (holds(fiber.memoizedProps) || holds(fiber.memoizedState)) return true;
    fibers.push(fiber.sibling, fiber.child);
  }
  return false;
}
