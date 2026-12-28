const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const vm = require('node:vm');

function fixture(rows) {
  let serve;
  const token = 'a'.repeat(64);
  const source = fs.readFileSync(require.resolve('../supabase/functions/calendar-feed/index.ts'), 'utf8');
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Deno: { env: { get: () => 'mock' }, serve: (fn) => { serve = fn; } },
    Response, URL, AbortSignal, TextEncoder,
    fetch: async (_, options) => Response.json(JSON.parse(options.body).link_token === token ? rows : null)
  });
  return (key = token, method = 'GET') => serve(new Request('https://example.test/functions/v1/calendar-feed/' + key + '.ics', { method }));
}

test('kalendern avvisar saknade och återkallade länkar men tillåter en tom kalender', async () => {
  const request = fixture([]);
  assert.equal((await request('')).status, 404);
  assert.equal((await request('b'.repeat(64))).status, 404);
  assert.equal((await request(undefined, 'POST')).status, 405);
  const head = await request(undefined, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.match(await (await request()).text(), /BEGIN:VCALENDAR[\s\S]*END:VCALENDAR/);
});

test('exporten bevarar heldagar, tid, uppdateringar och svensk text utan att läcka svar', async () => {
  const event = { id: 'one', title: 'Räkor 🦐'.repeat(30), details: 'Plats, A; B\r\nEND:VEVENT',
    date: '2030-07-14', starts: null, modified: '2030-01-03T10:00:00Z', revision: 3, invitee_email: 'private@example.test' };
  const response = await fixture([event, { ...event, id: 'two', starts: '2030-07-14T12:00:00+02:00' }])();
  assert.match(response.headers.get('content-type'), /text\/calendar/);
  const raw = await response.text();
  assert.ok(raw.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  const ics = raw.replace(/\r\n /g, '');
  assert.equal(ics.match(/^END:VEVENT/gm).length, 2);
  assert.ok(ics.includes('SUMMARY:' + event.title));
  assert.ok(ics.includes('DESCRIPTION:Plats\\, A\\; B\\nEND:VEVENT'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20300714'));
  assert.ok(ics.includes('DTSTART:20300714T100000Z'));
  assert.ok(ics.includes('SEQUENCE:3'));
  assert.ok(!ics.includes(event.invitee_email));
});
