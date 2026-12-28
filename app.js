(() => {
const $ = (selector) => document.querySelector(selector);
const config = window.APP_CONFIG;
const loading = $('#loading');
const loginView = $('#login-view');
const feedView = $('#feed-view');
const setupView = $('#setup-view');
const accountMenu = $('#account-menu');
const headerNote = $('#header-note');
const imageInput = $('#post-image');
const snapOption = $('#post-snap');
let expiryTimer;
const composerEditor = window.HmtRichText.create({ label: 'Vad vill du dela?', placeholder: 'Vad händer?' });
$('#post-editor').append(composerEditor.element);
const calendarPage = window.HmtCalendar;
const filmsPage = window.HmtFilms;
const reelsPage = window.HmtReels?.create({ postHeader, addComments, showError });
let activePage = 'feed';
let previewUrl;
let currentUser;
let supabase;
let viewVersion = 0;
let publishing = false;
let realtimeChannel;
let notificationTimer;

function showView(view) {
  loading.hidden = true;
  loginView.hidden = view !== 'login';
  feedView.hidden = view !== 'feed';
  setupView.hidden = view !== 'setup';
  accountMenu.hidden = view !== 'feed';
  headerNote.hidden = view === 'feed';
}

function showError(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function showPage(page, eventId) {
  if (activePage === 'reels' && page !== 'reels') reelsPage?.leave();
  activePage = page;
  document.title = page === 'reels' ? 'HMT | Reels corner' : page === 'calendar' ? 'HMT | Kalender' : page === 'films' ? 'HMT | Film' : 'HMT | Flöde';
  $('#feed-page').hidden = page !== 'feed';
  $('#calendar-page').hidden = page !== 'calendar';
  $('#reels-page').hidden = page !== 'reels';
  if (page === 'reels') reelsPage?.load();
  $('#films-page').hidden = page !== 'films';
  document.querySelectorAll('[data-page]').forEach((button) => {
    const active = button.dataset.page === page;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  clearPageNotice(page);
  if (page === 'calendar' && eventId) return calendarPage.openById(eventId);
  if (page === 'calendar') calendarPage.loadMonth();
  if (page === 'films') filmsPage.loadReviews();
}

document.querySelectorAll('.upcoming-event').forEach((banner) => {
  banner.addEventListener('click', () => showPage('calendar', banner.dataset.eventId));
});

document.querySelectorAll('[data-page]').forEach((button) => {
  button.addEventListener('click', () => showPage(button.dataset.page));
});

function resetImage() {
  imageInput.value = '';
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  $('#image-preview').removeAttribute('src');
  $('#image-preview-wrap').hidden = true;
}

function displayName(user) {
 return user?.email || 'Vän';
}

function avatar(name) {
  const element = document.createElement('span');
  element.className = 'avatar';
  element.textContent = name.charAt(0).toLocaleUpperCase('sv-SE');
  return element;
}

const imageExtensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

function validImage(file) {
  return Boolean(imageExtensions[file.type]) && file.size <= 5 * 1024 * 1024;
}

async function removeStoredImage(path) {
  try {
    const { data, error } = await supabase.storage.from('post-images').remove([path]);
    return !error && Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}

async function saveSnap(content, spans, file, post, removeImage = false) {
  let imageData = removeImage ? '' : null;
  if (file) {
    if (!validImage(file)) throw new Error('Invalid image');
    imageData = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
  const { data, error } = await supabase.rpc('hmt_save_snap', {
    body_text: content, spans, image_data: imageData,
    target_id: post?.id ?? null, expected_revision: post?.revision ?? null
  });
  if (error || !data?.expires_at) throw error || new Error('Missing expiration');
  return { ...data, image_url: imageData ?? post?.image_url };
}

function checkExpiration() {
  window.clearTimeout?.(expiryTimer);
  const now = Date.now();
  let next = Infinity;
  let removed = false;
  for (const card of $('#feed').querySelectorAll('.post-card')) {
    if (!card.expiration) continue;
    if (card.expiration <= now) {
      card.clearPreview?.();
      card.remove();
      removed = true;
    } else next = Math.min(next, card.expiration);
  }
  if (removed) {
    updateFeedSummary();
    loadPersonalNotifications();
  }
  if (Number.isFinite(next)) expiryTimer = window.setTimeout(checkExpiration, next - now);
}

document.addEventListener?.('visibilitychange', checkExpiration);
window.addEventListener?.('pageshow', checkExpiration);

function sameImage(query, path) {
  return path ? query.eq('image_path', path) : query.is('image_path', null);
}

function addPostEditor(card, top, post, text, image) {
  const editButton = document.createElement('button');
  editButton.type = 'button';
  editButton.className = 'post-edit-button';
  editButton.textContent = 'Redigera';
  editButton.setAttribute('aria-label', 'Redigera ditt inlägg');
  top.append(editButton);

  const form = document.createElement('form');
  form.className = 'post-edit-form';
  form.hidden = true;
  const textEditor = window.HmtRichText.create({ label: 'Inläggets text', placeholder: 'Skriv något...', className: 'post-edit-text' });
  const imageControls = document.createElement('div');
  imageControls.className = 'post-image-controls';
  const imageTitle = document.createElement('span');
  imageTitle.className = 'post-image-title';
  imageTitle.textContent = 'Bild';
  const imageFrame = document.createElement('div');
  imageFrame.className = 'post-edit-image-frame';
  const preview = document.createElement('img');
  preview.className = 'post-edit-preview';
  preview.alt = 'Bilden som visas i inlägget';
  const imageFallback = document.createElement('p');
  imageFallback.className = 'post-image-fallback';
  imageFallback.textContent = 'Bilden kunde inte visas. Du kan ändå byta eller ta bort den.';
  const removeImage = document.createElement('button');
  removeImage.type = 'button';
  removeImage.className = 'image-remove-button';
  removeImage.textContent = '× Ta bort bild';
  removeImage.setAttribute('aria-label', 'Ta bort bilden från inlägget');
  imageFrame.append(preview, imageFallback, removeImage);
  const imageActions = document.createElement('div');
  imageActions.className = 'post-image-actions';
  const imageLabel = document.createElement('label');
  imageLabel.className = 'image-button';
  const imageLabelText = document.createElement('span');
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.className = 'sr-only';
  fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif';
  imageLabel.append(imageLabelText, fileInput);
  const restoreImage = document.createElement('button');
  restoreImage.type = 'button';
  restoreImage.className = 'image-restore-button';
  restoreImage.textContent = 'Återställ originalbild';
  imageActions.append(imageLabel, restoreImage);
  const imageState = document.createElement('p');
  imageState.className = 'post-image-state';
  imageState.setAttribute('aria-live', 'polite');
  imageControls.append(imageTitle, imageFrame, imageActions, imageState);
  let removeExisting = false;
  let editPreviewUrl;
  let previewRetryPath;
  const message = document.createElement('p');
  message.className = 'form-message';
  message.setAttribute('role', 'alert');
  message.hidden = true;
  const actions = document.createElement('div');
  actions.className = 'post-edit-actions';
  const deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.className = 'danger-button';
  deleteButton.textContent = 'Ta bort inlägg';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'secondary-button';
  cancel.textContent = 'Avbryt';
  const save = document.createElement('button');
  save.type = 'submit';
  save.className = 'primary-button';
  save.textContent = 'Spara';
  actions.append(deleteButton, cancel, save);
  form.append(textEditor.element, imageControls, message, actions);
  card.append(form);

  function clearPreview() {
    fileInput.value = '';
    if (editPreviewUrl) URL.revokeObjectURL(editPreviewUrl);
    editPreviewUrl = undefined;
  }

  card.clearPreview = clearPreview;

  function updateImageControls() {
    const newImage = Boolean(fileInput.files[0]);
    const hasImage = newImage || Boolean((post.image_path || post.has_snap_image) && !removeExisting);
    const imageSrc = newImage ? editPreviewUrl : hasImage ? post.image_url : null;
    imageFrame.hidden = !hasImage;
    preview.hidden = !imageSrc;
    imageFallback.hidden = Boolean(imageSrc);
    if (imageSrc) preview.src = imageSrc;
    else preview.removeAttribute('src');
    imageLabelText.textContent = hasImage ? 'Byt bild' : 'Lägg till bild';
    restoreImage.hidden = !(post.image_path || post.has_snap_image) || (!newImage && !removeExisting);
    imageState.textContent = newImage ? 'Den nya bilden visas när du sparar.' : removeExisting && (post.image_path || post.has_snap_image) ? 'Bilden tas bort när du sparar.' : !hasImage ? 'Ingen bild vald.' : '';
    imageState.hidden = !imageState.textContent;
  }

  function setBusy(busy) {
    save.disabled = busy;
    cancel.disabled = busy;
    deleteButton.disabled = busy;
    textEditor.setDisabled(busy);
    fileInput.disabled = busy;
    removeImage.disabled = busy;
    restoreImage.disabled = busy;
  }

  function closeEditor() {
    clearPreview();
    removeExisting = false;
    form.hidden = true;
    text.hidden = !post.content;
    image.hidden = !post.image_url;
    editButton.hidden = false;
    showError(message, '');
  }

  editButton.addEventListener('click', () => {
    if (publishing) return showError($('#post-error'), 'Vänta tills inlägget har publicerats innan du redigerar.');
    textEditor.setContent(post.content || '', post.format_spans);
    removeExisting = false;
    previewRetryPath = undefined;
    clearPreview();
    updateImageControls();
    text.hidden = true;
    image.hidden = true;
    editButton.hidden = true;
    form.hidden = false;
    textEditor.input.focus();
  });
  preview.addEventListener('error', async () => {
    const failedSrc = preview.src;
    const path = post.image_path;
    if (!editPreviewUrl && path && path !== previewRetryPath) {
      previewRetryPath = path;
      try {
        const { data } = await supabase.storage.from('post-images').createSignedUrl(path, 3600);
        if (data?.signedUrl && !form.hidden && !editPreviewUrl && !removeExisting && post.image_path === path) {
          post.image_url = data.signedUrl;
          image.src = data.signedUrl;
          preview.src = data.signedUrl;
          return;
        }
      } catch {
        // Visar ett alternativ om bildlänken inte kan förnyas.
      }
    }
    if (!form.hidden && !removeExisting && preview.src === failedSrc) {
      preview.hidden = true;
      imageFallback.hidden = false;
    }
  });
  cancel.addEventListener('click', () => {
    closeEditor();
    editButton.focus();
  });
  fileInput.addEventListener('change', () => {
    if (editPreviewUrl) URL.revokeObjectURL(editPreviewUrl);
    editPreviewUrl = undefined;
    const file = fileInput.files[0];
    if (!file) {
      clearPreview();
    } else if (!validImage(file)) {
      clearPreview();
      showError(message, 'Välj en JPG, PNG, WebP eller GIF som är högst 5 MB.');
      updateImageControls();
      return;
    } else {
      removeExisting = false;
      editPreviewUrl = URL.createObjectURL(file);
    }
    showError(message, '');
    updateImageControls();
  });
  removeImage.addEventListener('click', () => {
    clearPreview();
    removeExisting = Boolean(post.image_path || post.has_snap_image);
    showError(message, '');
    updateImageControls();
    if (!restoreImage.hidden) restoreImage.focus();
    else fileInput.focus();
  });
  restoreImage.addEventListener('click', () => {
    clearPreview();
    removeExisting = false;
    showError(message, '');
    updateImageControls();
    removeImage.focus();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const { text: content, spans } = textEditor.getContent();
    const file = fileInput.files[0];
    const oldImage = post.image_path;
    showError(message, '');
    if (file && !validImage(file)) return showError(message, 'Välj en JPG, PNG, WebP eller GIF som är högst 5 MB.');
    if (!content.trim() && !file && (!(oldImage || post.has_snap_image) || removeExisting)) return showError(message, 'Skriv något eller välj en bild innan du sparar.');
    if (Array.from(content).length > 2000) return showError(message, 'Inlägget är för långt. Texten får vara högst 2 000 tecken.');
    if (!currentUser || currentUser.id !== post.author_id) return showError(message, 'Logga in med rätt konto för att redigera inlägget.');
    setBusy(true);
    let uploadedPath;
    let canRemoveUploaded = false;
    try {
      if (post.expires_at) {
        const updated = await saveSnap(content, spans, file, post, removeExisting);
        Object.assign(post, updated);
        window.HmtRichText.render(text, post.content, post.format_spans);
        if (post.image_url) image.src = post.image_url;
        else image.removeAttribute('src');
        closeEditor();
        editButton.focus();
        return;
      }
      let nextImage = removeExisting ? null : oldImage;
      if (file) {
        uploadedPath = `${currentUser.id}/${crypto.randomUUID()}.${imageExtensions[file.type]}`;
        const { error } = await supabase.storage.from('post-images').upload(uploadedPath, file, { contentType: file.type });
        if (error) throw error;
        canRemoveUploaded = true;
        nextImage = uploadedPath;
      }
      let query = supabase.from('posts').update({ content, format_spans: spans, image_path: nextImage }).eq('id', post.id).eq('author_id', currentUser.id).eq('revision', post.revision);
      query = sameImage(query, oldImage);
      // Vid nätverksfel kan uppdateringen ha gått igenom, så ta då inte bort den nya bilden.
      canRemoveUploaded = false;
      const { data, error } = await query.select('id, content, format_spans, image_path, revision').maybeSingle();
      if (error || !data) {
        canRemoveUploaded = !error && !data;
        throw error || new Error('Inlägget har ändrats eller finns inte längre.');
      }
      post.content = data.content;
      post.format_spans = data.format_spans;
      post.revision = data.revision;
      post.image_path = nextImage;
      if (nextImage !== oldImage) post.image_url = undefined;
      window.HmtRichText.render(text, post.content, post.format_spans);
      closeEditor();
      editButton.focus();
      if (nextImage !== oldImage) {
        image.hidden = true;
        image.removeAttribute('src');
        if (nextImage) {
          let signed;
          try {
            ({ data: signed } = await supabase.storage.from('post-images').createSignedUrl(nextImage, 3600));
          } catch {
            signed = null;
          }
          if (signed?.signedUrl) {
            post.image_url = signed.signedUrl;
            image.src = signed.signedUrl;
            image.hidden = false;
          } else {
            showError($('#feed-notice'), 'Inlägget sparades men bilden kunde inte visas. Ladda om sidan.');
          }
        }
        if (oldImage && !await removeStoredImage(oldImage)) {
          showError($('#feed-notice'), 'Inlägget sparades, men den gamla bilden kunde inte tas bort. Kontrollera Storage i Supabase.');
        }
      }
    } catch {
      const cleanupFailed = uploadedPath && canRemoveUploaded && !await removeStoredImage(uploadedPath);
      showError(message, cleanupFailed
        ? 'Ändringen sparades inte och den nya bilden kunde inte tas bort från lagringen. Kontrollera Storage i Supabase.'
        : 'Det gick inte att bekräfta ändringen. Ladda om sidan och kontrollera inlägget innan du försöker igen.');
    } finally {
      setBusy(false);
    }
  });

  deleteButton.addEventListener('click', async () => {
    if (!currentUser || currentUser.id !== post.author_id) return showError(message, 'Logga in med rätt konto för att ta bort inlägget.');
    if (!window.confirm('Vill du ta bort inlägget? Det går inte att ångra.')) return;
    showError(message, '');
    setBusy(true);
    try {
      let query = supabase.from('posts').delete().eq('id', post.id).eq('author_id', currentUser.id).eq('revision', post.revision);
      query = sameImage(query, post.image_path);
      const { data, error } = await query.select('id, image_path').maybeSingle();
      if (error || !data) throw error || new Error('Inlägget har ändrats eller finns inte längre.');
      clearPreview();
      card.remove();
      updateFeedSummary();
      if (data.image_path && !await removeStoredImage(data.image_path)) {
        showError($('#feed-notice'), 'Inlägget togs bort, men bilden kunde inte tas bort. Kontrollera Storage i Supabase.');
      }
    } catch {
      showError(message, 'Det gick inte att bekräfta borttagningen. Ladda om sidan och kontrollera inlägget.');
    } finally {
      setBusy(false);
    }
  });
}

function postHeader(post) {
  const top = document.createElement('div');
  top.className = 'post-top';
  const identity = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = post.author_name;
  const date = document.createElement('time');
  date.dateTime = post.created_at;
  date.textContent = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(post.created_at));
  identity.append(name, date);
  top.append(avatar(post.author_name), identity);
  return top;
}

function renderPost(post) {
  const card = document.createElement('article');
  card.className = 'post-card';
  if (card.dataset) card.dataset.postId = String(post.id);
  const top = postHeader(post);
  card.append(top);
  if (post.expires_at) {
    card.expiration = Date.parse(post.expires_at);
    const expiry = document.createElement('time');
    expiry.className = 'snap-expiry';
    expiry.dateTime = post.expires_at;
    expiry.textContent = 'Snapchat-post · Försvinner ' + new Intl.DateTimeFormat('sv-SE', {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
    }).format(new Date(card.expiration));
    card.append(expiry);
  }
  const text = document.createElement('p');
  text.className = 'post-text';
  window.HmtRichText.render(text, post.content, post.format_spans);
  text.hidden = !post.content;
  card.append(text);
  const img = document.createElement('img');
  img.className = 'post-image';
  if (post.image_url) img.src = post.image_url;
  img.hidden = !post.image_url;
  img.alt = 'Bild i inlägget';
  img.loading = 'lazy';
  img.addEventListener('error', async () => {
    if (!currentUser || !post.image_path) return;
    const { data } = await supabase.storage.from('post-images').createSignedUrl(post.image_path, 3600);
    if (data?.signedUrl && currentUser) { post.image_url = data.signedUrl; img.src = data.signedUrl; }
  }, { once: true });
  if (currentUser?.id === post.author_id) addPostEditor(card, top, post, text, img);
  card.append(img);

  post.likes = post.likes || [];
  post.comments = post.comments || [];
  const actions = document.createElement('div');
  actions.className = 'post-actions';
  const likeButton = document.createElement('button');
  likeButton.type = 'button';
  likeButton.className = 'like-button';
  const commentCount = document.createElement('span');
  commentCount.className = 'comment-count';

  const reactors = document.createElement('button');
  reactors.type = 'button';
  reactors.className = 'reactor-toggle';
  reactors.setAttribute('aria-expanded', 'false');
  const names = document.createElement('ul');
  names.className = 'reactor-list';
  names.hidden = true;
  reactors.addEventListener('click', () => {
    names.hidden = !names.hidden;
    reactors.setAttribute('aria-expanded', String(!names.hidden));
  });

  function updateLikeUi() {
    const liked = post.likes.some((like) => like.user_id === currentUser?.id);
    if (likeButton.classList) likeButton.classList.toggle('is-liked', liked);
    likeButton.setAttribute('aria-pressed', liked ? 'true' : 'false');
    likeButton.textContent = liked ? '♥' : '♡';
    likeButton.setAttribute('aria-label', liked ? 'Ta bort hjärta' : 'Ge ett hjärta');
    reactors.hidden = !post.likes.length;
    reactors.textContent = post.likes.length + ' gillar';
    reactors.setAttribute('aria-label', 'Visa vilka som gillar inlägget (' + post.likes.length + ')');
    if (reactors.hidden) {
      names.hidden = true;
      reactors.setAttribute('aria-expanded', 'false');
    }
    names.replaceChildren();
    for (const like of post.likes) {
      const item = document.createElement('li');
      item.textContent = like.actor_name + (like.user_id === currentUser?.id ? ' (du)' : '');
      names.append(item);
    }
  }
  updateLikeUi();
  likeButton.addEventListener('click', async () => {
    if (!currentUser) return;
    likeButton.disabled = true;
    const liked = post.likes.some((like) => like.user_id === currentUser.id);
    try {
      if (liked) {
        const { error } = await supabase.from('post_likes').delete().eq('post_id', post.id).eq('user_id', currentUser.id);
        if (error) throw error;
        post.likes = post.likes.filter((like) => like.user_id !== currentUser.id);
      } else {
        const like = { post_id: post.id, user_id: currentUser.id, actor_name: displayName(currentUser) };
        const { error } = await supabase.from('post_likes').insert(like);
        if (error) throw error;
        post.likes.push(like);
      }
      updateLikeUi();
    } catch {
      likeButton.title = 'Kunde inte uppdatera hjärtat. Kontrollera att sociala tabellerna är aktiverade.';
    } finally { likeButton.disabled = false; }
  });
  actions.append(likeButton, reactors, commentCount);
  card.append(actions, names);

  addComments(card, post, commentCount, 'post_comments');
  return card;
}

function addCommentTools(body, text, comment) {
  const tools = document.createElement('div');
  tools.className = 'comment-tools';
  const history = document.createElement('details');
  const summary = document.createElement('summary');
  const versions = document.createElement('div');
  versions.className = 'comment-versions';
  history.append(summary, versions);
  function refreshHistory() {
    history.hidden = !comment.revision;
    history.open = false;
    summary.textContent = 'Redigerad · Visa historik';
    versions.replaceChildren();
  }
  refreshHistory();
  history.addEventListener('toggle', async () => {
    summary.textContent = history.open ? 'Redigerad · Dölj historik' : 'Redigerad · Visa historik';
    if (!history.open) return;
    const revision = comment.revision;
    versions.textContent = 'Hämtar tidigare versioner…';
    try {
      const { data, error } = await supabase.from('post_comment_history')
        .select('revision, content, written_at').eq('comment_id', comment.id).order('revision', { ascending: false });
      if (!history.open || revision !== comment.revision) return;
      if (error || !data?.length) throw error;
      versions.replaceChildren();
      for (const entry of data) {
        const date = document.createElement('time');
        date.dateTime = entry.written_at;
        date.textContent = (entry.revision ? 'Version ' + (entry.revision + 1) : 'Original') + ' · ' +
          new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.written_at));
        const previous = document.createElement('p');
        previous.textContent = entry.content;
        versions.append(date, previous);
      }
    } catch {
      if (revision === comment.revision) versions.textContent = 'Kunde inte hämta historiken. Stäng och öppna igen för att försöka på nytt.';
    }
  });
  tools.append(history);
  body.append(tools);
  if (!comment.id || comment.author_id !== currentUser?.id) return;

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'comment-edit';
  edit.textContent = 'Redigera';
  tools.append(edit);
  edit.addEventListener('click', () => {
    const form = document.createElement('form');
    form.className = 'comment-editor';
    const input = document.createElement('textarea');
    input.rows = 3;
    input.maxLength = 1000;
    input.value = comment.content;
    input.setAttribute('aria-label', 'Redigera kommentar');
    const hint = document.createElement('small');
    hint.textContent = 'Tidigare versioner förblir synliga i historiken.';
    const errorBox = document.createElement('p');
    errorBox.setAttribute('role', 'alert');
    errorBox.hidden = true;
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary-button';
    cancel.textContent = 'Avbryt';
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'primary-button';
    save.textContent = 'Spara';
    form.append(input, hint, errorBox, cancel, save);
    tools.hidden = text.hidden = true;
    body.append(form);
    input.focus();
    function close() {
      form.remove();
      tools.hidden = text.hidden = false;
      edit.focus();
    }
    cancel.addEventListener('click', close);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const content = input.value.trim();
      if (save.disabled || comment.author_id !== currentUser?.id) return;
      if (!content) return showError(errorBox, 'Kommentaren får inte vara tom.');
      if (content === comment.content) return close();
      save.disabled = cancel.disabled = input.disabled = true;
      try {
        const { data, error } = await supabase.from('post_comments').update({ content })
          .eq('id', comment.id).eq('author_id', currentUser.id).eq('revision', comment.revision ?? 0)
          .select('content, revision, edited_at').maybeSingle();
        if (error) throw error;
        if (!data) return showError(errorBox, 'Kommentaren har ändrats eller tagits bort. Ladda om flödet.');
        Object.assign(comment, data);
        text.textContent = comment.content;
        refreshHistory();
        close();
      } catch (error) {
        showError(errorBox, ['42703', 'PGRST204'].includes(error?.code)
          ? 'Kör supabase-kommentarhistorik.sql i Supabase för att aktivera redigering.'
          : 'Ändringen kunde inte sparas. Försök igen.');
      } finally {
        save.disabled = cancel.disabled = input.disabled = false;
      }
    });
  });
}

function addComments(card, post, commentCount, table) {
  function updateCommentCount() {
    commentCount.textContent = `${post.comments.length} ${post.comments.length === 1 ? 'kommentar' : 'kommentarer'}`;
  }
  updateCommentCount();
  const comments = document.createElement('section');
  comments.className = 'comments';
  const commentList = document.createElement('div');
  commentList.className = 'comment-list';
  function appendComment(comment) {
    const row = document.createElement('div');
    row.className = 'comment';
    const commentAvatar = avatar(comment.author_name);
    commentAvatar.className = 'comment-avatar';
    const body = document.createElement('div');
    body.className = 'comment-body';
    const commentName = document.createElement('strong');
    commentName.textContent = comment.author_name;
    const commentText = document.createElement('p');
    commentText.textContent = comment.content;
    body.append(commentName, commentText);
    if (table === 'post_comments') addCommentTools(body, commentText, comment);
    row.append(commentAvatar, body);
    commentList.append(row);
  }
  post.comments.forEach(appendComment);
  comments.append(commentList);
  const commentForm = document.createElement('form');
  commentForm.className = 'comment-form';
  const commentInput = document.createElement('input');
  commentInput.type = 'text';
  commentInput.maxLength = 1000;
  commentInput.placeholder = 'Skriv en kommentar...';
  commentInput.setAttribute('aria-label', 'Kommentar');
  const commentSubmit = document.createElement('button');
  commentSubmit.type = 'submit';
  commentSubmit.className = 'secondary-button';
  commentSubmit.textContent = 'Skicka';
  const commentError = document.createElement('p');
  commentError.className = 'form-message';
  commentError.setAttribute('role', 'alert');
  commentError.hidden = true;
  commentForm.append(commentInput, commentSubmit);
  commentForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const content = commentInput.value.trim();
    if (!content || !currentUser) return;
    showError(commentError, '');
    commentSubmit.disabled = true;
    try {
      const values = { post_id: post.id, content };
      const { data, error } = await supabase.from(table).insert(values).select('*').maybeSingle();
      if (error) throw error;
      post.comments.push(data || { ...values, author_id: currentUser.id, author_name: displayName(currentUser), created_at: new Date().toISOString() });
      commentInput.value = '';
      appendComment(post.comments.at(-1));
      updateCommentCount();
    } catch {
      showError(commentError, 'Kommentaren kunde inte sparas. Försök igen.');
    } finally { commentSubmit.disabled = false; }
  });
  comments.append(commentForm, commentError);
  card.append(comments);
}

function updateFeedSummary() {
  const feed = $('#feed');
  const count = feed.querySelectorAll('.post-card').length;
  $('#post-count').textContent = `${count} INLÄGG`;
  if (!count) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const title = document.createElement('strong');
    title.textContent = 'Inga inlägg än';
    const text = document.createElement('p');
    text.textContent = 'Skriv ett inlägg eller dela en bild för att komma igång.';
    empty.append(title, text);
    feed.append(empty);
  }
}

async function loadPostSocial(posts) {
  if (!posts.length) return;
  const postIds = posts.map((post) => post.id);
  try {
    const [likesResult, commentsResult] = await Promise.all([
      supabase.from('post_likes').select('post_id, user_id, actor_name').in('post_id', postIds),
      supabase.from('post_comments').select('*').in('post_id', postIds).order('created_at', { ascending: true })
    ]);
    const likes = likesResult.error ? [] : (likesResult.data || []);
    const comments = commentsResult.error ? [] : (commentsResult.data || []);
    posts.forEach((post) => {
      post.likes = likes.filter((like) => like.post_id === post.id);
      post.comments = comments.filter((comment) => comment.post_id === post.id);
    });
  } catch {
    posts.forEach((post) => { post.likes = []; post.comments = []; });
  }
}

async function loadFeed() {
  const version = viewVersion;
  const feed = $('#feed');
  window.clearTimeout?.(expiryTimer);
  feed.textContent = 'Hämtar inlägg ...';
  const { data, error } = await supabase.from('posts').select('*').order('created_at', { ascending: false }).limit(100);
  if (version !== viewVersion || !currentUser) return;
  if (error) {
    feed.textContent = ['42703', 'PGRST204'].includes(error.code) ? 'Databasen behöver uppdateras för textformatering. Följ instruktionerna i README.' : 'Det gick inte att hämta inläggen. Kontrollera anslutningen och försök igen.';
    return;
  }
  const posts = await Promise.all(data.map(async (post) => {
    if (post.has_snap_image) {
      const { data: image } = await supabase.rpc('hmt_snap_image', { target_id: post.id });
      return { ...post, image_url: image };
    }
    if (!post.image_path) return post;
    const { data: image } = await supabase.storage.from('post-images').createSignedUrl(post.image_path, 3600);
    return { ...post, image_url: image?.signedUrl };
  }));
  await loadPostSocial(posts);
  if (version !== viewVersion || !currentUser) return;
  feed.replaceChildren();
  posts.forEach((post) => {
    if (!post.expires_at || Date.parse(post.expires_at) > Date.now()) feed.append(renderPost(post));
  });
  updateFeedSummary();
  checkExpiration();
}

async function setSession(session) {
  if (currentUser && session?.user?.id === currentUser.id && !feedView.hidden) {
    currentUser = session.user;
    return;
  }
  viewVersion++;
  currentUser = session?.user;
  reelsPage?.setContext(supabase, currentUser);
  if (!currentUser) {
    activePage = 'feed';
    calendarPage.setContext(supabase, null);
    filmsPage.setContext(supabase, null);
    showPage('feed');
    window.clearTimeout?.(expiryTimer);
    snapOption.checked = false;
    $('#feed').replaceChildren();
    $('#post-count').textContent = '';
    showError($('#feed-notice'), '');
    composerEditor.setContent('');
    resetImage();
    showView('login');
    stopNotificationMonitoring();
    return;
  }
  calendarPage.setContext(supabase, currentUser);
  filmsPage.setContext(supabase, currentUser);
  const name = displayName(currentUser);
  $('#account-name').textContent = name;
  $('#composer-avatar').textContent = name.charAt(0).toLocaleUpperCase('sv-SE');
  showView('feed');
  await loadFeed();
  await loadPersonalNotifications();
  startNotificationMonitoring();
}

async function initialize() {
  if (!config?.supabaseUrl || !config?.supabaseAnonKey) return showView('setup');
  if (!window.supabase) {
    showView('login');
    showError($('#login-error'), 'Kunde inte ladda inloggningen. Kontrollera internetanslutningen och ladda om sidan.');
    $('#login-form button').disabled = true;
    return;
  }
  try {
    supabase = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
    supabase.auth.onAuthStateChange((_event, session) => {
      // Undvik att anropa Supabase inifrån auth-callbacken.
      setTimeout(() => setSession(session), 0);
    });
  } catch {
    showView('login');
    showError($('#login-error'), 'Det gick inte att ansluta. Kontrollera inställningarna och ladda om sidan.');
  }
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  showError($('#login-error'), '');
  try {
    const { error } = await supabase.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#password').value });
    if (error) showError($('#login-error'), 'Det gick inte att logga in. Kontrollera e-post och lösenord.');
    else $('#password').value = '';
  } catch {
    showError($('#login-error'), 'Det gick inte att ansluta. Försök igen.');
  } finally { button.disabled = false; }
});

$('#logout').addEventListener('click', async () => {
  const { error } = await supabase.auth.signOut();
  if (error) alert('Det gick inte att logga ut. Försök igen.');
});

imageInput.addEventListener('change', () => {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  const file = imageInput.files[0];
  if (!file) return resetImage();
  if (!validImage(file)) {
    resetImage();
    showError($('#post-error'), 'Välj en JPG, PNG, WebP eller GIF som är högst 5 MB.');
    return;
  }
  showError($('#post-error'), '');
  previewUrl = URL.createObjectURL(file);
  $('#image-preview').src = previewUrl;
  $('#image-preview-wrap').hidden = false;
});
$('#remove-image').addEventListener('click', resetImage);

$('#post-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const { text: content, spans } = composerEditor.getContent();
  const file = imageInput.files[0];
  const button = event.currentTarget.querySelector('button[type="submit"]');
  showError($('#post-error'), '');
  if (document.querySelector('.post-edit-form:not([hidden])')) return showError($('#post-error'), 'Spara eller avbryt redigeringen innan du publicerar ett nytt inlägg.');
  if (!content.trim() && !file) return showError($('#post-error'), 'Skriv något eller välj en bild först.');
  if (Array.from(content).length > 2000) return showError($('#post-error'), 'Inlägget är för långt. Texten får vara högst 2 000 tecken.');
  if (!currentUser) return showError($('#post-error'), 'Logga in igen för att publicera.');
  if (publishing) return;
  const temporary = snapOption.checked;
  snapOption.disabled = true;
  publishing = true;
  button.disabled = true;
  composerEditor.setDisabled(true);
  imageInput.disabled = true;
  $('#remove-image').disabled = true;
  let imagePath;
  let published = false;
  let insertStarted = false;
  try {
    if (temporary) {
      await saveSnap(content, spans, file);
    } else {
      if (file) {
        imagePath = `${currentUser.id}/${crypto.randomUUID()}.${imageExtensions[file.type]}`;
        const { error } = await supabase.storage.from('post-images').upload(imagePath, file, { contentType: file.type });
        if (error) throw error;
      }
      insertStarted = true;
      const { error } = await supabase.from('posts').insert({ content, format_spans: spans, image_path: imagePath || null });
      if (error) throw error;
    }
    snapOption.checked = false;
    published = true;
    composerEditor.setContent('');
    resetImage();
    await loadFeed();
  } catch (error) {
    if (temporary && !published) {
      showError($('#post-error'), error?.code === 'PGRST202'
        ? 'Snapchat-poster är inte aktiverade ännu. Kör supabase-snapchat.sql i Supabase.'
        : 'Kunde inte bekräfta Snapchat-posten. Ladda om flödet innan du försöker igen.');
      return;
    }
    if (imagePath && !insertStarted) await removeStoredImage(imagePath);
    showError($('#post-error'), published ? 'Inlägget publicerades, men flödet kunde inte laddas om.' : 'Publiceringen kunde inte bekräftas. Ladda om sidan och kontrollera flödet innan du försöker igen.');
  } finally {
    snapOption.disabled = false;
    publishing = false;
    button.disabled = false;
    composerEditor.setDisabled(false);
    imageInput.disabled = false;
    $('#remove-image').disabled = false;
  }
});

async function loadPersonalNotifications() {
  if (!supabase || !currentUser) return;
  try {
    const [postResult, calendarResult] = await Promise.all([
      supabase.from('post_notifications').select('id, actor_name, post_id, comment_id, type, read_at, created_at').eq('recipient_id', currentUser.id).order('created_at', { ascending: false }).limit(30),
      supabase.from('calendar_notifications').select('id, actor_name, event_id, event_title, type, read_at, created_at').eq('recipient_id', currentUser.id).order('created_at', { ascending: false }).limit(30)
    ]);
    const notifications = [];
    if (!postResult.error) (postResult.data || []).forEach((item) => notifications.push({ ...item, kind: 'post' }));
    if (!calendarResult.error) (calendarResult.data || []).forEach((item) => notifications.push({ ...item, kind: 'calendar' }));
    notifications.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const unreadCount = notifications.filter((item) => !item.read_at).length;
    const badge = $('#notification-badge');
    badge.textContent = String(unreadCount);
    badge.hidden = unreadCount === 0;
    const list = $('#notification-list');
    list.replaceChildren();
    if (!notifications.length) {
      const empty = document.createElement('p');
      empty.className = 'notification-empty';
      empty.textContent = 'Inga notiser ännu.';
      list.append(empty);
      return;
    }
    notifications.forEach((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `notification-item${item.read_at ? '' : ' is-unread'}`;
      const icon = document.createElement('span');
      icon.textContent = item.kind === 'calendar' ? (item.type === 'invitation' ? '📅' : '✓') : (item.type === 'like' ? '♥' : '💬');
      const body = document.createElement('div');
      const title = document.createElement('strong');
      if (item.kind === 'calendar') {
        title.textContent = item.type === 'invitation'
          ? `${item.actor_name} bjöd in dig till ${item.event_title}`
          : `${item.actor_name} svarade på ${item.event_title}`;
      } else {
        title.textContent = item.type === 'like' ? `${item.actor_name} hjärtmarkerade ditt inlägg` : `${item.actor_name} kommenterade ditt inlägg`;
      }
      const time = document.createElement('time');
      time.textContent = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.created_at));
      body.append(title, time);
      button.append(icon, body);
      button.addEventListener('click', async () => {
        const table = item.kind === 'calendar' ? 'calendar_notifications' : 'post_notifications';
        await supabase.from(table).update({ read_at: new Date().toISOString() }).eq('id', item.id).eq('recipient_id', currentUser.id);
        $('#notification-panel').hidden = true;
        $('#notification-button').setAttribute('aria-expanded', 'false');
        if (item.kind === 'calendar') {
          await showPage('calendar', item.event_id);
        } else {
          showPage('feed');
          await loadFeed();
          const postCard = [...document.querySelectorAll('.post-card')].find((card) => card.dataset && card.dataset.postId === String(item.post_id));
          if (postCard) {
            postCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
            postCard.classList.add('post-highlight');
            setTimeout(() => postCard.classList.remove('post-highlight'), 1800);
          }
        }
        loadPersonalNotifications();
      });
      list.append(button);
    });
  } catch {
    // Sociala tabeller är ännu inte aktiverade eller kunde inte läsas.
  }
}

async function markAllNotificationsRead() {
  if (!supabase || !currentUser) return;
  await Promise.all([
    supabase.from('post_notifications').update({ read_at: new Date().toISOString() }).eq('recipient_id', currentUser.id).is('read_at', null),
    supabase.from('calendar_notifications').update({ read_at: new Date().toISOString() }).eq('recipient_id', currentUser.id).is('read_at', null)
  ]);
  $('#notification-badge').hidden = true;
  document.querySelectorAll('.notification-item').forEach((item) => item.classList.remove('is-unread'));
}

$('#notification-button').addEventListener('click', () => {
  const panel = $('#notification-panel');
  panel.hidden = !panel.hidden;
  $('#notification-button').setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
  if (!panel.hidden) loadPersonalNotifications();
});
$('#notification-mark-all').addEventListener('click', markAllNotificationsRead);

if (typeof document.addEventListener === 'function') document.addEventListener('click', (event) => {
  if (event.target.closest && !event.target.closest('.notification-wrap')) {
    $('#notification-panel').hidden = true;
    $('#notification-button').setAttribute('aria-expanded', 'false');
  }
});

function setPageNotice(page, visible) {
  document.querySelectorAll(`[data-notice-for="${page}"]`).forEach((badge) => {
    badge.hidden = !visible;
  });
}

function clearPageNotice(page) { setPageNotice(page, false); }

function notificationKey(page) { return `hmt-notice-baseline:${currentUser?.id || 'guest'}:${page}`; }
function getNotificationBaseline(page) { return localStorage.getItem(notificationKey(page)) || ''; }
function setNotificationBaseline(page, value) { if (value) localStorage.setItem(notificationKey(page), value); }

async function checkForNewItems(page, table, authorField) {
  if (!supabase || !currentUser) return;
  try {
    const { data, error } = await supabase.from(table).select(`created_at, ${authorField}`).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error || !data?.created_at) return;
    const baseline = getNotificationBaseline(page);
    if (!baseline) { setNotificationBaseline(page, data.created_at); return; }
    if (new Date(data.created_at).getTime() > new Date(baseline).getTime()) {
      setNotificationBaseline(page, data.created_at);
      if (data[authorField] !== currentUser.id && activePage !== page) setPageNotice(page, true);
    }
  } catch {}
}

async function seedNotificationBaselines() {
  await Promise.all([
    checkForNewItems('feed', 'posts', 'author_id'),
    checkForNewItems('calendar', 'calendar_events', 'created_by'),
    checkForNewItems('films', 'film_reviews', 'author_id'),
    checkForNewItems('reels', 'reels', 'author_id')
  ]);
}

function handleRealtimeInsert(page, table, authorField, payload) {
  const row = payload.new;
  if (!row || row[authorField] === currentUser?.id) return;
  if (activePage !== page) setPageNotice(page, true);
  if (row.created_at) setNotificationBaseline(page, row.created_at);
}

function startNotificationMonitoring() {
  if (!supabase || !currentUser) return;
  if (realtimeChannel) return;
  seedNotificationBaselines();
  if (typeof supabase.channel === 'function') {
    realtimeChannel = supabase.channel('hmt-content-notices');
    realtimeChannel
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'posts' }, (payload) => handleRealtimeInsert('feed', 'posts', 'author_id', payload))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'calendar_events' }, (payload) => handleRealtimeInsert('calendar', 'calendar_events', 'created_by', payload))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'film_reviews' }, (payload) => handleRealtimeInsert('films', 'film_reviews', 'author_id', payload))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'post_notifications', filter: `recipient_id=eq.${currentUser.id}` }, () => loadPersonalNotifications())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'calendar_notifications', filter: `recipient_id=eq.${currentUser.id}` }, () => loadPersonalNotifications())
      .subscribe();
  }
  if (typeof clearInterval === 'function') clearInterval(notificationTimer);
  if (typeof setInterval === 'function') {
    notificationTimer = setInterval(() => {
      checkForNewItems('feed', 'posts', 'author_id');
      checkForNewItems('calendar', 'calendar_events', 'created_by');
      calendarPage.loadUpcoming();
      checkForNewItems('reels', 'reels', 'author_id');
      checkForNewItems('films', 'film_reviews', 'author_id');
      loadPersonalNotifications();
    }, 30000);
  }
}

function stopNotificationMonitoring() {
  if (typeof clearInterval === 'function') clearInterval(notificationTimer);
  notificationTimer = undefined;
  if (realtimeChannel) {
    if (typeof supabase.removeChannel === 'function') supabase.removeChannel(realtimeChannel);
    realtimeChannel = undefined;
  }
  ['feed', 'calendar', 'films', 'reels'].forEach(clearPageNotice);
}
initialize();
})();