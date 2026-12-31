import "./styles/tokens.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./api/queryClient";
import { AuthProvider } from "./context/AuthContext.jsx";
import { TranslationProvider } from "./context/TranslationContext.jsx";
import { InboxProvider } from "./context/InboxContext.jsx";
import { ThemeProvider } from "./theme/ThemeContext.jsx";
import { ToastProvider } from "./components/ui/Toast.jsx";
import App from "./App.jsx";
import { preloadShell } from "./app/RouteGuards.jsx";
import { SESSION_USER_KEY } from "./offline/offlineData";
import PwaNotifications from "./components/pwa/PwaNotifications.jsx";
import { serviceWorkerController } from "./pwa/serviceWorker";
import { onClientOutdated } from "./pwa/clientVersion";
import { initPlatform } from "./platform";
import { detectInitialLocale, loadFallbackMessages } from "./i18n/locale";
import { LiveUpdates } from "./live/useLiveUpdates";
import "./index.css";

// PWA (F7a): production builds only; dev keeps HMR without a service worker.
if (import.meta.env.PROD) {
  window.addEventListener("load", () => {
    serviceWorkerController().register();
  });
  // The server wants a newer client (C32): look for the new sw.js right away instead of waiting an hour.
  onClientOutdated(() => serviceWorkerController().checkForUpdate());
}

function render() {
  ReactDOM.createRoot(document.getElementById("root")).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          {/* useTransitions={false}: a navigation renders at once together with the state set next to it (instance
              switch, sign-out), as in router 6; a transition would first show the old page with the new state. */}
          <BrowserRouter useTransitions={false}>
            <AuthProvider>
              <TranslationProvider>
                <ToastProvider>
                  <InboxProvider>
                    <PwaNotifications />
                    <LiveUpdates />
                    <App />
                  </InboxProvider>
                </ToastProvider>
              </TranslationProvider>
            </AuthProvider>
          </BrowserRouter>
        </ThemeProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  );
}

try {
  if (localStorage.getItem(SESSION_USER_KEY)) preloadShell(); // a returning user: next to /auth/me, not after it
} catch {
  // storage unavailable
}

// Desktop (D1): adapters (session over IPC, external links) are installed before anything renders. A failure
// leaves a static message instead of a web build that would talk to the wrong origin.
Promise.all([initPlatform(), loadFallbackMessages(detectInitialLocale())]).then(render, () => {
  const root = document.getElementById("root");
  if (root) root.textContent = "MyDashboard could not start. Please restart the application.";
});
