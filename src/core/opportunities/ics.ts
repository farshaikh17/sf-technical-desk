/**
 * Calendar file (RFC 5545) for deadlines. A deadline with a known instant becomes a timed event; one
 * whose time or timezone wasn't published becomes an all-day event on the published date, and says so
 * — a time is never made up.
 */
import type { Deadline } from "./dates";

export interface CalendarEntry {
  uid: string;
  title: string;
  deadline: Deadline;
  description: string;
  url?: string | null;
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Lines are at most 75 bytes; longer ones continue on the next line after a space. */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (size + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      size = 0;
    }
    cur += ch;
    size += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function toIcs(name: string, entries: CalendarEntry[], now: Date): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Opportunity Desk//Deadlines//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${esc(name)}`];
  for (const e of entries) {
    const d = e.deadline;
    if (!d.date) continue;
    const notes = [e.description, `Published as: ${d.raw}`];
    lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${stamp(now)}`);
    if (d.instant) {
      const at = new Date(d.instant);
      lines.push(`DTSTART:${stamp(at)}`); // no DTEND: it would have to be later than the deadline
    } else {
      const next = new Date(Date.parse(`${d.date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      lines.push(`DTSTART;VALUE=DATE:${d.date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${next.replace(/-/g, "")}`);
      notes.push("The time or timezone was not published: check the original notice.");
    }
    lines.push(`SUMMARY:${esc(e.title)}`, `DESCRIPTION:${esc(notes.filter(Boolean).join("\n"))}`);
    if (e.url && /^https?:\/\/\S+$/i.test(e.url)) lines.push(`URL:${e.url}`);
    lines.push("TRANSP:TRANSPARENT", "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(e.title)}`, "TRIGGER:-P3D", "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
