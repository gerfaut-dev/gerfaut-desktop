import { QueryClient } from "@tanstack/react-query";

/** The one client of the app. Every query and every mutation is a
    command to the core, which reads the vault or reaches the backend,
    or says why not. By default TanStack holds them back while the
    webview reads offline and runs them once it is back: a vault read
    would never end, and a broadcast confirmed offline would leave on
    its own later. */
export function createAppClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Chain data is explicitly stamped; no surprise background refetch.
        refetchOnWindowFocus: false,
        retry: 1,
        networkMode: "always",
      },
      mutations: { networkMode: "always" },
    },
  });
}
