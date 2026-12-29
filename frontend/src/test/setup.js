import "@testing-library/jest-dom";
import { configure } from "@testing-library/react";
import { afterEach, expect } from "vitest";
import * as axeMatchers from "vitest-axe/matchers";
import { queryClient } from "../api/queryClient";

expect.extend(axeMatchers);

// findBy*/waitFor wait 1 s by default; --testTimeout does not change that. Crypto (WebCrypto, fake IDB) and axe
// under a loaded host need more (re-review F7b2, Q5). A failing expectation still fails, only later.
configure({ asyncUtilTimeout: 5000 });

// The app-wide client is module-global: never leak data between tests.
afterEach(() => queryClient.clear());
