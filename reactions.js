(() => {
  const quick = [['❤️','Hjärta'],['😂','Skrattar'],['😮','Förvånad'],['😢','Ledsen'],['😡','Arg'],['👍','Tummen upp']];
  let client, user, picker, catalog;
  const pending = new Map();

  function node(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function button(label, text, action) {
    const el = node('button', '', text);
    el.type = 'button';
    el.title = label;
    el.setAttribute('aria-label', label);
    el.addEventListener('click', action);
    return el;
  }

  // Samla alla synliga kort för samma tabell i en fråga per grupp.
  function queue(table, id, callback) {
    if (!pending.size) queueMicrotask(flush);
    if (!pending.has(table)) pending.set(table, []);
    pending.get(table).push({ id, callback });
  }

  function flush() {
    const session = user;
    for (const [table, cards] of pending) {
      for (let i = 0; i < cards.length; i += 50) {
        const batch = cards.slice(i, i + 50);
        loadBatch(table, batch, session);
      }
    }
    pending.clear();
  }

  async function loadBatch(table, batch, session) {
    try {
      const { data, error } = await client.from(table).select('post_id,user_id,actor_name,reaction')
        .in('post_id', batch.map(item => item.id));
      if (session !== user || error) return;
      for (const item of batch) item.callback(data.filter(row => row.post_id === item.id));
    } catch { /* Det går fortfarande att öppna väljaren och försöka reagera. */ }
  }

  function choose(anchor, selected, save) {
    picker?.close();
    const dialog = node('dialog', 'emoji-dialog');
    picker = dialog;
    dialog.setAttribute('aria-label', 'Välj reaktion');
    const bar = node('div', 'emoji-bar');
    const panel = node('div', 'emoji-panel');
    panel.hidden = true;
    function pick(emoji) {
      dialog.close();
      if (anchor.isConnected) return save(selected.includes(emoji) ? null : emoji);
    }
    function option([emoji, name]) {
      const el = button(name, emoji, () => pick(emoji));
      el.setAttribute('aria-pressed', String(selected.includes(emoji)));
      return el;
    }
    for (const pair of quick) bar.append(option(pair));
    const more = button('Alla emojier', '+', expand);
    more.className = 'emoji-more';
    bar.append(more);
    dialog.append(bar, panel);
    const footer = node('div', 'emoji-footer');
    if (selected.length) footer.append(button('Ta bort reaktion', 'Ta bort reaktion', () => pick(null)));
    footer.append(button('Stäng', 'Stäng', () => dialog.close()));
    dialog.append(footer);
    dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (picker === dialog) picker = null;
    });
    document.body.append(dialog);
    dialog.showModal();
    const rect = anchor.getBoundingClientRect();
    const bounds = dialog.getBoundingClientRect();
    const x = Math.max(8, Math.min(rect.left, innerWidth - bounds.width - 8));
    const y = rect.top >= bounds.height + 16 ? rect.top - bounds.height - 6 : rect.bottom + 6;
    dialog.style.left = x + 'px';
    dialog.style.top = Math.max(8, Math.min(y, innerHeight - bounds.height - 8)) + 'px';

    async function expand() {
      if (!panel.hidden) {
        panel.hidden = true;
        dialog.classList.remove('expanded');
        return;
      }
      dialog.classList.add('expanded');
      panel.hidden = false;
      const search = node('input', 'emoji-search');
      search.type = 'search';
      search.placeholder = 'Sök emoji, till exempel katt';
      search.setAttribute('aria-label', 'Sök emoji');
      const group = node('select', 'emoji-group');
      group.setAttribute('aria-label', 'Kategori');
      const grid = node('div', 'emoji-grid', 'Hämtar emojier…');
      panel.replaceChildren(search, group, grid);
      try {
        catalog ??= fetch('emoji-sv.json').then(response => {
          if (!response.ok) throw new Error();
          return response.json();
        });
        const { groups, items } = await catalog;
        groups.forEach((name, i) => group.add(new Option(name, String(i))));
        function draw() {
          const term = search.value.trim().toLocaleLowerCase('sv-SE');
          group.disabled = Boolean(term);
          grid.replaceChildren();
          grid.scrollTop = 0;
          for (const [emoji, label, category, tags, skins] of items) {
            if (term ? !(emoji + ' ' + label + ' ' + tags).toLocaleLowerCase('sv-SE').includes(term)
              && !skins.some(([symbol]) => symbol === term) : category !== Number(group.value)) continue;
            if (!skins.length) grid.append(option([emoji, label]));
            else {
              const tones = button(label + ' – välj hudton', emoji, () => {
                const back = button('Tillbaka', '←', draw);
                grid.replaceChildren(back, option([emoji, label]), ...skins.map(option));
                grid.scrollTop = 0;
                back.focus();
              });
              tones.className = 'emoji-tones';
              grid.append(tones);
            }
          }
          if (!grid.childElementCount) grid.append(node('p', 'emoji-empty', 'Ingen träff. Prova ett annat sökord.'));
        }
        search.addEventListener('input', draw);
        group.addEventListener('change', draw);
        draw();
      } catch {
        catalog = null;
        grid.textContent = 'Kunde inte hämta emojier. Öppna väljaren igen.';
      }
    }
  }

  function mount(container, table, id, initial) {
    if (!id || !user) return;
    const session = user;
    let rows = initial || [];
    let changed = false;
    const wrap = node('div', 'reactions');
    const trigger = button('Reagera', '☺ +', () => choose(trigger, mine(), save));
    trigger.className = 'reaction-trigger';
    trigger.setAttribute('aria-haspopup', 'dialog');
    const count = node('button', 'reactor-toggle');
    count.type = 'button';
    const names = node('ul', 'reactor-list');
    names.hidden = true;
    count.setAttribute('aria-expanded', 'false');
    count.addEventListener('click', () => {
      names.hidden = !names.hidden;
      count.setAttribute('aria-expanded', String(!names.hidden));
    });
    const errorBox = node('span', 'reaction-error');
    errorBox.setAttribute('role', 'alert');
    errorBox.hidden = true;
    wrap.append(trigger, count, names, errorBox);
    container.append(wrap);
    const mine = () => rows.filter(row => row.user_id === session.id).map(row => row.reaction);
    function draw() {
      const own = mine();
      trigger.textContent = own[0] || '☺ +';
      trigger.setAttribute('aria-label', own.length ? 'Ändra reaktion ' + own[0] : 'Reagera');
      trigger.setAttribute('aria-pressed', String(Boolean(own.length)));
      count.hidden = !rows.length;
      count.textContent = [...new Set(rows.map(row => row.reaction))].slice(0, 4).join(' ') + ' ' + rows.length;
      count.setAttribute('aria-label', 'Visa vilka som reagerat (' + rows.length + ')');
      if (!rows.length) {
        names.hidden = true;
        count.setAttribute('aria-expanded', 'false');
      }
      names.replaceChildren();
      for (const row of rows) {
        const item = node('li', '', row.actor_name + (row.user_id === session.id ? ' (du)' : ''));
        item.setAttribute('data-emoji', row.reaction);
        names.append(item);
      }
    }
    async function save(emoji) {
      if (session !== user || trigger.disabled) return;
      trigger.disabled = true;
      errorBox.hidden = true;
      try {
        const { error } = await client.rpc('hmt_react', { target_table: table, target_id: String(id), emoji });
        if (error) throw error;
        changed = true;
        rows = rows.filter(row => row.user_id !== session.id);
        if (emoji) rows.push({ user_id: session.id, actor_name: session.email || 'Du', reaction: emoji });
        draw();
      } catch (error) {
        errorBox.textContent = error?.code === 'PGRST202' ? 'Aktivera supabase-reaktioner.sql i Supabase.' : 'Reaktionen kunde inte sparas.';
        errorBox.hidden = false;
      } finally { trigger.disabled = false; }
    }
    draw();
    if (!initial) queue(table, id, result => { if (!changed) { rows = result; draw(); } });
  }

  window.HmtReactions = {
    mount,
    setContext(db, member) {
      picker?.close();
      pending.clear();
      client = db;
      user = member;
    }
  };
})();
