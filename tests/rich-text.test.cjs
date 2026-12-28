const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Node {
  constructor(tag, value = '') {
    this.nodeType = tag === '#text' ? 3 : 1;
    this.tagName = tag.toUpperCase();
    this.nodeValue = this.nodeType === 3 ? value : null;
    this.childNodes = [];
    this.style = {};
    this.listeners = {};
    this.attributes = {};
  }
  append(...nodes) { nodes.forEach((node) => { node.parent = this; this.childNodes.push(node); }); }
  replaceChildren(...nodes) { this.childNodes = []; this.append(...nodes); }
  get nextSibling() { if (!this.parent) return null; const nodes = this.parent.childNodes; return nodes[nodes.indexOf(this) + 1] || null; }
  get previousSibling() { if (!this.parent) return null; const nodes = this.parent.childNodes; return nodes[nodes.indexOf(this) - 1] || null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  contains(node) { return this === node || this.childNodes.some((child) => child.contains(node)); }
  focus() { this.listeners.focus?.(); }
  fire(name, event = {}) { return this.listeners[name]?.(event); }
}

function setup() {
  const commands = [];
  const selection = {
    rangeCount: 0,
    removeAllRanges() {},
    addRange(range) { this.lastRange = range; },
    getRangeAt() { return { cloneRange() { return { saved: true }; } }; }
  };
  const document = {
    listeners: {},
    createElement: (tag) => new Node(tag),
    createTextNode: (text) => new Node('#text', text),
    addEventListener(name, callback) { this.listeners[name] = callback; },
    execCommand(command, _ui, value) { commands.push([command, value]); return true; },
    queryCommandState: () => false
  };
  const context = { document, window: { getSelection: () => selection } };
  const source = fs.readFileSync(path.join(__dirname, '..', 'rich-text.js'), 'utf8');
  vm.runInNewContext(source, context);
  return { rich: context.window.HmtRichText, document, selection, commands };
}

const value = (obj) => JSON.parse(JSON.stringify(obj));

test('gammal text bevaras och vanlig text lagras utan märkning', () => {
  const { rich } = setup();
  assert.deepEqual(value(rich.decode('En gammal <b>text</b>', [])), [['En gammal <b>text</b>', 0]]);
  assert.deepEqual(value(rich.encode([[' Hej ', 0]])), { text: ' Hej ', spans: [] });
});

test('fetstil, kursiv och kombinerad text bevaras', () => {
  const { rich } = setup();
  const runs = [['Vanlig ', 0], ['fet', 1], [' och ', 0], ['kursiv', 2], [' båda', 3]];
  const saved = rich.encode(runs);
  assert.equal(saved.text, 'Vanlig fet och kursiv båda');
  assert.deepEqual(value(rich.decode(saved.text, saved.spans)), runs);
});

test('felaktig formateringsdata visas som vanlig text', () => {
  const { rich } = setup();
  assert.deepEqual(value(rich.decode('text', [[0, 4, 99]])), [['text', 0]]);
  assert.deepEqual(value(rich.decode('HMT-RICH-1-8c037f9e::[["text",1]]', [])), [['HMT-RICH-1-8c037f9e::[["text",1]]', 0]]);
});

test('formatering kan användas med ett helt 2 000 tecken långt inlägg', () => {
  const { rich } = setup();
  const saved = rich.encode([['a'.repeat(1999), 0], ['b', 1]]);
  assert.equal(saved.text.length, 2000);
  assert.deepEqual(value(saved.spans), [[1999, 2000, 1]]);
  assert.deepEqual(value(rich.decode(saved.text, saved.spans)), [['a'.repeat(1999), 0], ['b', 1]]);
});

test('emoji och vanliga bokstäver behåller rätt formatering', () => {
  const { rich } = setup();
  const saved = rich.encode([['Hej 😀 ', 0], ['världen 🌍', 1]]);
  assert.deepEqual(value(rich.decode(saved.text, saved.spans)), [['Hej 😀 ', 0], ['världen 🌍', 1]]);
});

test('inlägg renderas som textnoder och kan inte skapa egna HTML-element', () => {
  const { rich, document } = setup();
  const target = document.createElement('div');
  const saved = rich.encode([['<img src=x onerror=alert(1)>', 1], ['<script>x</script>', 2]]);
  rich.render(target, saved.text, saved.spans);
  assert.equal(target.childNodes[0].tagName, 'STRONG');
  assert.equal(target.childNodes[0].childNodes[0].nodeType, 3);
  assert.equal(target.childNodes[0].childNodes[0].nodeValue, '<img src=x onerror=alert(1)>');
  assert.equal(target.childNodes[1].tagName, 'EM');
  assert.equal(target.childNodes[1].childNodes[0].nodeValue, '<script>x</script>');
});

test('redigeraren läser stycken och markerad text med radbrytningar', () => {
  const { rich, document } = setup();
  const editor = rich.create({ label: 'Text', placeholder: 'Skriv' });
  const first = document.createElement('div');
  first.append(document.createTextNode('Hej '));
  const bold = document.createElement('b');
  bold.append(document.createTextNode('världen'));
  first.append(bold);
  const second = document.createElement('div');
  const italic = document.createElement('i');
  italic.append(document.createTextNode('Nästa rad'));
  second.append(italic);
  editor.input.append(first, second);
  const saved = editor.getContent();
  assert.equal(saved.text, 'Hej världen\nNästa rad');
  assert.deepEqual(value(rich.decode(saved.text, saved.spans)), [['Hej ', 0], ['världen', 1], ['\n', 0], ['Nästa rad', 2]]);
});

test('knapparna använder markeringen för fetstil, kursiv och vanlig text', () => {
  const { rich, selection, commands, document } = setup();
  const editor = rich.create({ label: 'Text', placeholder: 'Skriv' });
  const text = document.createTextNode('ord');
  editor.input.append(text);
  editor.input.focus();
  selection.rangeCount = 1;
  selection.anchorNode = text;
  selection.focusNode = text;
  document.listeners.selectionchange();
  const toolbar = editor.element.childNodes[0];
  toolbar.childNodes.forEach((button) => button.fire('click'));
  assert.deepEqual(commands.map((entry) => entry[0]), ['bold', 'italic', 'removeFormat']);
  assert.equal(selection.lastRange.saved, true);
});

test('inklistring använder bara vanlig text även när webbläsarens kommando saknas', () => {
  const { rich, document } = setup();
  document.execCommand = () => false;
  const editor = rich.create({ label: 'Text', placeholder: 'Skriv' });
  let prevented = false;
  editor.input.fire('paste', {
    preventDefault() { prevented = true; },
    clipboardData: { getData(type) { assert.equal(type, 'text/plain'); return '<img src=x>'; } }
  });
  assert.equal(prevented, true);
  assert.equal(editor.input.childNodes[0].nodeType, 3);
  assert.equal(editor.getContent().text, '<img src=x>');
});

test('vanlig text inuti fet och kursiv text återställs korrekt', () => {
  const { rich, document } = setup();
  const editor = rich.create({ label: 'Text', placeholder: 'Skriv' });
  const bold = document.createElement('b');
  const italic = document.createElement('i');
  italic.append(document.createTextNode('Fet och kursiv '));
  const normal = document.createElement('span');
  normal.style.fontWeight = 'normal';
  normal.style.fontStyle = 'normal';
  normal.append(document.createTextNode('vanlig'));
  italic.append(normal);
  bold.append(italic);
  editor.input.append(bold);
  const saved = editor.getContent();
  assert.deepEqual(value(rich.decode(saved.text, saved.spans)), [['Fet och kursiv ', 3], ['vanlig', 0]]);
});

test('tomma stycken ger rätt antal radbrytningar', () => {
  const { rich, document } = setup();
  const editor = rich.create({ label: 'Text', placeholder: 'Skriv' });
  editor.input.append(document.createTextNode('Hej'));
  const empty = document.createElement('div');
  empty.append(document.createElement('br'));
  editor.input.append(empty);
  assert.equal(editor.getContent().text, 'Hej\n');
  const next = document.createElement('div');
  next.append(document.createTextNode('Nästa'));
  editor.input.append(next);
  assert.equal(editor.getContent().text, 'Hej\n\nNästa');
  editor.input.replaceChildren(empty, next);
  assert.equal(editor.getContent().text, '\nNästa');
});