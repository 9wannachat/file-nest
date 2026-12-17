import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { intlLocale } from "../i18n";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(v < 10 ? 1 : 0)} ${u[i]}`;
}

export function formatDate(ms: number): string {
  return new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));
}

const shortDate = new Map<string, Intl.DateTimeFormat>();

/** Compact date for lists: time within this year, the year otherwise. Show `formatDate` as a tooltip. */
export function formatShortDate(ms: number, now = new Date()): string {
  const d = new Date(ms);
  const thisYear = d.getFullYear() === now.getFullYear();
  const key = `${intlLocale()}:${thisYear}`;
  let f = shortDate.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(
      intlLocale(),
      thisYear ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { year: "numeric", month: "short", day: "numeric" },
    );
    shortDate.set(key, f);
  }
  return f.format(d);
}
