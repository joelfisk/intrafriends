(() => {
  const reactions = [
    ['laugh', '😂', 'Haha'], ['heart', '❤️', 'Älskar'],
    ['skull', '💀', 'Jag dör'], ['fire', '🔥', 'Eld']
  ];

  // Build every frame and outbound link from a known origin and a validated ID.
  function parseClip(input) {
    let url;
    try { url = new URL(input.trim()); } catch { return null; }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/^www\./, '');
    const path = url.pathname.replace(/\/$/, '');
    if (['youtu.be', 'youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) {
      const shorts = path.startsWith('/shorts/');
      const id = host === 'youtu.be' ? path.slice(1) : path === '/watch' ? url.searchParams.get('v')
        : path.match(/^\/(?:shorts|embed|live)\/([\w-]+)$/)?.[1];
      if (!id || !/^[\w-]{11}$/.test(id)) return null;
      return {
        label: shorts ? 'YouTube Shorts' : 'YouTube',
        url: 'https://www.youtube.com/' + (shorts ? 'shorts/' : 'watch?v=') + id,
        src: 'https://www.youtube-nocookie.com/embed/' + id,
        layout: shorts ? 'vertical' : ''
      };
    }
    if (host === 'instagram.com') {
      const match = path.match(/^\/(?:[\w.]+\/)?(reel|reels|p|tv)\/([\w-]{4,64})$/);
      if (!match) return null;
      const link = 'https://www.instagram.com/' + (match[1] === 'reels' ? 'reel' : match[1]) + '/' + match[2] + '/';
      return { label: 'Instagram', url: link, src: link + 'embed/', layout: 'instagram' };
    }
    if (['tiktok.com', 'm.tiktok.com'].includes(host)) {
      const match = path.match(/^\/@([\w.]{1,64})\/video\/(\d{10,25})$/);
      if (match) return {
        label: 'TikTok', url: 'https://www.tiktok.com' + path,
        src: 'https://www.tiktok.com/player/v1/' + match[2] + '?autoplay=0', layout: 'vertical'
      };
    }
    if ((['vm.tiktok.com', 'vt.tiktok.com'].includes(host) && /^\/[\w-]{4,64}$/.test(path)) ||
        (host === 'tiktok.com' && /^\/t\/[\w-]{4,64}$/.test(path))) {
      return { label: 'TikTok', short: true, url: 'https://' + url.hostname + path + '/' };
    }
    return null;
  }

  async function resolveShortLink(clip) {
    try {
      const response = await fetch('https://www.tiktok.com/oembed?url=' + encodeURIComponent(clip.url),
        { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) });
      if (!response.ok) return null;
      const data = await response.json();
      const resolved = parseClip(data.html?.match(/cite=["'](https:\/\/www\.tiktok\.com\/@[\w.]+\/video\/\d+)/)?.[1]);
      return resolved?.src ? resolved : null;
    } catch { return null; }
  }

  function create({ postHeader, addComments, showError }) {
    const $ = (selector) => document.querySelector(selector);
    const form = $('#reel-form');
    const input = $('#reel-url');
    const caption = $('#reel-caption');
    const errorBox = $('#reel-error');
    const notice = $('#reels-notice');
    const list = $('#reel-list');
    const more = $('#reels-more');
    const pageSize = 10;
    let client, user, cursor;
    let version = 0;

    function databaseMessage(error, fallback) {
      if (['42P01', 'PGRST205', 'PGRST200'].includes(error?.code)) {
        return 'Supabase hittar inte tabellerna för Reels corner. Kör supabase-reels.sql i projektets SQL Editor och ladda om sidan.';
      }
      if (error?.code === '42501') return 'Åtkomst nekad. Kontrollera inloggningen och behörigheterna för Reels corner.';
      return fallback;
    }

    function render(post) {
      const card = document.createElement('article');
      card.className = 'post-card';
      const top = postHeader(post);
      const message = document.createElement('p');
      message.className = 'form-message';
      message.hidden = true;
      message.setAttribute('role', 'alert');
      if (user.id === post.author_id) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'text-button';
        remove.textContent = 'Ta bort';
        remove.addEventListener('click', async () => {
          if (!window.confirm('Ta bort klippet med kommentarer och reaktioner?')) return;
          remove.disabled = true;
          try {
            const { data, error } = await client.from('reels').delete().eq('id', post.id).select('id').maybeSingle();
            if (error || !data) throw error;
            card.remove();
            if (!list.childElementCount) load();
          } catch { showError(message, 'Kunde inte ta bort klippet.'); }
          finally { remove.disabled = false; }
        });
        top.append(remove);
      }
      card.append(top);
      if (post.content) {
        const text = document.createElement('p');
        text.className = 'post-text';
        text.textContent = post.content;
        card.append(text);
      }
      const clip = parseClip(post.url);
      if (clip?.src) {
        const player = document.createElement('iframe');
        player.className = ('reel-player ' + clip.layout).trim();
        player.title = 'Klipp från ' + clip.label + ' delat av ' + post.author_name;
        player.loading = 'lazy';
        player.allow = 'fullscreen; picture-in-picture; encrypted-media';
        player.referrerPolicy = 'strict-origin-when-cross-origin';
        player.src = clip.src;
        card.append(player);
      }
      if (clip) {
        const link = document.createElement('a');
        link.className = 'reel-original';
        link.href = clip.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Öppna på ' + clip.label + ' ↗';
        card.append(link);
      } else showError(message, 'Länken till klippet är ogiltig.');

      const actions = document.createElement('div');
      actions.className = 'post-actions';
      for (const [reaction, emoji, label] of reactions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'like-button';
        let count = post.reactions.filter((r) => r.reaction === reaction).length;
        let mine = post.reactions.some((r) => r.reaction === reaction && r.user_id === user.id);
        function update() {
          button.classList.toggle('is-liked', mine);
          button.setAttribute('aria-pressed', String(mine));
          button.setAttribute('aria-label', label + ', ' + count);
          button.textContent = emoji + ' ' + count;
        }
        update();
        button.addEventListener('click', async () => {
          button.disabled = true;
          showError(message, '');
          try {
            const table = client.from('reel_reactions');
            const { error } = mine
              ? await table.delete().eq('post_id', post.id).eq('user_id', user.id).eq('reaction', reaction)
              : await table.insert({ post_id: post.id, reaction });
            if (error) throw error;
            count += mine ? -1 : 1;
            mine = !mine;
            update();
          } catch { showError(message, 'Kunde inte spara reaktionen. Försök igen.'); }
          finally { button.disabled = false; }
        });
        actions.append(button);
      }
      const count = document.createElement('span');
      count.className = 'comment-count';
      actions.append(count);
      card.append(actions, message);
      post.comments.sort((a, b) => a.created_at.localeCompare(b.created_at));
      addComments(card, post, count, 'reel_comments');
      return card;
    }

    async function load(append = false) {
      if (!user) return;
      const request = ++version;
      if (!append) {
        list.replaceChildren();
        cursor = null;
        more.hidden = true;
      }
      more.disabled = true;
      showError(notice, 'Hämtar klipp…');
      try {
        let query = client.from('reels')
          .select('id,author_id,author_name,url,content,created_at,reactions:reel_reactions(user_id,reaction),comments:reel_comments(author_name,content,created_at)')
          .order('created_at', { ascending: false }).order('id', { ascending: false });
        if (cursor) query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
        const { data, error } = await query.limit(pageSize + 1);
        if (request !== version) return;
        if (error) throw error;
        const posts = data.slice(0, pageSize);
        list.append(...posts.map(render));
        cursor = posts.at(-1);
        more.hidden = data.length <= pageSize;
        showError(notice, '');
        if (!list.childElementCount) {
          const empty = document.createElement('div');
          empty.className = 'empty-state';
          empty.textContent = 'Inga klipp än. Dela det första!';
          list.append(empty);
        }
      } catch (error) {
        if (request === version) showError(notice, databaseMessage(error, 'Kunde inte hämta klippen. Försök igen.'));
      } finally {
        if (request === version) more.disabled = false;
      }
    }

    more.addEventListener('click', () => load(true));
    input.addEventListener('input', () => {
      $('#reel-source').textContent = parseClip(input.value)?.label || '';
      showError(errorBox, '');
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!user) return;
      let clip = parseClip(input.value);
      if (!clip) return showError(errorBox, 'Ange en direktlänk till ett klipp på Instagram, TikTok eller YouTube.');
      const author = user;
      const submit = form.querySelector('button');
      if (submit.disabled) return;
      input.disabled = caption.disabled = submit.disabled = true;
      showError(errorBox, '');
      try {
        if (clip.short) clip = await resolveShortLink(clip);
        if (user !== author) return;
        if (!clip) return showError(errorBox, 'Öppna TikTok-klippet i webbläsaren och kopiera hela länken med /video/ i adressen.');
        const { error } = await client.from('reels').insert({ url: clip.url, content: caption.value.trim() });
        if (error) throw error;
        if (user !== author) return;
        form.reset();
        $('#reel-source').textContent = '';
        if (!$('#reels-page').hidden) await load();
      } catch (error) {
        if (user === author) showError(errorBox, databaseMessage(error, 'Kunde inte publicera klippet. Försök igen.'));
      } finally {
        input.disabled = caption.disabled = submit.disabled = false;
      }
    });

    function leave() {
      version++;
      list.replaceChildren();
      cursor = null;
    }
    return {
      load, leave,
      setContext(db, member) {
        leave();
        client = db;
        user = member;
        form.reset();
        $('#reel-source').textContent = '';
        showError(errorBox, '');
      }
    };
  }
  window.HmtReels = { create, parseClip };
})();
