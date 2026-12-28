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
    this.classList = { toggle: (name, enabled) => { if (enabled) this.className = `${this.className} ${name}`.trim(); else this.className = this.className.split(' ').filter((item) => item !== name).join(' '); } };
  }
  append(...children) { children.forEach((child) => { child.parent = this; this.children.push(child); }); }
  replaceChildren(...children) { this._text = ''; this.children = []; this.append(...children); }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text || this.children.map((child) => child.textContent).join(''); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() {}
  async fire(name, event = {}) { return this.listeners[name]?.({ preventDefault() {}, target: this, ...event }); }
}

function find(element, predicate) {
  if (predicate(element)) return element;
  for (const child of element.children) {
    const result = find(child, predicate);
    if (result) return result;
  }
}

async function setup({ initial = [], userId = 'user-1', failLoad = false, tmdbError = null, tmdbResults = null } = {}) {
  const ids = ['#film-list', '#film-search', '#film-filter-genre', '#film-filter-score', '#film-sort', '#film-dialog', '#film-form', '#film-title', '#film-genre', '#tmdb-search', '#tmdb-search-button', '#tmdb-results', '#tmdb-search-message', '#tmdb-selected', '#tmdb-selected-poster', '#tmdb-selected-title', '#tmdb-clear', '#film-user-score', '#film-tomatometer', '#film-popcornmeter', '#film-rt-url', '#film-review', '#film-save', '#film-delete', '#film-form-error', '#film-count', '#film-dialog-title', '#film-close', '#film-cancel', '#film-add', '#films-error'];
  const elements = new Map(ids.map((id) => [id, new Element(id === '#film-dialog' ? 'dialog' : 'div')]));
  const reviews = initial.map((review) => ({ ...review }));
  const inserts = [];
  const updates = [];
  const deletes = [];
  const tmdbQueries = [];
  const rpcCalls = [];
  let nextId = 1;

  const client = {
    async rpc(name) {
      rpcCalls.push(name);
      if (name === 'clear_expired_tmdb_posters') {
        const cutoff = Date.now() - 179 * 24 * 60 * 60 * 1000;
        reviews.forEach((review) => {
          if (review.tmdb_movie_id && (!review.poster_fetched_at || Date.parse(review.poster_fetched_at) < cutoff)) {
            review.tmdb_movie_id = null;
            review.poster_path = null;
            review.poster_fetched_at = null;
          }
        });
      }
      return { data: null, error: null };
    },
    functions: {
      async invoke(name, { body }) {
        tmdbQueries.push({ name, body });
        return tmdbError
          ? { data: null, error: tmdbError }
          : { data: { results: tmdbResults || [{ id: 123, title: 'The Example Film', originalTitle: 'Example Original', posterPath: '/example-poster.jpg', genres: ['Science fiction'] }] }, error: null };
      }
    },
    from() {
      return {
        select() {
          return {
            order() { return this; },
            async limit() { return failLoad ? { data: null, error: { code: '42P01' } } : { data: reviews, error: null }; }
          };
        },
        insert(values) {
          let selected = false;
          return {
            select() { selected = true; return this; },
            async maybeSingle() {
              inserts.push({ ...values });
              const review = { id: `review-${nextId++}`, author_id: userId, reviewer_name: 'me@example.com', created_at: new Date().toISOString(), poster_fetched_at: values.tmdb_movie_id && values.poster_path ? new Date().toISOString() : null, ...values };
              reviews.push(review);
              return { data: selected ? { id: review.id } : review, error: null };
            }
          };
        },
        update(values) {
          const filters = {};
          let selected = false;
          const builder = {
            eq(column, value) { filters[column] = value; return builder; },
            in(column, value) { filters[column] = value; return builder; },
            lt(column, value) { filters[column] = value; return builder; },
            is(column, value) { filters[column] = value; return builder; },
            select() { selected = true; return builder; },
            async maybeSingle() {
              const review = reviews.find((item) => item.id === filters.id && item.author_id === filters.author_id);
              if (!review) return { data: null, error: null };
              updates.push({ ...values });
              Object.assign(review, values);
              return { data: selected ? { id: review.id } : review, error: null };
            },
            then(resolve, reject) {
              const matches = reviews.filter((item) => Object.entries(filters).every(([column, value]) => {
                if (column === 'id' && Array.isArray(value)) return value.includes(item.id);
                if (column === 'poster_fetched_at' && typeof value === 'string') return item.poster_fetched_at < value;
                if (column === 'poster_fetched_at' && value === null) return item.poster_fetched_at == null;
                return item[column] === value;
              }));
              matches.forEach((review) => Object.assign(review, values));
              if (matches.length) updates.push({ ...values });
              return Promise.resolve({ data: matches, error: null }).then(resolve, reject);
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
              const index = reviews.findIndex((item) => item.id === filters.id && item.author_id === filters.author_id);
              if (index < 0) return { data: null, error: null };
              const [review] = reviews.splice(index, 1);
              deletes.push(review.id);
              return { data: selected ? { id: review.id } : review, error: null };
            }
          };
          return builder;
        }
      };
    }
  };
  const document = {
    createElement(tag) { return new Element(tag); },
    querySelector(selector) { return elements.get(selector) || (elements.set(selector, new Element()), elements.get(selector)); }
  };
  const context = { document, window: { confirm: () => true }, URL, Intl, console };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'films.js'), 'utf8'), context);
  const films = context.window.HmtFilms;
  films.setContext(client, { id: userId });
  await films.loadReviews();
  await new Promise((resolve) => setImmediate(resolve));
  return { films, elements, reviews, inserts, updates, deletes, tmdbQueries, rpcCalls };
}

const sample = (overrides = {}) => ({
  id: 'one', author_id: 'user-1', reviewer_name: 'me@example.com', movie_title: 'Dune: Part Two', release_year: 2024,
  genre: 'Science fiction', director: 'Denis Villeneuve', runtime_minutes: 166, content_rating: 'PG-13', user_rating: 9,
  tomatometer: 92, popcornmeter: 95, rt_url: 'https://www.rottentomatoes.com/m/dune_part_two', review: 'Storslagen film.', created_at: '2026-01-02T00:00:00Z', ...overrides
});

test('recensionen visar omslag, TMDb-genre och personligt betyg utan RT-fält', async () => {
  const { elements } = await setup({ initial: [sample({ tmdb_movie_id: 123, poster_path: '/example-poster.jpg', poster_fetched_at: new Date().toISOString() })] });
  const card = elements.get('#film-list').children[0];
  assert.match(card.textContent, /Dune: Part Two/);
  assert.match(card.textContent, /Science fiction/);
  assert.match(card.textContent, /9\/10/);
  assert.doesNotMatch(card.textContent, /2024|Denis Villeneuve|166 min|PG-13/);
  assert.doesNotMatch(card.textContent, /Tomatometer|Popcornmeter|Rotten Tomatoes/);
  assert.equal(find(card, (el) => el.tagName === 'IMG').src, 'https://image.tmdb.org/t/p/w342/example-poster.jpg');
});

  test('TMDb-omslag äldre än sex månader döljs och referensen rensas', async () => {
    const staleDate = new Date(Date.now() - 181 * 24 * 60 * 60 * 1000).toISOString();
    const oldPoster = sample({ tmdb_movie_id: 123, poster_path: '/old-poster.jpg', poster_fetched_at: staleDate });
    const { elements, reviews, rpcCalls } = await setup({ initial: [oldPoster] });
    const card = elements.get('#film-list').children[0];
    assert.equal(find(card, (el) => el.className === 'film-card-poster'), undefined);
    assert.equal(reviews[0].tmdb_movie_id, null);
    assert.equal(reviews[0].poster_path, null);
    assert.equal(reviews[0].poster_fetched_at, null);
    assert.ok(rpcCalls.includes('clear_expired_tmdb_posters'));
  });

test('sökning och genre- och betygsfilter fungerar', async () => {
  const other = sample({ id: 'two', movie_title: 'Arrival', release_year: 2016, genre: 'Drama', content_rating: 'PG-13', user_rating: 8, director: 'Denis Villeneuve' });
  const { elements } = await setup({ initial: [sample(), other] });
  const list = elements.get('#film-list');
  elements.get('#film-search').value = 'arrival';
  await elements.get('#film-search').fire('input');
  assert.equal(list.children.length, 1);
  assert.match(list.textContent, /Arrival/);
  elements.get('#film-search').value = '';
  elements.get('#film-filter-genre').value = 'Science fiction';
  elements.get('#film-filter-score').value = '9';
  await elements.get('#film-filter-score').fire('change');
  assert.equal(list.children.length, 1);
  assert.match(list.textContent, /Dune: Part Two/);
});

test('TMDb fyller filmuppgifterna och användaren fyller bara betyg och recension', async () => {
  const { elements, inserts, reviews } = await setup();
  await elements.get('#film-add').fire('click');
  elements.get('#tmdb-search').value = 'The Example Film';
  await elements.get('#tmdb-search-button').fire('click');
  await elements.get('#tmdb-results').children[0].fire('click');
  elements.get('#film-user-score').value = '8';
  elements.get('#film-review').value = 'Smart och känslosam.';
  await elements.get('#film-form').fire('submit');
  assert.equal(inserts[0].movie_title, 'The Example Film');
  assert.equal(inserts[0].genre, 'Science fiction');
  assert.equal(inserts[0].user_rating, 8);
  assert.equal(inserts[0].poster_path, '/example-poster.jpg');
  assert.equal(Object.hasOwn(inserts[0], 'tomatometer'), false);
  assert.equal(Object.hasOwn(inserts[0], 'popcornmeter'), false);
  assert.equal(Object.hasOwn(inserts[0], 'rt_url'), false);
  assert.equal(reviews.length, 1);
  assert.match(elements.get('#film-list').textContent, /Smart och känslosam/);
});

test('TMDb-sökning väljer poster och sparar dess referens med recensionen', async () => {
  const { elements, inserts, reviews, tmdbQueries } = await setup();
  await elements.get('#film-add').fire('click');
  elements.get('#tmdb-search').value = 'The Example Film';
  await elements.get('#tmdb-search-button').fire('click');
  assert.equal(tmdbQueries[0].name, 'tmdb-movie-search');
  assert.equal(tmdbQueries[0].body.query, 'The Example Film');
  const result = elements.get('#tmdb-results').children[0];
  assert.ok(find(result, (el) => el.tagName === 'IMG'));
  await result.fire('click');
  assert.equal(elements.get('#film-title').value, 'The Example Film');
  assert.equal(elements.get('#tmdb-selected').hidden, false);
  assert.equal(elements.get('#tmdb-selected-poster').src, 'https://image.tmdb.org/t/p/w342/example-poster.jpg');
  elements.get('#film-user-score').value = '8';
  elements.get('#film-review').value = 'Bra film.';
  await elements.get('#film-form').fire('submit');
  assert.equal(inserts[0].tmdb_movie_id, 123);
  assert.equal(inserts[0].poster_path, '/example-poster.jpg');
  assert.equal(Object.hasOwn(inserts[0], 'poster_fetched_at'), false);
  assert.ok(reviews[0].poster_fetched_at);
});

test('välja en annan film rensar tidigare titel och affisch', async () => {
  const { elements, inserts } = await setup();
  await elements.get('#film-add').fire('click');
  elements.get('#tmdb-search').value = 'The Example Film';
  await elements.get('#tmdb-search-button').fire('click');
  await elements.get('#tmdb-results').children[0].fire('click');
  await elements.get('#tmdb-clear').fire('click');
  assert.equal(elements.get('#tmdb-selected').hidden, true);
  assert.equal(elements.get('#film-title').value, '');
  elements.get('#film-user-score').value = '8';
  elements.get('#film-review').value = 'Bra.';
  await elements.get('#film-form').fire('submit');
  assert.equal(inserts.length, 0);
  assert.match(elements.get('#film-form-error').textContent, /välj filmen från TMDb/);
});

test('TMDb-fel visas och ett nytt filminlägg kräver valt sökresultat', async () => {
  const { elements } = await setup({ tmdbError: { message: 'not configured' } });
  await elements.get('#film-add').fire('click');
  elements.get('#tmdb-search').value = 'Example';
  await elements.get('#tmdb-search-button').fire('click');
  assert.match(elements.get('#tmdb-search-message').textContent, /TMDb-sökningen är konfigurerad/);
  assert.equal(elements.get('#film-title').value, '');
  elements.get('#film-user-score').value = '7';
  elements.get('#film-review').value = 'Bra.';
  await elements.get('#film-form').fire('submit');
  assert.match(elements.get('#film-form-error').textContent, /välj filmen från TMDb/);
});

test('nya recensioner sparar bara TMDb-data och användarens betyg och recension', async () => {
  const { elements, inserts, reviews } = await setup();
  await elements.get('#film-add').fire('click');
  elements.get('#tmdb-search').value = 'The Example Film';
  await elements.get('#tmdb-search-button').fire('click');
  await elements.get('#tmdb-results').children[0].fire('click');
  elements.get('#film-user-score').value = '7';
  elements.get('#film-review').value = 'En kort recension.';
  await elements.get('#film-form').fire('submit');
  assert.equal(inserts.length, 1);
  for (const field of ['release_year', 'runtime_minutes', 'director', 'content_rating', 'tomatometer', 'popcornmeter', 'rt_url']) {
    assert.equal(Object.hasOwn(inserts[0], field), false);
    assert.equal(Object.hasOwn(reviews[0], field), false);
  }
  assert.equal(inserts[0].movie_title, 'The Example Film');
  assert.equal(inserts[0].genre, 'Science fiction');
  assert.match(elements.get('#film-list').textContent, /The Example Film/);
});

test('film måste väljas från TMDb innan recension kan sparas', async () => {
  const { elements, inserts } = await setup();
  await elements.get('#film-add').fire('click');
  elements.get('#film-user-score').value = '7';
  elements.get('#film-review').value = 'Bra.';
  await elements.get('#film-form').fire('submit');
  assert.equal(inserts.length, 0);
  assert.match(elements.get('#film-form-error').textContent, /välj filmen från TMDb/);
});

test('bara skaparen får redigera och ta bort sin recension', async () => {
  const own = sample({ tmdb_movie_id: 123, poster_path: '/dune-poster.jpg', poster_fetched_at: new Date().toISOString() });
  const other = sample({ id: 'other', author_id: 'another-user', reviewer_name: 'friend@example.com', movie_title: 'Arrival' });
  const { elements, updates, deletes, reviews } = await setup({ initial: [own, other] });
  const ownCard = elements.get('#film-list').children.find((card) => card.textContent.includes('Dune: Part Two'));
  const otherCard = elements.get('#film-list').children.find((card) => card.textContent.includes('Arrival'));
  assert.ok(find(ownCard, (el) => el.textContent === 'Redigera'));
  assert.equal(find(otherCard, (el) => el.textContent === 'Redigera'), undefined);
  await find(ownCard, (el) => el.textContent === 'Redigera').fire('click');
  elements.get('#film-user-score').value = '10';
  elements.get('#film-review').value = 'Ändrad recension.';
  await elements.get('#film-form').fire('submit');
  assert.equal(updates[0].movie_title, 'Dune: Part Two');
  assert.equal(updates[0].user_rating, 10);
  assert.equal(updates[0].review, 'Ändrad recension.');
  const updatedCard = elements.get('#film-list').children[0];
  await find(updatedCard, (el) => el.textContent === 'Redigera').fire('click');
  await elements.get('#film-delete').fire('click');
  assert.deepEqual(deletes, ['one']);
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].id, 'other');
});

test('tomt sökresultat och saknad tabell visas begripligt', async () => {
  const empty = await setup({ initial: [] });
  assert.match(empty.elements.get('#film-list').textContent, /Inga recensioner än/);
  const missing = await setup({ failLoad: true });
  assert.match(missing.elements.get('#films-error').textContent, /filmsidans SQL-fråga/);
});