// Deploy calendar-feed with verify_jwt=false. Calendar clients present a revocable URL.
type CalendarRow = {
  id: string; title: string; details: string; date: string;
  starts: string | null; modified: string; revision: number;
};

const encoder = new TextEncoder();
function fold(line: string) {
  let size = 0;
  let result = '';
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      result += '\r\n ';
      size = 1;
    }
    result += char;
    size += bytes;
  }
  return result;
}

function escapeText(text: string) {
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');
}

function utc(value: string) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function calendar(rows: CalendarRow[]) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HMT//Kalender//SV',
    'CALSCALE:GREGORIAN', 'X-WR-CALNAME:HMT'];
  for (const row of rows) {
    const stamp = utc(row.modified);
    lines.push('BEGIN:VEVENT', 'UID:' + row.id + '@hmt-calendar', 'DTSTAMP:' + stamp,
      'LAST-MODIFIED:' + stamp, 'SEQUENCE:' + row.revision,
      row.starts ? 'DTSTART:' + utc(row.starts) : 'DTSTART;VALUE=DATE:' + row.date.replaceAll('-', ''),
      'SUMMARY:' + escapeText(row.title));
    if (row.details) lines.push('DESCRIPTION:' + escapeText(row.details));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

Deno.serve(async (request: Request) => {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  const fail = (status: number) => new Response(null, { status, headers });
  if (!['GET', 'HEAD'].includes(request.method)) return fail(405);
  const match = new URL(request.url).pathname.match(/\/calendar-feed\/([a-f0-9]{64})\.ics$/);
  if (!match) return fail(404);
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return fail(503);
  try {
    const result = await fetch(url + '/rest/v1/rpc/hmt_calendar_feed', {
      method: 'POST',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ link_token: match[1] }),
      signal: AbortSignal.timeout(10000)
    });
    if (!result.ok) return fail(503);
    const rows = await result.json();
    if (rows === null) return fail(404);
    if (!Array.isArray(rows)) return fail(503);
    return new Response(request.method === 'HEAD' ? null : calendar(rows), {
      headers: { ...headers, 'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="HMT.ics"' }
    });
  } catch {
    return fail(503);
  }
});
