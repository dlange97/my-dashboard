import "@testing-library/jest-dom";
import { configure } from "@testing-library/react";
import { afterEach, expect } from "vitest";
import * as axeMatchers from "vitest-axe/matchers";
import { queryClient } from "../api/queryClient";
import { loadFallbackMessages } from "../i18n/locale";

expect.extend(axeMatchers);

// main.jsx loads the messages of the language in use before the first render; tests use both.
await Promise.all([loadFallbackMessages("pl"), loadFallbackMessages("en")]);

// findBy*/waitFor wait 1 s by default; --testTimeout does not change that. Crypto (WebCrypto, fake IDB) and axe
// under a loaded host need more (re-review F7b2, Q5). A failing expectation still fails, only later.
configure({ asyncUtilTimeout: 5000 });

// The app-wide client is module-global: never leak data between tests.
afterEach(() => queryClient.clear());
