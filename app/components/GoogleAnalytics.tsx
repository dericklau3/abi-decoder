"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

declare global {
  interface Window {
    dataLayer?: IArguments[];
  }
}

// gtag.js expects each queued command to be an arguments object.
const gtag: (...args: unknown[]) => void = function () {
  // eslint-disable-next-line prefer-rest-params
  (window.dataLayer ??= []).push(arguments);
};

export default function GoogleAnalytics({ id }: { id: string }) {
  const pathname = usePathname();
  const previous = useRef<string | null>(null);

  const skipTracking = useRef(false);

  useEffect(() => {
    // Enhanced measurement can reuse the original URL on history changes.
    if (new URLSearchParams(window.location.search).has("receivers")) {
      skipTracking.current = true;
    }
    if (skipTracking.current) return;

    const location = window.location.origin + window.location.pathname;
    if (previous.current === location) return;

    // Set defaults before initialization so the Google tag cannot emit a raw initial URL.
    gtag("set", {
      send_page_view: false,
      page_location: location,
      page_referrer: previous.current || (document.referrer ? new URL(document.referrer).origin : ""),
    });
    if (!previous.current) {
      gtag("js", new Date());
      gtag("config", id, { send_page_view: false });

      const script = document.createElement("script");
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${id}`;
      document.head.appendChild(script);
    }
    gtag("event", "page_view");
    previous.current = location;
  }, [id, pathname]);

  return null;
}
