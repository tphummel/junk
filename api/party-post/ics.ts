// Calendar output for a party: an .ics file and a Google Calendar link. Times are the party's local
// wall-clock time plus its IANA zone, so no zone database is needed here.

export interface IcsParty {
  id: string;
  title: string;
  startsLocal: string; // YYYY-MM-DDTHH:MM
  endsLocal: string | null;
  tz: string;
  place: string;
  description: string;
}

const DEFAULT_MINUTES = 120;

/** `2026-12-20T19:00` → `20261220T190000`. */
const stamp = (local: string) => local.replace(/[-:]/g, "") + "00";

/** Adds minutes to a local wall-clock string without any zone conversion. */
export function addMinutes(local: string, minutes: number): string {
  const [d, t] = local.split("T");
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  return new Date(Date.UTC(y, mo - 1, da, h, mi + minutes)).toISOString().slice(0, 16);
}

export const endOf = (p: Pick<IcsParty, "startsLocal" | "endsLocal">) => p.endsLocal ?? addMinutes(p.startsLocal, DEFAULT_MINUTES);

function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Folds a content line at 75 octets, never inside a multi-byte character. */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function buildIcs(p: IcsParty, now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//junk//party-post//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${p.id}@party-post.junk.tomhummel.com`,
    `DTSTAMP:${now.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "")}`,
    `DTSTART;TZID=${p.tz}:${stamp(p.startsLocal)}`,
    `DTEND;TZID=${p.tz}:${stamp(endOf(p))}`,
    `SUMMARY:${escapeText(p.title)}`,
  ];
  if (p.place) lines.push(`LOCATION:${escapeText(p.place)}`);
  if (p.description) lines.push(`DESCRIPTION:${escapeText(p.description)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function googleCalendarUrl(p: IcsParty): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: p.title,
    dates: `${stamp(p.startsLocal)}/${stamp(endOf(p))}`,
    ctz: p.tz,
  });
  if (p.place) q.set("location", p.place);
  if (p.description) q.set("details", p.description);
  return `https://calendar.google.com/calendar/render?${q}`;
}

/** An ASCII file name for the download. */
export function icsFileName(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `${slug || "party"}.ics`;
}
