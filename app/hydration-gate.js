'use client';
import { useEffect } from 'react';

// The storefront is a vanilla-JS SPA (public/js/app.js) that renders into #app via
// innerHTML. Those scripts run as plain <script> tags, so their DOM work must start
// only AFTER React has hydrated this tree — otherwise the pre-hydration mutations
// count as a hydration mismatch and React re-renders the body, wiping #app empty.
// This component sets the flag / fires the event app.js waits on.
export default function HydrationGate() {
  useEffect(() => {
    window.__AP_HYDRATED = true;
    document.dispatchEvent(new Event('ap:hydrated'));
  }, []);
  return null;
}
