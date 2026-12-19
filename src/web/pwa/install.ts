import { useSyncExternalStore } from "react";

/**
 * Install state, captured at startup. `beforeinstallprompt` fires once, often
 * before any React component that could listen is mounted, so this module
 * listens as soon as main.tsx imports it.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type InstallGuide = "ios" | "mac-safari" | "android";
export interface InstallState {
  /** The browser offers its own install dialog. */
  canPrompt: boolean;
  /** Manual steps to show when the browser has no install dialog. */
  guide: InstallGuide | null;
}

export function isStandalone(): boolean {
  return (
    !!window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * Running from the iPhone/iPad Home Screen. There is no back button there, so navigating the app to a
 * download leaves the user stuck on iOS's file viewer.
 */
export function isIosHomeScreenApp(): boolean {
  return isStandalone() && installGuide() === "ios";
}

/** Which manual instructions fit this browser (null = it cannot install apps, or it prompts by itself). */
export function installGuide(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints): InstallGuide | null {
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  if (ios) return "ios";
  if (/Android/.test(ua)) return "android";
  // "Add to Dock" needs Safari 17 (macOS Sonoma).
  const safari = /Macintosh/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua) ? /Version\/(\d+)[\d.]* Safari/.exec(ua) : null;
  return safari && Number(safari[1]) >= 17 ? "mac-safari" : null;
}

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
let snapshot: InstallState | null = null;
const listeners = new Set<() => void>();

const read = (): InstallState => (snapshot ??= { canPrompt: !installed && !!deferred, guide: installed || deferred || isStandalone() ? null : installGuide() });
const changed = () => {
  snapshot = null;
  for (const f of listeners) f();
};

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferred = e as BeforeInstallPromptEvent;
  changed();
});
window.addEventListener("appinstalled", () => {
  deferred = null;
  installed = true;
  changed();
});

export async function promptInstall() {
  const e = deferred;
  if (!e) return;
  await e.prompt();
  await e.userChoice;
  deferred = null; // an event can be used only once
  changed();
}

export function useInstall(): InstallState {
  return useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), read);
}
