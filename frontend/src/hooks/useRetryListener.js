import { useEffect } from "react";

/**
 * Subscribe a page's reload function to the global ServerWakeupBanner Retry button.
 */
export function useRetryListener(callback) {
  useEffect(() => {
    if (typeof callback !== "function") return undefined;
    const handler = () => callback();
    window.addEventListener("zova:retry", handler);
    return () => window.removeEventListener("zova:retry", handler);
  }, [callback]);
}
