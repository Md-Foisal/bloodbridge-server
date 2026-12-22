import { DHAKA_OFFSET_MS } from "./constants.js";

// "yyyy-mm-dd" for a moment, as seen on a clock in dhaka
export const dhakaDate = (at: Date | number = Date.now()) => new Date(Number(at) + DHAKA_OFFSET_MS).toISOString().slice(0, 10);

// start of a dhaka day as a real Date
export const dhakaDayStart = (yyyyMmDd: string) => new Date(Date.parse(`${yyyyMmDd}T00:00:00Z`) - DHAKA_OFFSET_MS);

export function addDays(yyyyMmDd: string, days: number) {
  const d = new Date(`${yyyyMmDd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// monday of the week a day is in
export function mondayOf(yyyyMmDd: string) {
  const day = new Date(`${yyyyMmDd}T00:00:00Z`).getUTCDay(); // 0 sunday
  return addDays(yyyyMmDd, -((day + 6) % 7));
}

export function addMonths(yyyyMm: string, months: number) {
  const [y, m] = yyyyMm.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 7);
}

// a donor can give whole blood again 90 days after the last donation
export const DONATION_GAP_DAYS = 90;
export const nextEligibleDate = (lastDonatedAt?: string | null) => (lastDonatedAt ? addDays(lastDonatedAt, DONATION_GAP_DAYS) : null);
export const isEligible = (lastDonatedAt?: string | null, today = dhakaDate()) => {
  const next = nextEligibleDate(lastDonatedAt);
  return !next || today >= next;
};

// "2026-12-31", "17:00" -> "31 Dec 2026 at 5:00 PM", the way the site shows dates
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function readableDateTime(yyyyMmDd: string, hhMm?: string) {
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  const date = `${d} ${MONTHS[m - 1]} ${y}`;
  if (!hhMm) return date;
  const [h, min] = hhMm.split(":").map(Number);
  return `${date} at ${h % 12 || 12}:${String(min).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

// real calendar date check, "2026-02-30" is not ok
export function isRealDate(yyyyMmDd: string) {
  const d = new Date(`${yyyyMmDd}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === yyyyMmDd;
}
