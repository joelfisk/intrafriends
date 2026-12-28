(() => {
  const $ = (selector) => document.querySelector(selector);
  const list = $('#film-list');
  const search = $('#film-search');
  const genreFilter = $('#film-filter-genre');
  const scoreFilter = $('#film-filter-score');
  const sortSelect = $('#film-sort');
  const dialog = $('#film-dialog');
  const form = $('#film-form');
  const titleInput = $('#film-title');
  const genreDisplay = $('#film-genre-display');
  const genreValue = $('#film-genre-value');
  const tmdbSearchInput = $('#tmdb-search');
  const tmdbSearchButton = $('#tmdb-search-button');
  const tmdbResults = $('#tmdb-results');
  const tmdbSearchMessage = $('#tmdb-search-message');
  const tmdbSelected = $('#tmdb-selected');
  const tmdbSelectedPoster = $('#tmdb-selected-poster');
  const tmdbSelectedTitle = $('#tmdb-selected-title');
  const userScoreInput = $('#film-user-score');
  const reviewInput = $('#film-review');
  const saveButton = $('#film-save');
  const deleteButton = $('#film-delete');
  const dialogError = $('#film-form-error');

  let supabase;
  let currentUser;
  let reviews = [];
  let activeReview;
  let selectedTmdbMovieId = null;
  let selectedPosterPath = null;
  let selectedPosterFetchedAt = null;
  let selectedMovieTitle = null;
  let selectedGenre = null;
  let requestId = 0;
  function posterUrl(path, size = 'w500') {
    return typeof path === 'string' && /^\/[A-Za-z0-9._/-]{1,290}$/.test(path)
      ? `https://image.tmdb.org/t/p/${size}${path}`
      : null;
  }

  function posterIsCurrent(review) {
    const fetchedAt = Date.parse(review.poster_fetched_at || '');
    return Number.isFinite(fetchedAt) && Date.now() - fetchedAt < 179 * 24 * 60 * 60 * 1000;
  }

  async function clearExpiredPosterReferences(rows) {
    if (!rows.some((review) => review.tmdb_movie_id && !posterIsCurrent(review))) return;
    try {
      await supabase.rpc('clear_expired_tmdb_posters');
    } catch {
      // Stale posters are hidden in the UI even if the optional database cleanup is unavailable.
    }
  }

  let tmdbSearchId = 0;
  let saving = false;

  function showError(element, message) {
    element.textContent = message;
    element.hidden = !message;
  }

  function nullableText(value) {
    return value.trim() || null;
  }

  function optionalNumber(input) {
    return input.value === '' ? null : Number(input.value);
  }

  function yearOptions(select, values, placeholder) {
    const previous = select.value;
    select.replaceChildren();
    const all = document.createElement('option');
    all.value = '';
    all.textContent = placeholder;
    select.append(all);
    values.forEach((value) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      select.append(option);
    });
    if (values.includes(previous)) select.value = previous;
  }

  function refreshFilters() {
    const genres = [...new Set(reviews.map((review) => review.genre).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'sv'));
    yearOptions(genreFilter, genres, 'Alla genrer');
  }

  function matchesSearch(review, query) {
    if (!query) return true;
    return [review.movie_title, review.genre, review.review]
      .filter(Boolean).some((value) => value.toLocaleLowerCase('sv-SE').includes(query));
  }

  function filteredReviews() {
    const query = search.value.trim().toLocaleLowerCase('sv-SE');
    const selectedGenre = genreFilter.value;
    const minimumScore = Number(scoreFilter.value) || 0;
    const result = reviews.filter((review) =>
      matchesSearch(review, query)
      && (!selectedGenre || review.genre === selectedGenre)
      && (!minimumScore || review.user_rating >= minimumScore)
    );
    const sort = sortSelect.value;
    result.sort((a, b) => {
      if (sort === 'rating') return b.user_rating - a.user_rating || b.created_at.localeCompare(a.created_at);
      if (sort === 'title') return a.movie_title.localeCompare(b.movie_title, 'sv');
      return b.created_at.localeCompare(a.created_at);
    });
    return result;
  }

  function addMetadata(parent, label, value) {
    if (!value) return;
    const item = document.createElement('span');
    item.className = 'film-meta-item';
    const name = document.createElement('span');
    name.className = 'film-meta-label';
    name.textContent = `${label}: `;
    const content = document.createElement('span');
    content.textContent = value;
    item.append(name, content);
    parent.append(item);
  }

  function renderReview(review) {
    const card = document.createElement('article');
    card.className = 'film-card';
    const main = document.createElement('div');
    main.className = 'film-card-main';
    const poster = posterIsCurrent(review) ? posterUrl(review.poster_path, 'w342') : null;
    if (poster) {
      const image = document.createElement('img');
      image.className = 'film-card-poster';
      image.src = poster;
      image.alt = `Affisch för ${review.movie_title}`;
      image.loading = 'lazy';
      main.append(image);
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'film-card-poster-placeholder';
      placeholder.setAttribute('aria-label', 'Omslag saknas');
      placeholder.textContent = '▰';
      main.append(placeholder);
    }
    const content = document.createElement('div');
    content.className = 'film-card-content';
    const header = document.createElement('div');
    header.className = 'film-card-header';
    const heading = document.createElement('div');
    heading.className = 'film-card-title-wrap';
    const title = document.createElement('h3');
    title.textContent = review.movie_title;
    heading.append(title);
    const score = document.createElement('div');
    score.className = 'film-member-score';
    score.setAttribute('aria-label', `Vårt betyg: ${review.user_rating} av 10`);
    const scoreValue = document.createElement('strong');
    scoreValue.textContent = String(review.user_rating);
    const scoreMax = document.createElement('span');
    scoreMax.textContent = '/10';
    score.append(scoreValue, scoreMax);
    header.append(heading, score);
    content.append(header);

    const metadata = document.createElement('div');
    metadata.className = 'film-metadata';
    addMetadata(metadata, 'Genre', review.genre);
    if (metadata.children.length) content.append(metadata);

    const reviewText = document.createElement('p');
    reviewText.className = 'film-review-text';
    reviewText.textContent = review.review;
    content.append(reviewText);

    const footer = document.createElement('div');
    footer.className = 'film-card-footer';
    const author = document.createElement('span');
    author.textContent = `Recension av ${review.reviewer_name}`;
    footer.append(author);
    if (currentUser?.id === review.author_id) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'post-edit-button';
      edit.textContent = 'Redigera';
      edit.addEventListener('click', () => openEdit(review));
      footer.append(edit);
    }
    content.append(footer);
    window.HmtReactions?.mount(content, 'film_reactions', review.id);
    main.append(content);
    card.append(main);
    return card;
  }

  function render() {
    const filtered = filteredReviews();
    $('#film-count').textContent = `${filtered.length} ${filtered.length === 1 ? 'recension' : 'recensioner'}${filtered.length !== reviews.length ? ` av ${reviews.length}` : ''}`;
    list.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const title = document.createElement('strong');
      title.textContent = reviews.length ? 'Inga träffar' : 'Inga recensioner än';
      const description = document.createElement('p');
      description.textContent = reviews.length ? 'Prova att ändra sökningen eller filtren.' : 'Lägg till första filmen ni har sett.';
      empty.append(title, description);
      list.append(empty);
      return;
    }
    filtered.forEach((review) => list.append(renderReview(review)));
  }

  function openCreate() {
    resetTmdbSearch();
    activeReview = null;
    selectedTmdbMovieId = null;
    selectedPosterPath = null;
    selectedPosterFetchedAt = null;
    selectedMovieTitle = null;
    selectedGenre = null;
    titleInput.value = '';
    renderSelectedGenre();
    tmdbSearchInput.value = '';
    tmdbResults.replaceChildren();
    tmdbSelected.hidden = true;
    setTmdbSearchMessage('');
    userScoreInput.value = '';
    reviewInput.value = '';
    deleteButton.hidden = true;
    $('#film-dialog-title').textContent = 'Ny recension';
    saveButton.textContent = 'Spara recension';
    showError(dialogError, '');
    dialog.showModal();
    titleInput.focus();
  }

  function openEdit(review) {
    resetTmdbSearch();
    activeReview = review;
    const currentPoster = review.tmdb_movie_id && posterIsCurrent(review);
    selectedTmdbMovieId = currentPoster ? review.tmdb_movie_id : null;
    selectedPosterPath = currentPoster ? review.poster_path : null;
    selectedPosterFetchedAt = currentPoster ? review.poster_fetched_at : null;
    selectedMovieTitle = selectedTmdbMovieId ? review.movie_title : null;
    selectedGenre = review.genre || null;
    titleInput.value = review.movie_title;
    renderSelectedGenre();
    tmdbSearchInput.value = '';
    tmdbResults.replaceChildren();
    renderSelectedMovie();
    setTmdbSearchMessage(review.tmdb_movie_id && !currentPoster ? 'TMDb-omslaget har gått ut. Sök och välj filmen igen om du vill förnya det.' : '');
    userScoreInput.value = review.user_rating;
    reviewInput.value = review.review;
    deleteButton.hidden = false;
    $('#film-dialog-title').textContent = 'Redigera recension';
    saveButton.textContent = 'Spara ändringar';
    showError(dialogError, '');
    dialog.showModal();
    titleInput.focus();
  }

  function closeDialog() {
    resetTmdbSearch();
    if (dialog.open) dialog.close();
    activeReview = null;
  }

  function resetTmdbSearch() {
    tmdbSearchId++;
    tmdbSearchButton.disabled = false;
  }

  function valuesFromForm() {
    return {
      movie_title: titleInput.value.trim(),
      genre: selectedGenre,
      tmdb_movie_id: selectedTmdbMovieId,
      poster_path: selectedPosterPath,
      user_rating: Number(userScoreInput.value),
      review: reviewInput.value.trim()
    };
  }

  function renderSelectedGenre() {
    genreDisplay.hidden = !selectedGenre;
    genreValue.textContent = selectedGenre || '';
  }

  function setTmdbSearchMessage(message, isError = false) {
    tmdbSearchMessage.textContent = message;
    tmdbSearchMessage.hidden = !message;
    tmdbSearchMessage.classList.toggle('is-error', isError);
  }

  function renderSelectedMovie() {
    tmdbSelected.hidden = !selectedTmdbMovieId;
    tmdbSelectedTitle.textContent = selectedTmdbMovieId ? `Omslag från TMDb för ${selectedMovieTitle || titleInput.value}` : '';
    const imageUrl = posterIsCurrent({ poster_fetched_at: selectedPosterFetchedAt }) ? posterUrl(selectedPosterPath, 'w342') : null;
    tmdbSelectedPoster.hidden = !imageUrl;
    if (imageUrl) tmdbSelectedPoster.src = imageUrl;
    else tmdbSelectedPoster.removeAttribute('src');
    renderSelectedGenre();
  }

  function renderTmdbResults(results) {
    tmdbResults.replaceChildren();
    results.forEach((movie) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'tmdb-result';
      const imageUrl = posterUrl(movie.posterPath, 'w92');
      if (imageUrl) {
        const poster = document.createElement('img');
        poster.src = imageUrl;
        poster.alt = '';
        poster.loading = 'lazy';
        option.append(poster);
      } else {
        const placeholder = document.createElement('span');
        placeholder.className = 'tmdb-result-poster-placeholder';
        placeholder.textContent = '▰';
        option.append(placeholder);
      }
      const title = document.createElement('span');
      title.className = 'tmdb-result-title';
      title.textContent = movie.title;
      if (movie.originalTitle && movie.originalTitle !== movie.title) {
        const original = document.createElement('span');
        original.className = 'tmdb-result-original';
        original.textContent = movie.originalTitle;
        title.append(original);
      }
      option.append(title);
      option.addEventListener('click', () => {
        selectedTmdbMovieId = movie.id;
        selectedPosterPath = movie.posterPath;
        selectedPosterFetchedAt = new Date().toISOString();
        selectedMovieTitle = movie.title;
        selectedGenre = Array.isArray(movie.genres) && movie.genres.length ? movie.genres.join(', ') : null;
        titleInput.value = movie.title;
        tmdbResults.replaceChildren();
        renderSelectedMovie();
        setTmdbSearchMessage(movie.posterPath ? 'Omslag valt från TMDb.' : 'Filmen hittades, men TMDb har inget omslag för den.');
      });
      tmdbResults.append(option);
    });
  }

  async function searchTmdb() {
    const searchId = ++tmdbSearchId;
    const query = tmdbSearchInput.value.trim();
    tmdbResults.replaceChildren();
    if (query.length < 2) return setTmdbSearchMessage('Skriv minst två tecken för att söka.');
    if (!supabase || !currentUser) return setTmdbSearchMessage('Logga in igen för att söka.', true);
    tmdbSearchButton.disabled = true;
    setTmdbSearchMessage('Söker på TMDb ...');
    try {
      const { data, error } = await supabase.functions.invoke('tmdb-movie-search', { body: { query } });
      if (searchId !== tmdbSearchId) return;
      if (error || !Array.isArray(data?.results)) throw error || new Error('Invalid TMDb response');
      if (!data.results.length) return setTmdbSearchMessage('Hittade inga filmer. Prova originaltiteln eller en annan stavning.');
      renderTmdbResults(data.results);
      setTmdbSearchMessage(`${data.results.length} filmer hittade. Välj rätt titel för att lägga till omslaget.`);
    } catch {
      setTmdbSearchMessage('Filmaffischer kunde inte hämtas. Kontrollera att TMDb-sökningen är konfigurerad i Supabase.', true);
    } finally {
      if (searchId === tmdbSearchId) tmdbSearchButton.disabled = false;
    }
  }

  function validate(values) {
    if (!values.tmdb_movie_id) return 'Sök och välj filmen från TMDb först.';
    if (!values.movie_title) return 'Sök och välj filmen från TMDb först.';
    if (!Number.isInteger(values.user_rating) || values.user_rating < 1 || values.user_rating > 10) return 'Vårt betyg ska vara ett heltal mellan 1 och 10.';
    if (!values.review) return 'Skriv en recension.';
    if (Array.from(values.review).length > 5000) return 'Recensionen får vara högst 5 000 tecken.';
    return '';
  }

  async function saveReview(event) {
    event.preventDefault();
    showError(dialogError, '');
    if (!currentUser) return showError(dialogError, 'Logga in igen för att spara recensionen.');
    const values = valuesFromForm();
    const validationError = validate(values);
    if (validationError) return showError(dialogError, validationError);
    saving = true;
    saveButton.disabled = true;
    try {
      let result;
      if (activeReview) {
        result = await supabase.from('film_reviews').update(values).eq('id', activeReview.id).eq('author_id', currentUser.id).select('id').maybeSingle();
      } else {
        result = await supabase.from('film_reviews').insert(values).select('id').maybeSingle();
      }
      if (result.error || !result.data) throw result.error || new Error('Recensionen kunde inte sparas.');
      closeDialog();
      await loadReviews();
    } catch {
      showError(dialogError, 'Recensionen kunde inte sparas. Kontrollera att databasen är uppdaterad och försök igen.');
    } finally {
      saving = false;
      saveButton.disabled = false;
    }
  }

  async function deleteReview() {
    if (!activeReview || activeReview.author_id !== currentUser?.id) return;
    if (!window.confirm(`Ta bort recensionen av ${activeReview.movie_title}?`)) return;
    deleteButton.disabled = true;
    try {
      const { data, error } = await supabase.from('film_reviews').delete().eq('id', activeReview.id).eq('author_id', currentUser.id).select('id').maybeSingle();
      if (error || !data) throw error || new Error('Recensionen kunde inte tas bort.');
      closeDialog();
      await loadReviews();
    } catch {
      showError(dialogError, 'Recensionen kunde inte tas bort. Kontrollera anslutningen och försök igen.');
    } finally {
      deleteButton.disabled = false;
    }
  }

  async function loadReviews() {
    if (!supabase || !currentUser) return;
    const request = ++requestId;
    showError($('#films-error'), '');
    list.setAttribute('aria-busy', 'true');
    list.textContent = 'Hämtar recensioner ...';
    try {
      const { data, error } = await supabase.from('film_reviews').select('id, author_id, reviewer_name, movie_title, tmdb_movie_id, poster_path, poster_fetched_at, genre, user_rating, review, created_at').order('created_at', { ascending: false }).limit(500);
      if (error) throw error;
      if (request !== requestId || !currentUser) return;
      reviews = data || [];
      await clearExpiredPosterReferences(reviews);
      if (request !== requestId || !currentUser) return;
      refreshFilters();
      render();
    } catch (error) {
      if (request !== requestId || !currentUser) return;
      reviews = [];
      list.replaceChildren();
      const missingTable = ['42P01', 'PGRST205'].includes(error?.code);
      showError($('#films-error'), missingTable ? 'Filmtabellen saknas. Kör filmsidans SQL-fråga i README.' : 'Filmerna kunde inte laddas. Kontrollera anslutningen och försök igen.');
      $('#film-count').textContent = '';
    } finally {
      if (request === requestId) list.removeAttribute('aria-busy');
    }
  }

  $('#film-add').addEventListener('click', openCreate);
  tmdbSearchButton.addEventListener('click', searchTmdb);
  tmdbSearchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); searchTmdb(); }
  });
  titleInput.addEventListener('input', () => {
    if (selectedTmdbMovieId && titleInput.value !== selectedMovieTitle) {
      selectedTmdbMovieId = null;
      selectedPosterPath = null;
      selectedPosterFetchedAt = null;
      selectedMovieTitle = null;
      selectedGenre = null;
      renderSelectedMovie();
      setTmdbSearchMessage('Sök och välj filmen från TMDb igen.');
    }
  });
  $('#tmdb-clear').addEventListener('click', () => {
    selectedTmdbMovieId = null;
    selectedPosterPath = null;
    selectedPosterFetchedAt = null;
    selectedMovieTitle = null;
    selectedGenre = null;
    titleInput.value = '';
    renderSelectedMovie();
    setTmdbSearchMessage('Välj en film från sökresultaten innan du sparar recensionen.');
  });
  $('#film-close').addEventListener('click', closeDialog);
  $('#film-cancel').addEventListener('click', closeDialog);
  $('#film-delete').addEventListener('click', deleteReview);
  form.addEventListener('submit', saveReview);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(); });
  dialog.addEventListener('close', resetTmdbSearch);
  [search, genreFilter, scoreFilter, sortSelect].forEach((input) => {
    input.addEventListener(input === search ? 'input' : 'change', render);
  });

  window.HmtFilms = {
    setContext(client, user) {
      requestId++;
      supabase = client;
      currentUser = user;
      if (!user) {
        reviews = [];
        list.replaceChildren();
        $('#film-count').textContent = '';
        showError($('#films-error'), '');
      }
    },
    loadReviews,
    render
  };
})();