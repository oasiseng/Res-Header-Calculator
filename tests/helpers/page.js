'use strict';
/*
 * Zero-dependency test loader for the single-file calculators (no npm install; tested with Node 22).
 *
 * It reads the HTML file, builds a minimal stand-in for the browser DOM from the ids, inputs and
 * selects found in the markup (so the page starts with its real default values), and runs the
 * page's own inline <script> blocks unmodified inside a node:vm context. Tests then set input
 * values, call the page's own functions and read what the page rendered.
 *
 * Nothing is fetched: external <script src> tags are ignored and fetch() is replaced by a
 * recorder that rejects, so running the tests cannot touch the network (the wall calculator
 * would otherwise call a public usage counter).
 */
const fs = require('node:fs');
const vm = require('node:vm');

function inlineScripts(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (/\bsrc\s*=/i.test(m[1])) continue;                 // external library, not loaded
    if (/application\/ld\+json/i.test(m[1])) continue;     // metadata, not code
    out.push(m[2]);
  }
  return out;
}

class FakeElement {
  constructor(id, tag) {
    this.id = id || '';
    this.tagName = (tag || 'div').toUpperCase();
    this.value = '';
    this.checked = false;
    this.textContent = '';
    this.className = '';
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.options = [];
    this._html = '';
    this._classes = new Set();
    this._listeners = {};
    const self = this;
    this.classList = {
      add() { for (const c of arguments) self._classes.add(c); },
      remove() { for (const c of arguments) self._classes.delete(c); },
      toggle(c, force) {
        const on = force === undefined ? !self._classes.has(c) : !!force;
        if (on) self._classes.add(c); else self._classes.delete(c);
        return on;
      },
      contains(c) { return self._classes.has(c); }
    };
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) {
    this._html = String(v);
    if (this._html === '') { this.children = []; this.options = []; }
  }
  appendChild(child) {
    this.children.push(child);
    this.options.push(child);
    // <select> semantics: first option is selected unless a later one carries `selected`
    if (this.children.length === 1 || child.selected) this.value = String(child.value);
    return child;
  }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  click() { (this._listeners.click || []).forEach(fn => fn.call(this, { type: 'click' })); }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  setAttribute() {}
  getAttribute() { return null; }
  get offsetWidth() { return 0; }
}

function attr(tag, name) {
  const m = new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"', 'i').exec(tag);
  return m ? m[1] : null;
}

/**
 * Load a calculator page.
 * @param {string} htmlPath
 * @param {{recordPdf?: boolean}} [opts]  recordPdf: provide a stand-in jsPDF that records every text() call
 */
function loadPage(htmlPath, opts) {
  opts = opts || {};
  const html = fs.readFileSync(htmlPath, 'utf8');
  const els = new Map();
  const log = { alerts: [], fetches: [], pdfText: [], pdfSaved: null };

  // every id in the markup exists; anything else is null, exactly as in a browser
  const idRe = /<([a-zA-Z][a-zA-Z0-9]*)\b[^>]*\bid\s*=\s*"([^"]+)"[^>]*>/g;
  let m;
  while ((m = idRe.exec(html))) if (!els.has(m[2])) els.set(m[2], new FakeElement(m[2], m[1]));

  // initial values of inputs
  const inRe = /<input\b[^>]*>/gi;
  while ((m = inRe.exec(html))) {
    const id = attr(m[0], 'id');
    if (!id || !els.has(id)) continue;
    const el = els.get(id);
    el.type = attr(m[0], 'type') || 'text';
    const v = attr(m[0], 'value');
    if (v !== null) el.value = v;
    if (/\bchecked\b/i.test(m[0])) el.checked = true;
  }
  // initial values of selects (selected option, else the first)
  const selRe = /<select\b[^>]*>([\s\S]*?)<\/select>/gi;
  while ((m = selRe.exec(html))) {
    const id = attr(m[0].slice(0, m[0].indexOf('>') + 1), 'id');
    if (!id || !els.has(id)) continue;
    const el = els.get(id);
    const optRe = /<option\b([^>]*)>/gi;
    let o, first = null, chosen = null;
    while ((o = optRe.exec(m[1]))) {
      const val = attr(o[0], 'value');
      if (val === null) continue;
      el.options.push({ value: val });
      if (first === null) first = val;
      if (/\bselected\b/i.test(o[1])) chosen = val;
    }
    if (first !== null) el.value = chosen !== null ? chosen : first;
  }

  // the header calculator's mode toggle (two buttons, one carries class "active")
  const modeButtons = [];
  const btnRe = /<button\b[^>]*data-mode\s*=\s*"([^"]+)"[^>]*>/gi;
  while ((m = btnRe.exec(html))) {
    const b = new FakeElement('', 'button');
    b.dataset.mode = m[1];
    if (/class\s*=\s*"[^"]*\bactive\b/i.test(m[0])) b.classList.add('active');
    modeButtons.push(b);
  }

  const document = {
    getElementById: id => (els.has(id) ? els.get(id) : null),
    createElement: tag => new FakeElement('', tag),
    querySelectorAll: sel => (/#modeToggle\s+button/.test(sel) ? modeButtons : []),
    querySelector: sel => (/#modeToggle\s+button\.active/.test(sel)
      ? (modeButtons.find(b => b.classList.contains('active')) || null) : null),
    head: new FakeElement('', 'head'),
    body: new FakeElement('', 'body')
  };

  const sandbox = {
    document,
    console,
    URLSearchParams,
    alert: msg => { log.alerts.push(String(msg)); },
    fetch: url => { log.fetches.push(String(url)); return Promise.reject(new Error('network disabled in tests')); },
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    history: { replaceState() {} },
    location: { search: '', pathname: '/index.html', href: 'https://test.invalid/index.html', origin: 'https://test.invalid' },
    requestAnimationFrame() { return 0; },
    setTimeout() { return 0; },
    clearTimeout() {}
  };
  sandbox.window = sandbox;
  if (opts.recordPdf) {
    const noop = () => {};
    class RecordingDoc {
      constructor() { return new Proxy(this, { get: (t, k) => (k in t ? t[k] : noop) }); }
      text(s) { log.pdfText.push(String(s)); }
      save(name) { log.pdfSaved = name; }
    }
    sandbox.jspdf = { jsPDF: RecordingDoc };
  }

  const context = vm.createContext(sandbox);
  inlineScripts(html).forEach((code, i) => vm.runInContext(code, context, { filename: htmlPath + '#script' + i }));

  return {
    log,
    /** evaluate an expression in the page (sees the page's const/let/function declarations) */
    run: expr => vm.runInContext(expr, context),
    el: id => document.getElementById(id),
    has: id => els.has(id),
    /** set an input/select value (or a checkbox when given a boolean) */
    set(id, v) {
      const el = document.getElementById(id);
      if (!el) throw new Error('no element #' + id + ' in ' + htmlPath);
      if (typeof v === 'boolean') el.checked = v; else el.value = String(v);
    },
    setAll(obj) { for (const k of Object.keys(obj)) this.set(k, obj[k]); },
    text: id => { const el = document.getElementById(id); return el ? String(el.textContent) : null; },
    /** rendered HTML of an element with tags stripped */
    plain: id => {
      const el = document.getElementById(id);
      return el ? el.innerHTML.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim() : null;
    }
  };
}

module.exports = { loadPage };
