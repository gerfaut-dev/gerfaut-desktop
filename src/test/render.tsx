// Mounting over a query client, as the app does in main.tsx.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";

/** A client that says a failed query at once, instead of retrying it. */
export function testClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** The provider of `client`, as the `wrapper` of a render. */
export function providerFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

/** Renders `ui` over `client`, one of its own by default, and hands the
    client back with the rest. */
export function renderWithQuery(ui: ReactNode, client = testClient()) {
  return { client, ...render(ui, { wrapper: providerFor(client) }) };
}
