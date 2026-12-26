import React from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "../../api/queryClient";

/** Fresh client per test: no retries, no shared cache between tests. */
export function createTestQueryClient() {
  return createQueryClient({ queries: { retry: false, staleTime: 0, gcTime: Infinity } });
}

export function QueryWrapper({ children, client }) {
  const [fallback] = React.useState(() => createTestQueryClient());
  return <QueryClientProvider client={client ?? fallback}>{children}</QueryClientProvider>;
}
