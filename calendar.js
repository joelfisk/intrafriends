(() => {
  const $ = (selector) => document.querySelector(selector);
  const grid = $('#calendar-grid');
  const monthHeading = $('#calendar-month');
  const agendaHeading = $('#calendar-agenda-heading');
  const agendaList = $('#calendar-agenda-list');
  const dialog = $('#event-dialog');
  const form = $('#event-form');
  const createInvites = $('#event-create-invites');
  const detailsView = $('#event-details-view');
  const titleInput = $('#event-title');
  const dateInput = $('#event-date');
  const timeInput = $('#event-time');
  const detailsInput = $('#event-details');
  const saveButton = $('#event-save');
  const cancelButton = $('#event-cancel');
  const editButton = $('#event-edit');
  const deleteButton = $('#event-delete');
  const errorMessage = $('#event-error');
  const rsvpWrap = $('#event-rsvp');
  const changeResponse = $('#event-change-response');
  const inviteWrap = $('#event-invite-wrap');
  const inviteForm = $('#event-invite-form');
  const inviteEmail = $('#event-invite-email');
  const inviteMessage = $('#event-invite-message');
  const attendees = $('#event-attendees');

  let supabase;
  let currentUser;
  let month = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let selectedDate = toDateKey(new Date());
  let events = [];
  let activeEvent;
  let showDiscussion;
  let mode = 'create';
  let loadRequest = 0;
  let participationRequest = 0;
  let upcomingRequest = 0;
  const banners = document.querySelectorAll('.upcoming-event');

  const sync = $('#calendar-sync');
  const syncUrl = $('#sync-url');
  const syncApple = $('#sync-apple');
  const syncCreate = $('#sync-create');
  const syncMessage = $('#sync-message');
  let syncRequest = 0;

  function resetSync() {
    syncRequest++;
    syncUrl.value = '';
    syncUrl.hidden = true;
    syncApple.removeAttribute('href');
    syncCreate.hidden = true;
    $('#sync-options').hidden = true;
    syncMessage.hidden = true;
  }

  function syncStatus(message) {
    syncMessage.textContent = message;
    syncMessage.hidden = !message;
  }

  async function manageSync(operation) {
    resetSync();
    if (!currentUser || !sync.open) return;
    const request = syncRequest;
    syncStatus('Hämtar inställningar…');
    try {
      const { data: token, error } = await supabase.rpc('hmt_calendar_link', { operation });
      if (request !== syncRequest) return;
      if (error) throw error;
      if (token) {
        const base = window.APP_CONFIG.supabaseUrl.replace(/\/$/, '');
        syncUrl.value = base + '/functions/v1/calendar-feed/' + token + '.ics';
        syncApple.href = syncUrl.value.replace(/^https:/, 'webcal:');
        $('#sync-options').hidden = false;
      } else {
        syncCreate.hidden = false;
      }
      syncStatus(operation === 'revoke' ? 'Länken är avstängd. Ta bort prenumerationen i din kalenderapp för att rensa tidigare hämtade händelser.' : '');
    } catch (error) {
      if (request === syncRequest) syncStatus(error?.code === 'PGRST202'
        ? 'Kalendersynk är inte aktiverad i Supabase ännu.'
        : 'Kunde inte hämta inställningarna. Stäng och öppna panelen för att försöka igen.');
    }
  }

  sync.addEventListener('toggle', () => manageSync('read'));
  syncCreate.addEventListener('click', () => manageSync('create'));
  $('#sync-revoke').addEventListener('click', () => {
    if (window.confirm('Sluta uppdatera alla kalenderappar som använder den här länken?')) return manageSync('revoke');
  });
  $('#sync-copy').addEventListener('click', async () => {
    const request = syncRequest;
    try {
      await navigator.clipboard.writeText(syncUrl.value);
      if (request === syncRequest) syncStatus('Länken är kopierad.');
    } catch {
      if (request !== syncRequest) return;
      syncUrl.hidden = false;
      syncUrl.select();
      syncStatus('Kopiera den markerade länken.');
    }
  });

  function toDateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function makeDate(year, monthIndex, day) {
    return new Date(year, monthIndex, day, 12);
  }

  function localDate(key) {
    const [year, monthIndex, day] = key.split('-').map(Number);
    return makeDate(year, monthIndex - 1, day);
  }

  function fullDate(key) {
    return new Intl.DateTimeFormat('sv-SE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(localDate(key));
  }

  function setError(message) {
    errorMessage.textContent = message;
    errorMessage.hidden = !message;
  }

  function announceError(message) {
    const element = $('#calendar-error');
    element.textContent = message;
    element.hidden = !message;
  }

  function sortedEvents(list) {
    return [...list].sort((a, b) => (a.event_time || '99:99').localeCompare(b.event_time || '99:99') || a.title.localeCompare(b.title, 'sv'));
  }

  function eventsFor(key) {
    return sortedEvents(events.filter((event) => event.event_date === key));
  }

  function renderMonth() {
    monthHeading.textContent = new Intl.DateTimeFormat('sv-SE', { month: 'long', year: 'numeric' }).format(month);
    grid.replaceChildren();
    const offset = (month.getDay() + 6) % 7;
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    for (let index = 0; index < offset; index++) {
      const empty = document.createElement('div');
      empty.className = 'calendar-day is-empty';
      empty.setAttribute('aria-hidden', 'true');
      grid.append(empty);
    }
    for (let day = 1; day <= days; day++) {
      const key = toDateKey(makeDate(month.getFullYear(), month.getMonth(), day));
      const cell = document.createElement('div');
      cell.className = 'calendar-day';
      if (key === toDateKey(new Date())) cell.classList.add('is-today');
      if (key === selectedDate) cell.classList.add('is-selected');
      const select = document.createElement('button');
      select.type = 'button';
      select.className = 'calendar-day-number';
      select.textContent = String(day);
      select.setAttribute('aria-label', fullDate(key));
      select.setAttribute('aria-pressed', String(key === selectedDate));
      select.addEventListener('click', () => selectDay(key));
      cell.append(select);
      const dailyEvents = eventsFor(key);
      for (const event of dailyEvents.slice(0, 3)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'calendar-event-chip';
        chip.textContent = `${event.event_time ? `${event.event_time.slice(0, 5)} ` : ''}${event.title}`;
        chip.title = `${event.event_time ? `${event.event_time.slice(0, 5)} · ` : ''}${event.title}`;
        chip.addEventListener('click', () => openEvent(event));
        cell.append(chip);
      }
      if (dailyEvents.length > 3) {
        const more = document.createElement('span');
        more.className = 'calendar-more';
        more.textContent = `+${dailyEvents.length - 3} till`;
        cell.append(more);
      }
      grid.append(cell);
    }
    renderAgenda();
  }

  function renderAgenda() {
    agendaHeading.textContent = fullDate(selectedDate);
    agendaList.replaceChildren();
    const dailyEvents = eventsFor(selectedDate);
    if (!dailyEvents.length) {
      const empty = document.createElement('p');
      empty.className = 'calendar-agenda-empty';
      empty.textContent = 'Inga händelser den här dagen.';
      agendaList.append(empty);
      return;
    }
    for (const event of dailyEvents) {
      const item = document.createElement('article');
      item.className = 'agenda-event';
      const time = document.createElement('span');
      time.className = 'agenda-event-time';
      time.textContent = event.event_time ? event.event_time.slice(0, 5) : 'Hela dagen';
      const summary = document.createElement('button');
      summary.type = 'button';
      summary.className = 'agenda-event-summary';
      const title = document.createElement('strong');
      title.textContent = event.title;
      const author = document.createElement('span');
      author.textContent = `Skapad av ${event.creator_name}`;
      summary.append(title, author);
      summary.addEventListener('click', () => openEvent(event));
      item.append(time, summary);
      agendaList.append(item);
    }
  }

  function selectDay(key) {
    selectedDate = key;
    renderMonth();
  }

  function setReadOnly(readOnly) {
    [titleInput, dateInput, timeInput, detailsInput].forEach((input) => { input.disabled = readOnly; });
    form.hidden = readOnly;
    $('#event-create-invite-wrap').hidden = mode !== 'create';
    createInvites.disabled = mode !== 'create';
    createInvites.value = '';
    detailsView.hidden = !readOnly;
    editButton.hidden = !readOnly || activeEvent?.created_by !== currentUser?.id;
    deleteButton.hidden = !readOnly || activeEvent?.created_by !== currentUser?.id;
    saveButton.hidden = readOnly;
    cancelButton.textContent = readOnly ? 'Stäng' : 'Avbryt';
  }

  function fillEvent(event) {
    titleInput.value = event.title || '';
    dateInput.value = event.event_date || selectedDate;
    timeInput.value = event.event_time ? event.event_time.slice(0, 5) : '';
    detailsInput.value = event.details || '';
  }

  function showDialog() {
    setError('');
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function openCreate(date = selectedDate) {
    if (!currentUser) return;
    activeEvent = null;
    mode = 'create';
    $('#event-dialog-title').textContent = 'Ny händelse';
    fillEvent({ event_date: date });
    setReadOnly(false);
    showDialog();
    titleInput.focus();
  }

  function openEvent(event) {
    selectedDate = event.event_date;
    renderMonth();
    activeEvent = event;
    mode = 'view';
    $('#event-dialog-title').textContent = event.title;
    fillEvent(event);
    $('#event-detail-date').textContent = `${fullDate(event.event_date)}${event.event_time ? ` · ${event.event_time.slice(0, 5)}` : ' · Hela dagen'}`;
    $('#event-detail-description').textContent = event.details || 'Ingen mer information.';
    $('#event-detail-author').textContent = `Skapad av ${event.creator_name}`;
    setReadOnly(true);
    inviteEmail.value = '';
    inviteWrap.hidden = event.created_by !== currentUser?.id;
    if (inviteMessage) { inviteMessage.hidden = true; inviteMessage.textContent = ''; }
    setRsvpSelection('');
    attendees.textContent = 'Hämtar svar…';
    loadEventParticipation(event);
    showDiscussion?.(event, $('#event-discussion'));
    showDialog();
  }

  function closeDialog() {
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
    activeEvent = null;
  }

  function collapseResponse(accepted) {
    changeResponse.hidden = !accepted;
    $('#event-rsvp-heading').hidden = accepted;
    rsvpWrap.hidden = accepted;
  }

  changeResponse.addEventListener('click', () => {
    collapseResponse(false);
    rsvpWrap.querySelector('[aria-pressed="true"]')?.focus();
  });

  function setRsvpSelection(response) {
    collapseResponse(response === 'yes');
    if (!rsvpWrap || typeof rsvpWrap.querySelectorAll !== 'function') return;
    rsvpWrap?.querySelectorAll('[data-rsvp]').forEach((button) => {
      button.classList.toggle('is-selected', button.dataset.rsvp === response);
      button.setAttribute('aria-pressed', button.dataset.rsvp === response ? 'true' : 'false');
    });
  }

  function renderAttendees(rsvps, invitations) {
    if (!attendees) return;
    attendees.replaceChildren();
    const accepted = rsvps.filter((item) => item.response === 'yes');
    const maybe = rsvps.filter((item) => item.response === 'maybe');
    const declined = rsvps.filter((item) => item.response === 'no');
    const pending = invitations.filter((invite) => invite.status === 'pending' &&
      !rsvps.some((reply) => reply.user_id === invite.invitee_id || reply.user_name.toLowerCase() === invite.invitee_email));
    if (!accepted.length && !maybe.length && !declined.length && !pending.length) {
      attendees.textContent = 'Ingen har svarat ännu.';
      return;
    }
    const title = document.createElement('strong');
    title.textContent = 'Svar och inbjudningar';
    const list = document.createElement('div');
    list.className = 'event-attendee-list';
    const labels = { yes: 'Ja', maybe: 'Kanske', no: 'Nej' };
    accepted.concat(maybe, declined).forEach((item) => {
      const row = document.createElement('div');
      row.className = 'event-attendee';
      const name = document.createElement('span');
      name.textContent = item.user_name;
      const answer = document.createElement('span');
      answer.textContent = labels[item.response];
      row.append(name, answer);
      list.append(row);
    });
    pending.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'event-attendee';
      const name = document.createElement('span');
      name.textContent = item.invitee_email;
      const answer = document.createElement('span');
      answer.textContent = item.invitee_id ? 'Inbjuden' : 'Konto saknas';
      row.append(name, answer);
      list.append(row);
    });
    attendees.append(title, list);
  }

  async function loadEventParticipation(event) {
    if (!supabase || !currentUser || activeEvent !== event) return;
    const request = ++participationRequest;
    try {
      const [rsvpResult, invitationResult] = await Promise.all([
        supabase.from('calendar_rsvps').select('event_id, user_id, user_name, response').eq('event_id', event.id),
        supabase.from('calendar_invitations').select('event_id, invitee_id, invitee_email, status').eq('event_id', event.id)
      ]);
      if (request !== participationRequest || event !== activeEvent) return;
      if (rsvpResult.error) throw rsvpResult.error;
      const rsvps = rsvpResult.data || [];
      const own = rsvps.find((item) => item.user_id === currentUser.id);
      setRsvpSelection(own?.response || '');
      renderAttendees(rsvps, invitationResult.error ? [] : (invitationResult.data || []));
      if (invitationResult.error && !inviteWrap.hidden) setError('Inbjudningarna kunde inte hämtas.');
    } catch {
      if (request === participationRequest && event === activeEvent) attendees.textContent = 'Svaren kunde inte hämtas. Försök igen.';
    }
  }

  async function saveRsvp(response) {
    const event = activeEvent;
    if (!currentUser || !event || mode !== 'view') return;
    const user = currentUser;
    setError('');
    rsvpWrap.querySelectorAll('[data-rsvp]').forEach((button) => { button.disabled = true; });
    try {
      const values = { event_id: event.id, user_id: user.id, user_name: user.email || 'Okänd', response, updated_at: new Date().toISOString() };
      const { error } = await supabase.from('calendar_rsvps').upsert(values, { onConflict: 'event_id,user_id' });
      if (error) throw error;
      loadUpcoming();
      if (event !== activeEvent) return;
      setRsvpSelection(response);
      const status = { yes: 'accepted', no: 'declined', maybe: 'maybe' }[response];
      const result = await supabase.from('calendar_invitations').update({ status }).eq('event_id', event.id).eq('invitee_email', user.email.toLowerCase());
      if (result.error && event === activeEvent) setError('Svaret sparades men inbjudan kunde inte uppdateras.');
      await loadEventParticipation(event);
    } catch {
      if (event === activeEvent) setError('Svaret kunde inte sparas. Försök igen.');
    } finally {
      rsvpWrap.querySelectorAll('[data-rsvp]').forEach((button) => { button.disabled = false; });
    }
  }

  async function sendInvites(eventId, addresses) {
    const emails = [...new Set(addresses.toLowerCase().split(',').map((email) => email.trim()).filter(Boolean))];
    const rows = emails.map((invitee_email) => ({ event_id: eventId, invitee_email }));
    const { error, data } = await supabase.from('calendar_invitations').insert(rows).select('invitee_email, invitee_id');
    if (error) throw error;
    return data.filter((row) => !row.invitee_id).map((row) => row.invitee_email);
  }

  async function inviteMember(submit) {
    submit.preventDefault();
    const event = activeEvent;
    if (!currentUser || !event || event.created_by !== currentUser.id || mode !== 'view') return;
    const button = inviteForm.querySelector('button');
    button.disabled = true;
    inviteMessage.hidden = false;
    inviteMessage.textContent = 'Skickar inbjudan…';
    try {
      const missing = await sendInvites(event.id, inviteEmail.value);
      if (event !== activeEvent) return;
      inviteEmail.value = '';
      inviteMessage.textContent = missing.length ? 'Inget konto hittades. Ingen notis skickades till ' + missing.join(', ') : 'Inbjudan skickad.';
      await loadEventParticipation(event);
    } catch (error) {
      if (event === activeEvent) inviteMessage.textContent = error.code === '23505'
        ? 'Minst en adress är redan inbjuden. Ange bara nya adresser.'
        : 'Inbjudan kunde inte skickas. Försök igen.';
    } finally {
      button.disabled = false;
    }
  }

  function renderUpcoming(event, accepted = false) {
    for (const banner of banners) {
      banner.classList.toggle('is-accepted', accepted);
      banner.hidden = !event;
      banner.replaceChildren();
      if (!event) {
        delete banner.dataset.eventId;
        continue;
      }
      banner.dataset.eventId = event.id;
      const date = localDate(event.event_date);
      const badge = document.createElement('span');
      badge.className = 'upcoming-date';
      badge.setAttribute('aria-hidden', 'true');
      const monthLabel = document.createElement('span');
      monthLabel.textContent = date.toLocaleDateString('sv-SE', { month: 'short' }).replace('.', '');
      const day = document.createElement('strong');
      day.textContent = date.getDate();
      badge.append(monthLabel, day);

      const info = document.createElement('span');
      info.className = 'upcoming-info';
      const label = document.createElement('small');
      label.textContent = accepted ? '✓ Du kommer' : 'Nästa händelse';
      const title = document.createElement('strong');
      title.textContent = event.title;
      const when = document.createElement('span');
      when.textContent = fullDate(event.event_date) + (event.event_time ? ' · ' + event.event_time.slice(0, 5) : ' · Hela dagen');
      info.append(label, title, when);
      const action = document.createElement('span');
      action.className = 'upcoming-action';
      action.textContent = accepted ? 'Visa' : 'Visa och svara';
      banner.append(badge, info, action);
    }
  }

  async function loadUpcoming() {
    if (!currentUser || !supabase) return;
    const request = ++upcomingRequest;
    const now = new Date();
    const today = toDateKey(now);
    const time = [now.getHours(), now.getMinutes()].map((value) => String(value).padStart(2, '0')).join(':');
    try {
      const { data, error } = await supabase.from('calendar_events')
        .select('id, title, event_date, event_time')
        .gte('event_date', today)
        .or(`event_date.gt.${today},event_time.is.null,event_time.gte.${time}`)
        .order('event_date').order('event_time', { nullsFirst: false }).order('title').order('id')
        .limit(1).maybeSingle();
      if (request !== upcomingRequest) return;
      if (error || !data) return renderUpcoming(null);
      const { data: reply } = await supabase.from('calendar_rsvps').select('response')
        .eq('event_id', data.id).eq('user_id', currentUser.id).maybeSingle();
      if (request === upcomingRequest) renderUpcoming(data, reply?.response === 'yes');
    } catch {
      if (request === upcomingRequest) renderUpcoming(null);
    }
  }

  async function openById(id) {
    const user = currentUser;
    const { data, error } = await supabase.from('calendar_events').select('event_date').eq('id', id).maybeSingle();
    if (!user || currentUser !== user || dialog.open) return;
    if (error || !data) return announceError('Händelsen kunde inte öppnas.');
    month = localDate(data.event_date);
    month.setDate(1);
    selectedDate = data.event_date;
    await loadMonth();
    if (currentUser !== user || dialog.open || selectedDate !== data.event_date) return;
    const event = events.find((item) => item.id === id);
    if (event) openEvent(event);
    else announceError('Händelsen kunde inte öppnas.');
  }

  async function loadMonth() {
    if (!supabase || !currentUser) return;
    const request = ++loadRequest;
    announceError('');
    grid.setAttribute('aria-busy', 'true');
    const start = toDateKey(month);
    const end = toDateKey(makeDate(month.getFullYear(), month.getMonth() + 1, 1));
    try {
      const { data, error } = await supabase.from('calendar_events').select('id, created_by, creator_name, title, event_date, event_time, details, created_at').gte('event_date', start).lt('event_date', end);
      if (error) throw error;
      if (request !== loadRequest || !currentUser) return;
      events = data || [];
      renderMonth();
    } catch (error) {
      if (request !== loadRequest || !currentUser) return;
      announceError(['42P01', 'PGRST205'].includes(error?.code) ? 'Kalendertabellen saknas. Kör kalenderns SQL-fråga i README.' : 'Kalendern kunde inte laddas. Kontrollera anslutningen och försök igen.');
      events = [];
      renderMonth();
    } finally {
      if (request === loadRequest) grid.removeAttribute('aria-busy');
    }
  }

  async function saveEvent(event) {
    event.preventDefault();
    setError('');
    if (!currentUser) return setError('Logga in igen för att spara en händelse.');
    const title = titleInput.value.trim();
    const eventDate = dateInput.value;
    const time = timeInput.value || null;
    const details = detailsInput.value.trim();
    if (!title) return setError('Skriv en rubrik för händelsen.');
    if (!eventDate) return setError('Välj ett datum.');
    if (Array.from(title).length > 120 || Array.from(details).length > 1000) return setError('Rubriken får vara högst 120 tecken och informationen 1 000 tecken.');
    const addresses = mode === 'create' ? createInvites.value.trim() : '';
    saveButton.disabled = true;
    try {
      const values = { title, event_date: eventDate, event_time: time, details };
      let result;
      if (mode === 'edit' && activeEvent) {
        result = await supabase.from('calendar_events').update(values).eq('id', activeEvent.id).eq('created_by', currentUser.id).select('id').maybeSingle();
      } else {
        result = await supabase.from('calendar_events').insert(values).select('id').maybeSingle();
      }
      if (result.error || !result.data) throw result.error || new Error('Händelsen kunde inte sparas.');
      loadUpcoming();
      selectedDate = eventDate;
      month = makeDate(Number(eventDate.slice(0, 4)), Number(eventDate.slice(5, 7)) - 1, 1);
      let warning = '';
      let retry = false;
      if (addresses) {
        try {
          const missing = await sendInvites(result.data.id, addresses);
          if (missing.length) warning = 'Inget konto hittades. Ingen notis skickades till ' + missing.join(', ');
        } catch {
          retry = true;
          warning = 'Händelsen sparades. Försök bjuda in medlemmarna igen.';
        }
      }
      if (warning) {
        openEvent({ ...values, id: result.data.id, created_by: currentUser.id, creator_name: currentUser.email });
        inviteMessage.hidden = false;
        inviteMessage.textContent = warning;
        if (retry) inviteEmail.value = addresses;
      } else {
        closeDialog();
      }
      await loadMonth();
    } catch {
      setError('Händelsen kunde inte sparas. Kontrollera att databasen är uppdaterad och försök igen.');
    } finally {
      saveButton.disabled = false;
    }
  }

  async function deleteEvent() {
    if (!activeEvent || activeEvent.created_by !== currentUser?.id) return;
    if (!window.confirm('Ta bort händelsen? Det går inte att ångra.')) return;
    deleteButton.disabled = true;
    setError('');
    try {
      const { data, error } = await supabase.from('calendar_events').delete().eq('id', activeEvent.id).eq('created_by', currentUser.id).select('id').maybeSingle();
      if (error || !data) throw error || new Error('Händelsen kunde inte tas bort.');
      closeDialog();
      loadUpcoming();
      await loadMonth();
    } catch {
      setError('Händelsen kunde inte tas bort. Kontrollera anslutningen och försök igen.');
    } finally {
      deleteButton.disabled = false;
    }
  }

  $('#calendar-prev').addEventListener('click', () => {
    month = makeDate(month.getFullYear(), month.getMonth() - 1, 1);
    selectedDate = toDateKey(month);
    loadMonth();
  });
  $('#calendar-next').addEventListener('click', () => {
    month = makeDate(month.getFullYear(), month.getMonth() + 1, 1);
    selectedDate = toDateKey(month);
    loadMonth();
  });
  $('#calendar-today').addEventListener('click', () => {
    const today = new Date();
    month = makeDate(today.getFullYear(), today.getMonth(), 1);
    selectedDate = toDateKey(today);
    loadMonth();
  });
  $('#calendar-add').addEventListener('click', () => openCreate());
  $('#calendar-agenda-add').addEventListener('click', () => openCreate());
  rsvpWrap.addEventListener('click', (event) => {
    const button = event.target.closest('[data-rsvp]');
    if (button && !button.disabled && button.getAttribute('aria-pressed') !== 'true') return saveRsvp(button.dataset.rsvp);
  });
  inviteForm.addEventListener('submit', inviteMember);
  form.addEventListener('submit', saveEvent);
  cancelButton.addEventListener('click', closeDialog);
  $('#event-close').addEventListener('click', closeDialog);
  editButton.addEventListener('click', () => {
    mode = 'edit';
    $('#event-dialog-title').textContent = 'Redigera händelse';
    setReadOnly(false);
    setError('');
    titleInput.focus();
  });
  deleteButton.addEventListener('click', deleteEvent);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(); });

  window.HmtCalendar = {
    setContext(client, user, discussion) {
      showDiscussion = discussion;
      loadRequest++;
      supabase = client;
      sync.open = false;
      resetSync();
      currentUser = user;
      upcomingRequest++;
      renderUpcoming(null);
      if (user) loadUpcoming();
      if (!user) {
        if (dialog.open) closeDialog();
        $('#event-discussion').replaceChildren();
        events = [];
        grid.replaceChildren();
        agendaList.replaceChildren();
        announceError('');
      }
    },
    loadUpcoming,
    openById,
    loadMonth,
    renderMonth
  };
})();