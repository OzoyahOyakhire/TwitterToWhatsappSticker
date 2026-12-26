"use client";

import { useEffect } from "react";

/**
 * Registers the static-shell service worker in production builds only. The
 * worker caches the offline page, icons and hashed build assets — never API
 * responses, signed URLs or downloads.
 *
 * In development it does the opposite: if this origin has an old service
 * worker from an earlier production preview (`next start` on the same port),
 * it unregisters it and clears its caches so stale cached chunks can never
 * interfere with the dev server.
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;

    if (process.env.NODE_ENV !== "production") {
      void (async () => {
        try {
          const registrations = await navigator.serviceWorker.getRegistrations();
          await Promise.all(registrations.map((registration) => registration.unregister()));
          if (typeof caches !== "undefined") {
            const keys = await caches.keys();
            await Promise.all(keys.map((key) => caches.delete(key)));
          }
        } catch {
          // Best effort only; dev works without this cleanup.
        }
      })();
      return;
    }

    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
        console.warn("[pwa] service worker registration failed", error);
      });
    };

    if (document.readyState === "complete") {
      register();
      return;
    }
    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);

  return null;
}
