(() => {
  const $ = (selector) => document.querySelector(selector);
  const grid = $('#calendar-grid');
  const monthHeading = $('#calendar-month');
  const agendaHeading = $('#calendar-agenda-heading');
  const agendaList = $('#calendar-agenda-list');
  const dialog = $('#event-dialog');
  const form = $('#event-form');
  const fields = $('#event-fields');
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
  let mode = 'create';
  let loadRequest = 0;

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
    fields.hidden = readOnly;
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
    if (inviteWrap) inviteWrap.hidden = event.created_by !== currentUser?.id;
    if (inviteMessage) { inviteMessage.hidden = true; inviteMessage.textContent = ''; }
    setRsvpSelection('');
    if (attendees) attendees.replaceChildren();
    loadEventParticipation(event);
    showDialog();
  }

  function closeDialog() {
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
    activeEvent = null;
  }

  function setRsvpSelection(response) {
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
    const pending = invitations.filter((item) => item.status === 'pending');
    if (!accepted.length && !maybe.length && !declined.length && !pending.length) return;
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
      answer.textContent = 'Inbjuden';
      row.append(name, answer);
      list.append(row);
    });
    attendees.append(title, list);
  }

  async function loadEventParticipation(event) {
    if (!supabase || !currentUser || !event) return;
    try {
      const [rsvpResult, invitationResult] = await Promise.all([
        supabase.from('calendar_rsvps').select('event_id, user_id, user_name, response').eq('event_id', event.id),
        supabase.from('calendar_invitations').select('event_id, invitee_email, status').eq('event_id', event.id)
      ]);
      if (rsvpResult.error) throw rsvpResult.error;
      const rsvps = rsvpResult.data || [];
      const own = rsvps.find((item) => item.user_id === currentUser.id);
      setRsvpSelection(own?.response || '');
      renderAttendees(rsvps, invitationResult.error ? [] : (invitationResult.data || []));
    } catch {
      setRsvpSelection('');
      if (attendees) attendees.replaceChildren();
    }
  }

  async function saveRsvp(response) {
    if (!supabase || !currentUser || !activeEvent) return;
    rsvpWrap?.querySelectorAll('[data-rsvp]').forEach((button) => { button.disabled = true; });
    try {
      const values = { event_id: activeEvent.id, user_id: currentUser.id, user_name: currentUser.email || 'Okänd', response };
      const table = supabase.from('calendar_rsvps');
      let result;
      if (typeof table.upsert === 'function') {
        result = await table.upsert(values, { onConflict: 'event_id,user_id' }).select('event_id').maybeSingle();
      } else {
        result = await table.insert(values).select('event_id').maybeSingle();
      }
      if (result.error) throw result.error;
      await supabase.from('calendar_invitations').update({ status: response === 'yes' ? 'accepted' : response === 'no' ? 'declined' : 'maybe' }).eq('event_id', activeEvent.id).eq('invitee_email', (currentUser.email || '').toLowerCase());
      setRsvpSelection(response);
      await loadEventParticipation(activeEvent);
    } catch (error) {
      setError(error.message || 'Svaret kunde inte sparas. Kontrollera att kalenderuppdateringen är aktiverad i Supabase.');
    } finally {
      rsvpWrap?.querySelectorAll('[data-rsvp]').forEach((button) => { button.disabled = false; });
    }
  }

  async function inviteMember(event) {
    event.preventEvent?.();
    event.preventDefault?.();
    if (!supabase || !currentUser || !activeEvent || activeEvent.created_by !== currentUser.id) return;
    const email = inviteEmail.value.trim().toLowerCase();
    if (!email) return;
    inviteForm.querySelector('button').disabled = true;
    inviteMessage.hidden = false;
    inviteMessage.textContent = 'Skickar inbjudan...';
    try {
      const { error } = await supabase.from('calendar_invitations').insert({ event_id: activeEvent.id, inviter_id: currentUser.id, invitee_email: email });
      if (error) throw error;
      inviteEmail.value = '';
      inviteMessage.textContent = `Inbjudan skickad till ${email}.`;
      await loadEventParticipation(activeEvent);
    } catch {
      inviteMessage.textContent = 'Inbjudan kunde inte skickas. Kontrollera e-postadressen och Supabase-inställningen.';
    } finally {
      inviteForm.querySelector('button').disabled = false;
    }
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
      selectedDate = eventDate;
      month = makeDate(Number(eventDate.slice(0, 4)), Number(eventDate.slice(5, 7)) - 1, 1);
      closeDialog();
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
    setContext(client, user) {
      loadRequest++;
      supabase = client;
      currentUser = user;
      if (!user) {
        events = [];
        grid.replaceChildren();
        agendaList.replaceChildren();
        announceError('');
      }
    },
    loadMonth,
    renderMonth
  };
})();