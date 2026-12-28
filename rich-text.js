(() => {
  let activeEditor;
  let listening = false;

  function addRun(runs, text, style = 0) {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && last[1] === style) last[0] += text;
    else runs.push([text, style]);
  }

  function decode(content, spans) {
    if (!Array.isArray(spans)) return [[content, 0]];
    const runs = [];
    let position = 0;
    for (const span of spans) {
      if (!Array.isArray(span) || span.length !== 3 || !span.every(Number.isInteger)) return [[content, 0]];
      const [start, end, style] = span;
      if (start < position || end <= start || end > content.length || style < 1 || style > 3) return [[content, 0]];
      addRun(runs, content.slice(position, start), 0);
      addRun(runs, content.slice(start, end), style);
      position = end;
    }
    addRun(runs, content.slice(position), 0);
    return runs;
  }

  function encode(runs) {
    const normalized = [];
    for (const [text, style] of runs) addRun(normalized, text, style);
    let text = '';
    const spans = [];
    for (const [part, style] of normalized) {
      const start = text.length;
      text += part;
      if (style) spans.push([start, text.length, style]);
    }
    return { text, spans };
  }

  function readRuns(editor) {
    const runs = [];
    const endsWithNewline = () => runs.length && runs[runs.length - 1][0].endsWith('\n');
    const isBlock = (node) => node.nodeType === 1 && (node.tagName === 'DIV' || node.tagName === 'P');
    function walk(node, style) {
      if (node.nodeType === 3) return addRun(runs, node.nodeValue, style);
      if (node.nodeType !== 1) return;
      if (node.tagName === 'BR') return addRun(runs, '\n', style);
      const block = isBlock(node);
      if (block && ((node.previousSibling && isBlock(node.previousSibling)) || (runs.length && !endsWithNewline()))) addRun(runs, '\n');
      const emptyBlock = block && node.childNodes.length === 1 && node.childNodes[0].nodeType === 1 && node.childNodes[0].tagName === 'BR';
      const weight = node.style?.fontWeight || '';
      const italic = node.style?.fontStyle || '';
      let nextStyle = style;
      if (node.tagName === 'B' || node.tagName === 'STRONG' || weight === 'bold' || Number(weight) >= 600) nextStyle |= 1;
      if (weight === 'normal' || (weight && Number(weight) > 0 && Number(weight) < 600)) nextStyle &= ~1;
      if (node.tagName === 'I' || node.tagName === 'EM' || italic === 'italic' || italic === 'oblique') nextStyle |= 2;
      if (italic === 'normal') nextStyle &= ~2;
      if (!emptyBlock) for (const child of node.childNodes) walk(child, nextStyle);
      if (block && node.nextSibling && !isBlock(node.nextSibling) && !endsWithNewline()) addRun(runs, '\n');
    }
    for (const child of editor.childNodes) walk(child, 0);
    return runs;
  }

  function render(target, content, spans) {
    target.replaceChildren();
    for (const [text, style] of decode(content || '', spans)) {
      let node = document.createTextNode(text);
      if (style & 2) {
        const italic = document.createElement('em');
        italic.append(node);
        node = italic;
      }
      if (style & 1) {
        const bold = document.createElement('strong');
        bold.append(node);
        node = bold;
      }
      target.append(node);
    }
  }

  function create({ label, placeholder, className = '' }) {
    const root = document.createElement('div');
    root.className = 'rich-text';
    const toolbar = document.createElement('div');
    toolbar.className = 'format-toolbar';
    toolbar.setAttribute('role', 'group');
    toolbar.setAttribute('aria-label', 'Textformatering');
    const editor = document.createElement('div');
    editor.className = `rich-editor ${className}`.trim();
    editor.contentEditable = 'true';
    editor.setAttribute('role', 'textbox');
    editor.setAttribute('aria-multiline', 'true');
    editor.setAttribute('aria-label', label);
    editor.setAttribute('data-placeholder', placeholder);
    const controls = [];
    let savedRange;

    function rememberSelection() {
      const selection = window.getSelection();
      if (selection?.rangeCount && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode)) {
        savedRange = selection.getRangeAt(0).cloneRange();
        for (const [button, command] of controls) {
          if (command === 'removeFormat') continue;
          let selected = false;
          try { selected = document.queryCommandState(command); } catch { /* Stöds inte i alla webbläsare. */ }
          button.setAttribute('aria-pressed', String(selected));
        }
      }
    }

    if (!listening) {
      document.addEventListener('selectionchange', () => activeEditor?.rememberSelection());
      listening = true;
    }
    const instance = { rememberSelection };
    editor.addEventListener('focus', () => { activeEditor = instance; rememberSelection(); });
    editor.addEventListener('input', rememberSelection);
    editor.addEventListener('drop', (event) => event.preventDefault());
    editor.addEventListener('paste', (event) => {
      event.preventDefault();
      const text = event.clipboardData?.getData('text/plain') || '';
      if (!text) return;
      let inserted = false;
      try { inserted = document.execCommand('insertText', false, text); } catch { /* Använd vanlig textnod som reserv. */ }
      if (!inserted) {
        const selection = window.getSelection();
        const node = document.createTextNode(text);
        if (selection?.rangeCount && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode)) {
          const range = selection.getRangeAt(0);
          range.deleteContents();
          range.insertNode(node);
          range.setStartAfter(node);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        } else {
          editor.append(node);
        }
      }
    });

    for (const [command, labelText, symbol] of [['bold', 'Fetstil', 'B'], ['italic', 'Kursiv', 'I'], ['removeFormat', 'Vanlig text', 'Normal']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `format-button format-${command}`;
      button.textContent = symbol;
      button.setAttribute('aria-label', labelText);
      button.title = labelText;
      if (command !== 'removeFormat') button.setAttribute('aria-pressed', 'false');
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => {
        editor.focus();
        if (savedRange) {
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(savedRange);
        }
        document.execCommand(command, false, null);
        rememberSelection();
      });
      controls.push([button, command]);
      toolbar.append(button);
    }
    root.append(toolbar, editor);
    return {
      element: root,
      input: editor,
      getContent: () => encode(readRuns(editor)),
      setContent(content, spans) {
        savedRange = undefined;
        controls.forEach(([button, command]) => { if (command !== 'removeFormat') button.setAttribute('aria-pressed', 'false'); });
        render(editor, content, spans);
      },
      setDisabled(disabled) {
        editor.contentEditable = disabled ? 'false' : 'true';
        editor.setAttribute('aria-disabled', String(disabled));
        controls.forEach(([button]) => { button.disabled = disabled; });
      }
    };
  }

  window.HmtRichText = { create, render, decode, encode };
})();