"use client";

import { useEffect } from "react";

/** Registers public/sw.js (production builds only) for offline support. */
export default function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        // Hand over the assets this page loaded before the worker existed.
        const urls = performance
          .getEntriesByType("resource")
          .map((e) => e.name)
          .concat(location.href);
        reg.active?.postMessage({ type: "cache-urls", urls });
      })
      .catch(() => {});
  }, []);
  return null;
}
