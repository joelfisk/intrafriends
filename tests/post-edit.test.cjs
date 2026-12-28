const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Element {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.children = [];
    this.style = {};
    this.listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.files = [];
    this.textContent = '';
  }
  append(...children) { children.forEach((child) => { child.parent = this; this.children.push(child); }); }
  replaceChildren(...children) { this.children = children; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
  set value(value) { this._value = value; if (this.type === 'file' && value === '') this.files = []; }
  get value() { return this._value; }
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  get isConnected() { return true; }
  getBoundingClientRect() { return { left: 10, top: 50, bottom: 80, height: 50, width: 300 }; }
  showModal() { this.open = true; }
  close() { this.open = false; this.fire('close'); }
  focus() {}
  querySelector() { return new Element('button'); }
  querySelectorAll(selector) {
    const result = [];
    const visit = (element) => {
      if (selector === '.post-card' && element.className === 'post-card') result.push(element);
      element.children.forEach(visit);
    };
    this.children.forEach(visit);
    return result;
  }
  async fire(name) {
    return this.listeners[name]?.({ preventDefault() {}, currentTarget: this });
  }
}

function find(element, predicate) {
  if (predicate(element)) return element;
  for (const child of element.children) {
    const result = find(child, predicate);
    if (result) return result;
  }
}

async function setup(posts, updateResult = { data: { id: 1, content: 'Ändrad text', format_spans: [], revision: 1 }, error: null }, options = {}) {
  const elements = new Map();
  const feed = new Element();
  elements.set('#feed', feed);
  const updates = [];
  const insertions = [];
  const deletions = [];
  const uploads = [];
  const removedImages = [];
  const user = { id: 'my-id', email: 'me@example.com' };
  const client = {
    rpc: options.rpc,
    auth: { onAuthStateChange(callback) { callback('INITIAL_SESSION', { user }); } },
    from(table) {
      if (options.social?.[table]) return options.social[table];
      return {
        select() { return { order() { return { limit: async () => ({ data: posts, error: null }) }; } }; },
        async insert(value) { insertions.push(value); return { error: null }; },
        update(value) {
          const filters = [];
          const builder = {
            eq(column, value) { filters.push([column, value]); return builder; },
            is(column, value) { filters.push([column, value]); return builder; },
            select() { return builder; },
            async maybeSingle() { updates.push({ value, filters }); return updateResult; }
          };
          return builder;
        },
        delete() {
          const filters = [];
          const builder = {
            eq(column, value) { filters.push([column, value]); return builder; },
            is(column, value) { filters.push([column, value]); return builder; },
            select() { return builder; },
            async maybeSingle() { deletions.push(filters); return options.deleteResult || { data: { id: 1, image_path: posts[0].image_path }, error: null }; }
          };
          return builder;
        }
      };
    },
    storage: { from() { return {
      async createSignedUrl() { return options.signedResult || { data: { signedUrl: 'https://example.com/image' } }; },
      async upload(path, file) { uploads.push({ path, file }); return options.uploadResult || { error: null }; },
      async remove(paths) { removedImages.push(...paths); return options.removeResult || { data: paths.map((name) => ({ name })), error: null }; }
    }; } }
  };
  const document = {
    body: new Element('body'),
    createElement(tag) { return new Element(tag); },
    querySelectorAll() { return []; },
    querySelector(selector) {
      if (selector === '.post-edit-form:not([hidden])') return find(feed, (el) => el.className === 'post-edit-form' && !el.hidden);
      if (!elements.has(selector)) elements.set(selector, new Element());
      return elements.get(selector);
    }
  };
  const context = {
    document,
    window: {
      APP_CONFIG: { supabaseUrl: 'https://example.com', supabaseAnonKey: 'public' },
      supabase: { createClient: () => client },
      confirm: () => options.confirm !== false,
      setTimeout: options.schedule,
      clearTimeout() {},
      HmtRichText: {
        create({ className }) {
          const input = new Element('textarea');
          input.className = className || '';
          return {
            element: input,
            input,
            setContent(content) { input.value = content; },
            getContent() { return { text: input.value, spans: options.editorSpans || [] }; },
            setDisabled(disabled) { input.disabled = disabled; }
          };
        },
        render(target, content) { target.textContent = content; }
      },
      HmtCalendar: { setContext(db, member, discussion) { this.discussion = discussion; }, loadMonth() {} },
      HmtFilms: { setContext() {}, loadReviews() {} }
    },
    setTimeout(callback) { callback(); },
    Intl, URL: { createObjectURL: () => 'blob:preview', revokeObjectURL() {} }, crypto: { randomUUID: () => 'id' }, console
  };
  context.innerWidth = 390;
  context.innerHeight = 760;
  context.queueMicrotask = queueMicrotask;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'reactions.js'), 'utf8'), context);
  const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  vm.runInNewContext(source, context);
  await new Promise((resolve) => setImmediate(resolve));
  return { feed, elements, updates, insertions, deletions, uploads, removedImages, document, discussion: context.window.HmtCalendar.discussion };
}

const ownPost = { id: 1, author_id: 'my-id', author_name: 'me@example.com', content: 'Ursprunglig text', format_spans: [], revision: 0, image_path: null, created_at: '2026-01-01T12:00:00Z' };

test('formateringen följer med vid publicering och sparas separat från texten', async () => {
  const { elements, insertions } = await setup([], undefined, { editorSpans: [[4, 7, 1]] });
  const input = find(elements.get('#post-editor'), (el) => el.tagName === 'textarea');
  input.value = 'Ett ord';
  await elements.get('#post-form').fire('submit');
  assert.equal(insertions[0].content, 'Ett ord');
  assert.deepEqual(insertions[0].format_spans, [[4, 7, 1]]);
});

test('formateringen följer med vid redigering', async () => {
  const { feed, updates } = await setup([{ ...ownPost }], undefined, { editorSpans: [[0, 3, 2]] });
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(card, (el) => el.className === 'post-edit-form');
  await form.fire('submit');
  assert.equal(updates[0].value.content, 'Ursprunglig text');
  assert.deepEqual(updates[0].value.format_spans, [[0, 3, 2]]);
});

test('en ny redigering använder den sparade revisionen', async () => {
  const { feed, updates } = await setup([{ ...ownPost }]);
  const card = feed.children[0];
  const edit = find(card, (el) => el.className === 'post-edit-button');
  const form = find(card, (el) => el.className === 'post-edit-form');
  await edit.fire('click');
  await form.fire('submit');
  await edit.fire('click');
  await form.fire('submit');
  assert.deepEqual(updates[0].filters[2], ['revision', 0]);
  assert.deepEqual(updates[1].filters[2], ['revision', 1]);
});

test('bara egna inlägg har redigeringsknapp och ändringar sparas', async () => {
  const other = { ...ownPost, id: 2, author_id: 'other-id', author_name: 'other@example.com' };
  const { feed, updates } = await setup([{ ...ownPost }, other]);
  const [own, another] = feed.children;
  const edit = find(own, (el) => el.className === 'post-edit-button');
  assert.ok(edit);
  assert.equal(find(another, (el) => el.className === 'post-edit-button'), undefined);
  await edit.fire('click');
  const form = find(own, (el) => el.className === 'post-edit-form');
  const textarea = find(form, (el) => el.tagName === 'textarea');
  assert.equal(textarea.value, 'Ursprunglig text');
  textarea.value = 'Ändrad text';
  await form.fire('submit');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].value.content, 'Ändrad text');
  assert.deepEqual(updates[0].filters, [['id', 1], ['author_id', 'my-id'], ['revision', 0], ['image_path', null]]);
  assert.equal(form.hidden, true);
  assert.equal(find(own, (el) => el.className === 'post-text').textContent, 'Ändrad text');
});

test('tomt textinlägg kan inte sparas och avbryt återställer texten', async () => {
  const { feed, updates } = await setup([{ ...ownPost }]);
  const own = feed.children[0];
  const edit = find(own, (el) => el.className === 'post-edit-button');
  await edit.fire('click');
  const form = find(own, (el) => el.className === 'post-edit-form');
  find(form, (el) => el.tagName === 'textarea').value = '  ';
  await form.fire('submit');
  assert.equal(updates.length, 0);
  assert.equal(form.hidden, false);
  assert.match(find(form, (el) => el.className === 'form-message').textContent, /Skriv något/);
  await find(form, (el) => el.textContent === 'Avbryt').fire('click');
  assert.equal(form.hidden, true);
  assert.equal(find(own, (el) => el.className === 'post-text').textContent, 'Ursprunglig text');
});

test('fel vid sparning behåller redigeringen', async () => {
  const { feed } = await setup([{ ...ownPost }], { data: null, error: { message: 'permission denied' } });
  const own = feed.children[0];
  await find(own, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(own, (el) => el.className === 'post-edit-form');
  const textarea = find(form, (el) => el.tagName === 'textarea');
  textarea.value = 'Osparad text';
  await form.fire('submit');
  assert.equal(form.hidden, false);
  assert.equal(textarea.value, 'Osparad text');
  assert.equal(textarea.disabled, false);
  assert.match(find(form, (el) => el.className === 'form-message').textContent, /Det gick inte att bekräfta/);
});

test('ett bildinlägg kan sparas utan text', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/image.jpg' };
  const { feed, updates } = await setup([imagePost], { data: { id: 1, content: '' }, error: null });
  const own = feed.children[0];
  await find(own, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(own, (el) => el.className === 'post-edit-form');
  find(form, (el) => el.tagName === 'textarea').value = '';
  await form.fire('submit');
  assert.equal(updates[0].value.content, '');
  assert.equal(form.hidden, true);
  assert.equal(find(own, (el) => el.className === 'post-text').hidden, true);
  assert.ok(find(own, (el) => el.className === 'post-image'));
});

test('ett nytt inlägg kan inte publiceras medan redigering pågår', async () => {
  const { feed, elements } = await setup([{ ...ownPost }]);
  await find(feed.children[0], (el) => el.className === 'post-edit-button').fire('click');
  await elements.get('#post-form').fire('submit');
  assert.match(elements.get('#post-error').textContent, /Spara eller avbryt redigeringen/);
});

test('avbruten radering tar inte bort inlägget', async () => {
  const { feed, deletions } = await setup([{ ...ownPost }], undefined, { confirm: false });
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  await find(card, (el) => el.className === 'danger-button').fire('click');
  assert.equal(deletions.length, 0);
  assert.equal(feed.children[0], card);
});

test('radering tar bort eget inlägg och dess bild', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/old.jpg' };
  const { feed, deletions, removedImages, elements } = await setup([imagePost]);
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  await find(card, (el) => el.className === 'danger-button').fire('click');
  assert.deepEqual(deletions[0], [['id', 1], ['author_id', 'my-id'], ['revision', 0], ['image_path', 'my-id/old.jpg']]);
  assert.deepEqual(removedImages, ['my-id/old.jpg']);
  assert.equal(elements.get('#post-count').textContent, '0 INLÄGG');
  assert.equal(feed.children[0].className, 'empty-state');
});

test('byte av bild sparar den nya innan den gamla tas bort', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/old.jpg' };
  const { feed, updates, uploads, removedImages } = await setup([imagePost]);
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(card, (el) => el.className === 'post-edit-form');
  const input = find(form, (el) => el.type === 'file');
  input.files = [{ type: 'image/png', size: 100 }];
  await input.fire('change');
  assert.equal(find(form, (el) => el.className === 'post-edit-preview').hidden, false);
  await form.fire('submit');
  assert.equal(uploads[0].path, 'my-id/id.png');
  assert.equal(updates[0].value.image_path, 'my-id/id.png');
  assert.deepEqual(removedImages, ['my-id/old.jpg']);
  assert.equal(find(card, (el) => el.className === 'post-image').hidden, false);
});

test('en bild kan tas bort och ångras innan ändringen sparas', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/old.jpg' };
  const { feed, updates, removedImages } = await setup([imagePost]);
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(card, (el) => el.className === 'post-edit-form');
  const remove = find(form, (el) => el.className === 'image-remove-button');
  const restore = find(form, (el) => el.className === 'image-restore-button');
  const frame = find(form, (el) => el.className === 'post-edit-image-frame');
  const preview = find(form, (el) => el.className === 'post-edit-preview');
  assert.equal(frame.hidden, false);
  assert.equal(preview.src, 'https://example.com/image');
  assert.equal(find(card, (el) => el.className === 'post-image').hidden, true);
  await remove.fire('click');
  assert.equal(frame.hidden, true);
  assert.equal(restore.hidden, false);
  await restore.fire('click');
  assert.equal(frame.hidden, false);
  assert.equal(restore.hidden, true);
  await remove.fire('click');
  await form.fire('submit');
  assert.equal(updates[0].value.image_path, null);
  assert.deepEqual(removedImages, ['my-id/old.jpg']);
  assert.equal(find(card, (el) => el.className === 'post-image').hidden, true);
});

test('välja ny bild och sedan ta bort den tar även bort originalbilden vid sparning', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/old.jpg' };
  const { feed, updates, uploads, removedImages } = await setup([imagePost]);
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(card, (el) => el.className === 'post-edit-form');
  const input = find(form, (el) => el.type === 'file');
  const preview = find(form, (el) => el.className === 'post-edit-preview');
  input.files = [{ type: 'image/png', size: 100 }];
  await input.fire('change');
  assert.equal(preview.src, 'blob:preview');
  await find(form, (el) => el.className === 'image-remove-button').fire('click');
  assert.equal(find(form, (el) => el.className === 'post-edit-image-frame').hidden, true);
  assert.match(find(form, (el) => el.className === 'post-image-state').textContent, /tas bort när du sparar/);
  await form.fire('submit');
  assert.equal(uploads.length, 0);
  assert.equal(updates[0].value.image_path, null);
  assert.deepEqual(removedImages, ['my-id/old.jpg']);
});

test('återställ originalbild och avbryt lämnar inlägget oförändrat', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/old.jpg' };
  const { feed, updates, uploads, removedImages } = await setup([imagePost]);
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(card, (el) => el.className === 'post-edit-form');
  const input = find(form, (el) => el.type === 'file');
  input.files = [{ type: 'image/png', size: 100 }];
  await input.fire('change');
  await find(form, (el) => el.className === 'image-restore-button').fire('click');
  assert.equal(find(form, (el) => el.className === 'post-edit-preview').src, 'https://example.com/image');
  await find(form, (el) => el.textContent === 'Avbryt').fire('click');
  assert.equal(find(card, (el) => el.className === 'post-image').hidden, false);
  assert.equal(updates.length, 0);
  assert.equal(uploads.length, 0);
  assert.equal(removedImages.length, 0);
});

test('en bild som inte kan visas kan ändå tas bort', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/old.jpg' };
  const { feed, updates, removedImages } = await setup([imagePost], undefined, { signedResult: { data: null } });
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(card, (el) => el.className === 'post-edit-form');
  assert.equal(find(form, (el) => el.className === 'post-image-fallback').hidden, false);
  await find(form, (el) => el.className === 'image-remove-button').fire('click');
  await form.fire('submit');
  assert.equal(updates[0].value.image_path, null);
  assert.deepEqual(removedImages, ['my-id/old.jpg']);
});

test('osäkert uppdateringsfel tar inte bort en nyuppladdad bild', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/old.jpg' };
  const { feed, removedImages } = await setup([imagePost], { data: null, error: { message: 'network error' }, status: 0 });
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(card, (el) => el.className === 'post-edit-form');
  const input = find(form, (el) => el.type === 'file');
  input.files = [{ type: 'image/jpeg', size: 100 }];
  await input.fire('change');
  await form.fire('submit');
  assert.deepEqual(removedImages, []);
  assert.equal(form.hidden, false);
  assert.match(find(form, (el) => el.className === 'form-message').textContent, /Ladda om sidan/);
});

test('misslyckad bildradering meddelas utan att inlägget återställs', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/old.jpg' };
  const { feed, elements } = await setup([imagePost], undefined, { removeResult: { data: null, error: { message: 'denied' } } });
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  await find(card, (el) => el.className === 'danger-button').fire('click');
  assert.equal(feed.children[0].className, 'empty-state');
  assert.match(elements.get('#feed-notice').textContent, /bilden kunde inte tas bort/);
});

test('en konflikt lämnar den gamla bilden och rensar den nya uppladdningen', async () => {
  const imagePost = { ...ownPost, image_path: 'my-id/old.jpg' };
  const { feed, removedImages } = await setup([imagePost], { data: null, error: null });
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(card, (el) => el.className === 'post-edit-form');
  const input = find(form, (el) => el.type === 'file');
  input.files = [{ type: 'image/png', size: 100 }];
  await input.fire('change');
  await form.fire('submit');
  assert.deepEqual(removedImages, ['my-id/id.png']);
  assert.equal(form.hidden, false);
  assert.match(find(form, (el) => el.className === 'form-message').textContent, /Ladda om sidan/);
});

test('bild och text kan inte tas bort samtidigt utan att inlägget raderas', async () => {
  const { feed, updates } = await setup([{ ...ownPost, content: '', image_path: 'my-id/old.jpg' }]);
  const card = feed.children[0];
  await find(card, (el) => el.className === 'post-edit-button').fire('click');
  const form = find(card, (el) => el.className === 'post-edit-form');
  await find(form, (el) => el.className === 'image-remove-button').fire('click');
  await form.fire('submit');
  assert.equal(updates.length, 0);
  assert.match(find(form, (el) => el.className === 'form-message').textContent, /Skriv något eller välj en bild/);
});

test('Snapchat-post sparas med serverns tidsgräns och nästa inlägg blir vanligt', async () => {
  const calls = [];
  const { elements, insertions } = await setup([], undefined, {
    rpc: async (name, args) => {
      calls.push({ name, args });
      return { data: { expires_at: new Date(Date.now() + 43200000).toISOString() } };
    }
  });
  const input = find(elements.get('#post-editor'), (el) => el.tagName === 'textarea');
  input.value = 'Tillfälligt';
  elements.get('#post-snap').checked = true;
  await elements.get('#post-form').fire('submit');
  assert.equal(calls[0].name, 'hmt_save_snap');
  assert.equal(calls[0].args.body_text, 'Tillfälligt');
  assert.equal(calls[0].args.expires_at, undefined);
  assert.equal(elements.get('#post-snap').checked, false);
  assert.equal(insertions.length, 0);
  input.value = 'Vanligt';
  await elements.get('#post-form').fire('submit');
  assert.equal(insertions[0].content, 'Vanligt');
});

test('saknad Snapchat-funktion skapar aldrig ett permanent inlägg', async () => {
  const { elements, insertions } = await setup([], undefined, { rpc: async () => ({ error: { code: 'PGRST202' } }) });
  const input = find(elements.get('#post-editor'), (el) => el.tagName === 'textarea');
  input.value = 'Tillfälligt';
  elements.get('#post-snap').checked = true;
  await elements.get('#post-form').fire('submit');
  assert.equal(insertions.length, 0);
  assert.equal(input.value, 'Tillfälligt');
  assert.equal(elements.get('#post-snap').checked, true);
  assert.match(elements.get('#post-error').textContent, /supabase-snapchat.sql/);
});

test('utgångna inlägg filtreras bort och öppna flöden städas vid tidsgränsen', async () => {
  let expire;
  const { feed } = await setup([
    { ...ownPost, id: 2, expires_at: new Date(Date.now() - 60000).toISOString() },
    { ...ownPost, id: 3, expires_at: new Date(Date.now() + 60000).toISOString() },
    ownPost
  ], undefined, { schedule(callback) { expire = callback; } });
  const cards = feed.querySelectorAll('.post-card');
  assert.equal(cards.length, 2);
  assert.ok(find(cards[0], (el) => el.className === 'snap-expiry'));
  cards[0].expiration = Date.now() - 1;
  expire();
  assert.deepEqual(feed.querySelectorAll('.post-card'), [cards[1]]);
});


function feedSocial(comments, likes = [], history = []) {
  const sources = {};
  for (const [table, data] of Object.entries({ post_comments: comments, post_likes: likes, post_comment_history: history })) {
    sources[table] = { select() { return this; }, in() { return this; }, eq() { return this; }, order() { return this; }, data };
  }
  return sources;
}

test('hjärtlistan visar användarna utan att ändra egna reaktioner', async () => {
  const { feed, insertions, deletions } = await setup([ownPost], undefined, {
    social: feedSocial([], [
      { post_id: 1, user_id: 'my-id', actor_name: 'Kim' },
      { post_id: 1, user_id: 'other', actor_name: 'Anna' }
    ])
  });
  const button = find(feed, el => el.className === 'reactor-toggle');
  const list = find(feed, el => el.className === 'reactor-list');
  assert.equal(list.hidden, true);
  await button.fire('click');
  assert.equal(list.hidden, false);
  assert.deepEqual(list.children.map(el => el.textContent), ['Kim (du)', 'Anna']);
  await button.fire('click');
  assert.equal(list.hidden, true);
  assert.equal(insertions.length + deletions.length, 0);
});

test('bara egna kommentarer kan ändras och historiken visar tidigare text', async () => {
  const mine = { id: 8, post_id: 1, author_id: 'my-id', author_name: 'Kim', content: 'Före', revision: 0 };
  const social = feedSocial([mine, { ...mine, id: 9, author_id: 'other' }], [], [
    { revision: 0, content: 'Före', written_at: ownPost.created_at }
  ]);
  const filters = [];
  social.post_comments.update = (value) => ({
    eq(key, val) { filters.push([key, val]); return this; },
    select() { return this; },
    maybeSingle() { return { data: { ...value, revision: 1 } }; }
  });
  const { feed } = await setup([ownPost], undefined, { social });
  const [first, second] = find(feed, el => el.className === 'comment-list').children;
  assert.equal(find(second, el => el.className === 'comment-edit'), undefined);
  await find(first, el => el.className === 'comment-edit').fire('click');
  const editor = find(first, el => el.className === 'comment-editor');
  editor.children[0].value = '    ';
  await editor.fire('submit');
  assert.equal(filters.length, 0);
  editor.children[0].value = 'Efter';
  await editor.fire('submit');
  assert.deepEqual(filters, [['id', 8], ['author_id', 'my-id'], ['revision', 0]]);
  assert.equal(find(first, el => el.tagName === 'p').textContent, 'Efter');
  const history = find(first, el => el.tagName === 'details');
  assert.equal(history.hidden, false);
  history.open = true;
  await history.fire('toggle');
  assert.equal(find(history, el => el.tagName === 'p').textContent, 'Före');
});

test('välj, byt och ta bort emojier på inlägg och kommentarer', async () => {
  const calls = [];
  const { feed, document } = await setup([ownPost], undefined, {
    social: feedSocial([{ id: 82, post_id: 1, author_id: 'other', author_name: 'Kim', content: 'Bra!' }]),
    rpc: async (name, args) => { calls.push([name, args.target_table, args.target_id, args.emoji]); return { error: null }; }
  });
  const button = find(feed, el => el.className === 'reaction-trigger');
  const comment = find(feed, el => el.className === 'comment');
  async function pick(trigger, emoji) {
    await trigger.fire('click');
    await find(document.body, el => el.textContent === emoji).fire('click');
  }
  await pick(button, '❤️');
  await pick(button, '😂');
  await pick(button, '😂');
  assert.equal(button['aria-pressed'], 'false');
  await pick(find(comment, el => el.className === 'reaction-trigger'), '👍');
  assert.deepEqual(calls, [
    ['hmt_react','post_likes','1','❤️'],
    ['hmt_react','post_likes','1','😂'],
    ['hmt_react','post_likes','1',null],
    ['hmt_react','post_comment_reactions','82','👍']
  ]);
});

test('en ny kalenderkommentar kopplas till rätt händelse och har en egen reaktionsknapp', async () => {
  const inserts = [];
  const { discussion } = await setup([], undefined, {
    social: { calendar_comments: {
      data: [], select() { return this; }, eq() { return this; }, order() { return this; },
      insert(values) { inserts.push(values); return this; },
      maybeSingle() { return { data: { id: 'comment-id', author_name: 'Kim', content: 'Hej!' } }; }
    } }
  });
  const container = new Element();
  await discussion({id:'fika'},container);
  const form = find(container, el => el.className === 'comment-form');
  form.children[0].value = ' Hej! ';
  await form.fire('submit');
  assert.equal(inserts[0].event_id, 'fika');
  assert.equal(inserts[0].content, 'Hej!');
  assert.equal(find(container, el => el.className === 'comment-count').textContent, '1 kommentar');
  const row = find(container, el => el.className === 'comment');
  assert.ok(find(row, el => el.className === 'reaction-trigger'));
});
