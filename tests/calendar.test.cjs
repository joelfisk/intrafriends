const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.listeners = {};
    this.attributes = {};
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.open = false;
    this._text = '';
    this.classList = {
      toggle: (name, force) => this.toggleClass(name, force),
      add: (name) => this.toggleClass(name, true),
      remove: (name) => this.toggleClass(name, false),
      contains: (name) => this.className.split(/\s+/).includes(name)
    };
  }
  toggleClass(name, force) {
    const classes = new Set(this.className.split(/\s+/).filter(Boolean));
    if (force) classes.add(name); else classes.delete(name);
    this.className = [...classes].join(' ');
  }
  append(...children) { children.forEach((child) => { child.parent = this; this.children.push(child); }); }
  replaceChildren(...children) { this._text = ''; this.children = []; this.append(...children); }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text || this.children.map((child) => child.textContent).join(''); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  fire(name, extra = {}) { return this.listeners[name]?.({ preventDefault() {}, target: this, ...extra }); }
}

function find(element, predicate) {
  if (predicate(element)) return element;
  for (const child of element.children) {
    const result = find(child, predicate);
    if (result) return result;
  }
}

async function setup({ initialEvents = [], failLoad = false, userId = 'user-1' } = {}) {
  const ids = ['#calendar-grid', '#calendar-month', '#calendar-agenda-heading', '#calendar-agenda-list', '#event-dialog', '#event-form', '#event-details-view', '#event-title', '#event-date', '#event-time', '#event-details', '#event-save', '#event-cancel', '#event-edit', '#event-delete', '#event-error', '#event-detail-date', '#event-detail-description', '#event-detail-author', '#event-dialog-title', '#event-close', '#calendar-prev', '#calendar-next', '#calendar-today', '#calendar-add', '#calendar-agenda-add', '#calendar-error'];
  const elements = new Map(ids.map((id) => [id, new Element(id === '#event-dialog' ? 'dialog' : 'div')]));
  const events = initialEvents.map((event) => ({ ...event }));
  const inserts = [];
  const updates = [];
  const deletes = [];
  let nextId = 1;

  const client = {
    from() {
      return {
        select() {
          const query = { start: '', end: '' };
          const builder = {
            gte(_column, value) { query.start = value; return builder; },
            lt(_column, value) { query.end = value; return builder; },
            then(resolve, reject) {
              if (failLoad) return Promise.resolve({ data: null, error: { code: '42P01' } }).then(resolve, reject);
              return Promise.resolve({ data: events.filter((event) => event.event_date >= query.start && event.event_date < query.end), error: null }).then(resolve, reject);
            }
          };
          return builder;
        },
        insert(values) {
          inserts.push({ ...values });
          let selected = false;
          return {
            select() { selected = true; return this; },
            async maybeSingle() {
              const event = { id: `new-${nextId++}`, created_by: userId, creator_name: 'friend@example.com', created_at: new Date().toISOString(), ...values };
              events.push(event);
              return { data: selected ? { id: event.id } : event, error: null };
            }
          };
        },
        update(values) {
          const filters = {};
          let selected = false;
          const builder = {
            eq(column, value) { filters[column] = value; return builder; },
            select() { selected = true; return builder; },
            async maybeSingle() {
              const event = events.find((item) => item.id === filters.id && item.created_by === filters.created_by);
              if (!event) return { data: null, error: null };
              updates.push({ ...values });
              Object.assign(event, values);
              return { data: selected ? { id: event.id } : event, error: null };
            }
          };
          return builder;
        },
        delete() {
          const filters = {};
          let selected = false;
          const builder = {
            eq(column, value) { filters[column] = value; return builder; },
            select() { selected = true; return builder; },
            async maybeSingle() {
              const index = events.findIndex((item) => item.id === filters.id && item.created_by === filters.created_by);
              if (index < 0) return { data: null, error: null };
              const [removed] = events.splice(index, 1);
              deletes.push(removed.id);
              return { data: selected ? { id: removed.id } : removed, error: null };
            }
          };
          return builder;
        }
      };
    }
  };
  const banners = [new Element('button'), new Element('button')];
  for (const banner of banners) banner.dataset = {};
  const document = {
    querySelectorAll(selector) { return selector === '.upcoming-event' ? banners : []; },
    createElement(tag) { return new Element(tag); },
    querySelector(selector) { return elements.get(selector) || (elements.set(selector, new Element()), elements.get(selector)); }
  };
  const context = {
    document,
    window: { confirm: () => true },
    Intl,
    Date,
    setTimeout,
    console
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'calendar.js'), 'utf8'), context);
  const calendar = context.window.HmtCalendar;
  calendar.setContext(client, { id: userId });
  await calendar.loadMonth();
  await new Promise((resolve) => setImmediate(resolve));
  return { calendar, banners, elements, events, inserts, updates, deletes, client };
}

function click(element) { return element.fire('click'); }

test('kalender visar månadens dagar och dagens agenda', async () => {
  const today = new Date();
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const event = { id: 'existing', created_by: 'user-1', creator_name: 'friend@example.com', title: 'Gemensam fika', event_date: key, event_time: null, details: 'Ta med kaffe' };
  const { elements } = await setup({ initialEvents: [event] });
  const grid = elements.get('#calendar-grid');
  assert.ok(grid.children.some((day) => day.classList.contains('is-today')));
  assert.ok(find(grid, (el) => el.className === 'calendar-event-chip' && el.textContent === 'Gemensam fika'));
  assert.match(elements.get('#calendar-agenda-heading').textContent, /\d{1,2}/);
  assert.match(elements.get('#calendar-agenda-list').textContent, /Gemensam fika/);
});

test('inloggad medlem kan skapa och se en delad händelse', async () => {
  const { elements, events, inserts } = await setup();
  await click(elements.get('#calendar-add'));
  assert.equal(elements.get('#event-dialog').open, true);
  elements.get('#event-title').value = 'Spelkväll';
  elements.get('#event-date').value = '2026-12-29';
  elements.get('#event-time').value = '19:30';
  elements.get('#event-details').value = 'Ta med ett spel';
  await elements.get('#event-form').fire('submit');
  assert.equal(inserts[0].title, 'Spelkväll');
  assert.equal(inserts[0].event_date, '2026-12-29');
  assert.equal(events[0].creator_name, 'friend@example.com');
  assert.equal(elements.get('#event-dialog').open, false);
  assert.match(elements.get('#calendar-agenda-list').textContent, /Spelkväll/);
});

test('skaparen kan redigera och ta bort en händelse', async () => {
  const today = new Date();
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const event = { id: 'owned', created_by: 'user-1', creator_name: 'friend@example.com', title: 'Gamla rubriken', event_date: key, event_time: null, details: '' };
  const { elements, updates, deletes, events } = await setup({ initialEvents: [event] });
  await click(find(elements.get('#calendar-grid'), (el) => el.className === 'calendar-event-chip'));
  assert.equal(elements.get('#event-edit').hidden, false);
  await click(elements.get('#event-edit'));
  elements.get('#event-title').value = 'Ny rubrik';
  await elements.get('#event-form').fire('submit');
  assert.equal(updates[0].title, 'Ny rubrik');
  assert.equal(events[0].title, 'Ny rubrik');
  await click(find(elements.get('#calendar-grid'), (el) => el.className === 'calendar-event-chip'));
  await click(elements.get('#event-delete'));
  assert.deepEqual(deletes, ['owned']);
  assert.equal(events.length, 0);
});

test('händelse från annan medlem visas men saknar redigeringsknappar', async () => {
  const today = new Date();
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const event = { id: 'other', created_by: 'another-user', creator_name: 'other@example.com', title: 'Födelsedag', event_date: key, event_time: '10:00', details: '' };
  const { elements } = await setup({ initialEvents: [event] });
  await click(find(elements.get('#calendar-grid'), (el) => el.className === 'calendar-event-chip'));
  assert.equal(elements.get('#event-edit').hidden, true);
  assert.equal(elements.get('#event-delete').hidden, true);
  assert.equal(elements.get('#event-form').hidden, true);
  assert.match(elements.get('#event-dialog-title').textContent, /Födelsedag/);
  assert.match(elements.get('#event-detail-date').textContent, /10:00/);
});

test('öppning av en händelse väljer dess dag i kalendern', async () => {
  const today = new Date();
  const otherDay = new Date(today.getFullYear(), today.getMonth(), Math.min(today.getDate() + 1, new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()), 12);
  const key = `${otherDay.getFullYear()}-${String(otherDay.getMonth() + 1).padStart(2, '0')}-${String(otherDay.getDate()).padStart(2, '0')}`;
  const event = { id: 'later', created_by: 'another-user', creator_name: 'other@example.com', title: 'Senare', event_date: key, event_time: null, details: '' };
  const { elements } = await setup({ initialEvents: [event] });
  await click(find(elements.get('#calendar-grid'), (el) => el.className === 'calendar-event-chip'));
  assert.ok(elements.get('#calendar-grid').children.some((day) => day.classList.contains('is-selected') && find(day, (el) => el.className === 'calendar-day-number' && el.textContent === String(otherDay.getDate()))));
  assert.match(elements.get('#calendar-agenda-list').textContent, /Senare/);
});

test('saknad kalendertabell visar instruktion om databasen', async () => {
  const { elements } = await setup({ failLoad: true });
  assert.equal(elements.get('#calendar-error').hidden, false);
  assert.match(elements.get('#calendar-error').textContent, /SQL-fråga/);
});

test('medlem ser andras svar och kan ändra sitt eget svar', async () => {
  const { elements, client, calendar } = await setup();
  await click(elements.get('#calendar-add'));
  elements.get('#event-title').value = 'Fika';
  await elements.get('#event-form').fire('submit');
  const replies = [{ user_id: 'other', user_name: 'Kim', response: 'maybe' }];
  const statuses = [];
  client.from = (table) => ({
    select: () => ({ eq: () => ({ data: table === 'calendar_rsvps' ? replies : [] }) }),
    upsert(row, options) {
      assert.equal(options.onConflict, 'event_id,user_id');
      replies[1] = row;
      return {};
    },
    update: ({ status }) => ({ eq: () => ({ eq: () => { statuses.push(status); return {}; } }) })
  });
  calendar.setContext(client, { id: 'guest', email: 'guest@example.org' });
  const group = elements.get('#event-rsvp');
  const buttons = ['yes', 'no'].map((rsvp) => {
    const button = new Element('button');
    button.dataset = { rsvp };
    button.closest = () => button;
    return button;
  });
  group.querySelectorAll = () => buttons;
  await click(find(elements.get('#calendar-grid'), (el) => el.className === 'calendar-event-chip'));
  assert.equal(elements.get('#event-invite-wrap').hidden, true);
  for (const target of buttons) await group.fire('click', { target });
  assert.deepEqual(statuses, ['accepted', 'declined']);
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'false');
  assert.match(elements.get('#event-attendees').textContent, /KimKanskeguest@example.orgNej/);
});

test('misslyckad inbjudan kan skickas igen utan att skapa en ny händelse', async () => {
  const { elements, client, events } = await setup();
  const original = client.from;
  const rows = [];
  let failed = false;
  client.from = (table) => table === 'calendar_events' ? original() : {
    select: () => ({ eq: () => ({ data: table === 'calendar_invitations' ? rows : [] }) }),
    insert: (values) => ({ select() {
      if (!failed) { failed = true; return { error: new Error() }; }
      rows.push(...values.map((row) => ({ ...row, status: 'pending', invitee_id: 'guest' })));
      return { data: rows };
    } })
  };
  await click(elements.get('#calendar-add'));
  elements.get('#event-title').value = 'Fika';
  elements.get('#event-create-invites').value = 'Kim@example.org, kim@example.org';
  await elements.get('#event-form').fire('submit');
  assert.equal(elements.get('#event-invite-wrap').hidden, false);
  assert.match(elements.get('#event-invite-message').textContent, /sparades/);
  const form = elements.get('#event-invite-form');
  form.querySelector = () => new Element('button');
  await form.fire('submit');
  assert.equal(events.length, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].event_id, events[0].id);
  assert.match(elements.get('#event-attendees').textContent, /kim@example.orgInbjuden/);
});

test('notis öppnar rätt händelse i en annan månad även med samma rubrik', async () => {
  const event = { event_date: '2035-05-02', title: 'Fika', created_by: 'other', creator_name: 'Kim' };
  const { calendar, client, elements } = await setup({ initialEvents: [
    { ...event, id: 'a', details: 'Första' }, { ...event, id: 'b', details: 'Andra' }
  ] });
  const original = client.from;
  client.from = () => ({
    select: (fields) => fields === 'event_date'
      ? { eq: (_, id) => ({ maybeSingle: () => ({ data: id === 'b' ? event : null }) }) }
      : original().select()
  });
  await calendar.openById('b');
  assert.equal(elements.get('#event-detail-description').textContent, 'Andra');
});

test('båda bannrarna visar nästa händelse oavsett vald månad och döljs när kalendern är tom', async () => {
  const { calendar, client, banners } = await setup();
  let next = { id: 'later', title: 'Sommarfest', event_date: '2030-07-14', event_time: '18:30:00' };
  const order = [];
  let filter, start, count;
  let reply = null;
  const filters = {};
  client.from = (table) => ({
    select() { return this; },
    eq(key, value) { filters[key] = value; return this; },
    gte(column, value) { start = [column, value]; return this; },
    or(value) { filter = value; return this; },
    order(column, options) { order.push([column, options?.nullsFirst]); return this; },
    limit(value) { count = value; return this; },
    maybeSingle() { return { data: table === 'calendar_rsvps' ? reply : next }; }
  });
  await calendar.loadUpcoming();
  assert.equal(start[0], 'event_date');
  assert.match(filter, /^event_date\.gt\.\d{4}-\d{2}-\d{2},event_time\.is\.null,event_time\.gte\.\d{2}:\d{2}$/);
  assert.ok(filter.startsWith('event_date.gt.' + start[1]));
  assert.deepEqual(order.slice(0, 2), [['event_date', undefined], ['event_time', false]]);
  assert.equal(count, 1);
  for (const banner of banners) {
    assert.equal(banner.hidden, false);
    assert.equal(banner.dataset.eventId, 'later');
    assert.match(banner.textContent, /Sommarfest.*14 juli 2030.*18:30/);
  }
  assert.deepEqual(filters, { event_id: 'later', user_id: 'user-1' });
  reply = { response: 'yes' };
  await calendar.loadUpcoming();
  assert.ok(banners.every((banner) => banner.classList.contains('is-accepted') && banner.textContent.includes('Du kommer')));
  reply.response = 'maybe';
  next.event_time = null;
  await calendar.loadUpcoming();
  assert.ok(banners.every((banner) => !banner.classList.contains('is-accepted') && banner.textContent.includes('Hela dagen')));
  next = null;
  await calendar.loadUpcoming();
  assert.ok(banners.every((banner) => banner.hidden && !banner.dataset.eventId));
});

test('ett sent svar efter utloggning visar inte bannern igen', async () => {
  const { calendar, client, banners } = await setup();
  let finish;
  const query = { maybeSingle() { return new Promise((resolve) => { finish = resolve; }); } };
  for (const method of ['select', 'gte', 'or', 'order', 'limit']) query[method] = () => query;
  client.from = () => query;
  const loading = calendar.loadUpcoming();
  calendar.setContext(client, null);
  finish({ data: { id: 'later', title: 'Fika', event_date: '2030-08-01' } });
  await loading;
  assert.ok(banners.every((banner) => banner.hidden && !banner.dataset.eventId));
});
