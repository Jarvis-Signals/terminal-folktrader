// Sintaks warna teks trading: [color=bullish|bearish|netral]...[/color]
// Sumber tunggal untuk Admin & User (Buat/Edit Mapping + Tambah Update).
// Aman dari XSS: hanya 3 preset tervalidasi via Map, tanpa CSS/hex bebas & tanpa innerHTML.

export const TRADING_TEXT_COLORS = Object.freeze([
  Object.freeze({
    key: 'bull',
    tag: 'bullish',
    label: 'Hijau / Bullish',
    shortLabel: 'Bullish',
    className: 'mi-tc mi-tc--bull',
    aliases: Object.freeze(['bullish', 'bull', 'hijau', 'green'])
  }),
  Object.freeze({
    key: 'bear',
    tag: 'bearish',
    label: 'Merah / Bearish',
    shortLabel: 'Bearish',
    className: 'mi-tc mi-tc--bear',
    aliases: Object.freeze(['bearish', 'bear', 'merah', 'red'])
  }),
  Object.freeze({
    key: 'neut',
    tag: 'netral',
    label: 'Kuning / Netral',
    shortLabel: 'Netral',
    className: 'mi-tc mi-tc--neut',
    aliases: Object.freeze(['netral', 'neutral', 'kuning', 'yellow', 'amber'])
  })
]);

const COLOR_ALIAS_MAP = new Map();
const COLOR_KEY_MAP = new Map();
for (const preset of TRADING_TEXT_COLORS) {
  COLOR_KEY_MAP.set(preset.key, preset);
  for (const alias of preset.aliases) {
    COLOR_ALIAS_MAP.set(alias, preset);
  }
}

const COLOR_TAG_RE = /\[color=([^\[\]\r\n]{1,32})\]|\[\/color\]/gi;
const INLINE_CODE_RE = /`[^`\r\n]+`/g;
const SENTINEL_OPEN_RE = /\u0001C(bull|bear|neut)\u0001/g;
const SENTINEL_CLOSE_RE = /\u0001\/C\u0001/g;
const SENTINEL_ANY_RE = /\u0001C(?:bull|bear|neut)\u0001|\u0001\/C\u0001/g;
const SURROUND_OPEN_RE = /\[color=([^\[\]\r\n]{1,32})\]$/i;
const SURROUND_CLOSE_RE = /^\[\/color\]/i;

export function resolveTradingColor(rawName) {
  const key = String(rawName || '').trim().toLowerCase();
  if (!key) return null;
  return COLOR_ALIAS_MAP.get(key) || null;
}

function collectInlineCodeRanges(text) {
  const ranges = [];
  INLINE_CODE_RE.lastIndex = 0;
  let m;
  while ((m = INLINE_CODE_RE.exec(text)) !== null) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

function isInsideRanges(pos, ranges) {
  for (let i = 0; i < ranges.length; i++) {
    if (pos >= ranges[i][0] && pos < ranges[i][1]) return true;
  }
  return false;
}

// Temukan pasangan tag [color=...]...[/color] yang seimbang (LIFO stack).
// Tag warna tidak dikenal tetap didorong ke stack dengan color=null agar tidak mencuri [/color] milik tag luar.
export function findColorTagPairs(rawText, { ignoreInlineCode = false } = {}) {
  const text = String(rawText ?? '');
  if (!text || !text.includes('[')) return [];

  const codeRanges = ignoreInlineCode ? collectInlineCodeRanges(text) : [];
  const stack = [];
  const pairs = [];

  COLOR_TAG_RE.lastIndex = 0;
  let m;
  while ((m = COLOR_TAG_RE.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (codeRanges.length && isInsideRanges(start, codeRanges)) continue;

    if (m[1] !== undefined) {
      stack.push({ openStart: start, openEnd: end, color: resolveTradingColor(m[1]) });
    } else if (stack.length > 0) {
      const top = stack.pop();
      if (top.color) {
        pairs.push({
          openStart: top.openStart,
          openEnd: top.openEnd,
          closeStart: start,
          closeEnd: end,
          color: top.color
        });
      }
    }
  }

  pairs.sort((a, b) => a.openStart - b.openStart);
  return pairs;
}

// Hapus tag [color=...] valid beserta pasangannya (untuk excerpt kartu, share, pencarian).
export function stripColorTags(rawText, opts = {}) {
  const text = String(rawText ?? '');
  const pairs = findColorTagPairs(text, opts);
  if (!pairs.length) return text;

  const drops = [];
  for (const p of pairs) {
    drops.push([p.openStart, p.openEnd], [p.closeStart, p.closeEnd]);
  }
  drops.sort((a, b) => a[0] - b[0]);

  let out = '';
  let cursor = 0;
  for (const [s, e] of drops) {
    if (s > cursor) out += text.slice(cursor, s);
    if (e > cursor) cursor = e;
  }
  return out + text.slice(cursor);
}

// Ganti tag valid dengan sentinel kontrol \u0001C<key>\u0001 ... \u0001/C\u0001
// lalu seimbangkan di tiap baris agar HTML multi-baris tetap valid (paragraph/list/blockquote).
export function tokenizeColorLines(escapedText) {
  const clean = String(escapedText ?? '').replace(/[\u0000\u0001]/g, '');
  const pairs = findColorTagPairs(clean, { ignoreInlineCode: true });
  let marked = clean;

  if (pairs.length) {
    const edits = [];
    for (const p of pairs) {
      edits.push({ start: p.openStart, end: p.openEnd, text: `\u0001C${p.color.key}\u0001` });
      edits.push({ start: p.closeStart, end: p.closeEnd, text: '\u0001/C\u0001' });
    }
    edits.sort((a, b) => a.start - b.start);

    let buf = '';
    let cursor = 0;
    for (const ed of edits) {
      if (ed.start > cursor) buf += clean.slice(cursor, ed.start);
      buf += ed.text;
      cursor = ed.end;
    }
    marked = buf + clean.slice(cursor);
  }

  const rawLines = marked.split(/\r?\n/);
  const activeColors = [];
  const outLines = [];

  for (const rawLine of rawLines) {
    const prefix = activeColors.map((k) => `\u0001C${k}\u0001`).join('');
    SENTINEL_ANY_RE.lastIndex = 0;
    let m;
    while ((m = SENTINEL_ANY_RE.exec(rawLine)) !== null) {
      if (m[0] === '\u0001/C\u0001') {
        if (activeColors.length) activeColors.pop();
      } else {
        activeColors.push(m[0].slice(2, -1));
      }
    }
    const suffix = '\u0001/C\u0001'.repeat(activeColors.length);
    let line = prefix + rawLine + suffix;
    // Buang cangkang kosong yang terbentuk di baris kosong di dalam blok warna multi-baris
    if (!line.replace(SENTINEL_ANY_RE, '').trim()) {
      line = '';
    }
    outLines.push(line);
  }

  return outLines;
}

export function stripColorSentinels(str) {
  return String(str ?? '').replace(SENTINEL_ANY_RE, '');
}

export function restoreColorTokens(htmlStr) {
  return String(htmlStr ?? '')
    .replace(SENTINEL_OPEN_RE, (_m, key) => {
      const preset = COLOR_KEY_MAP.get(key);
      return preset ? `<span class="${preset.className}">` : '';
    })
    .replace(SENTINEL_CLOSE_RE, '</span>');
}

// Render catatan teks berwarna murni via DOM API (tanpa innerHTML, anti-XSS).
export function appendColoredText(parent, rawText) {
  const text = String(rawText ?? '');
  if (!parent || !text) return;

  const pairs = findColorTagPairs(text, { ignoreInlineCode: false });
  if (!pairs.length) {
    parent.append(document.createTextNode(text));
    return;
  }

  const pairByOpen = new Map();
  for (const p of pairs) pairByOpen.set(p.openStart, p);

  const renderRange = (target, from, to) => {
    let cursor = from;
    for (const p of pairs) {
      if (p.openStart < cursor || p.closeEnd > to) continue;
      if (!pairByOpen.has(p.openStart)) continue;
      if (p.openStart > cursor) {
        target.append(document.createTextNode(text.slice(cursor, p.openStart)));
      }
      if (p.closeStart > p.openEnd) {
        const span = document.createElement('span');
        span.className = p.color.className;
        renderRange(span, p.openEnd, p.closeStart);
        target.append(span);
      }
      cursor = p.closeEnd;
    }
    if (cursor < to) {
      target.append(document.createTextNode(text.slice(cursor, to)));
    }
  };

  renderRange(parent, 0, text.length);
}

// Sisipkan, ganti warna, atau lepas (toggle) tag [color=...] pada textarea.
export function insertColorTag(textarea, rawColor, { maxLength, onLimit } = {}) {
  const color = resolveTradingColor(rawColor);
  if (!textarea || !color || textarea.disabled || textarea.readOnly) return false;

  const limit = Number.isFinite(maxLength) && maxLength > 0
    ? maxLength
    : (textarea.maxLength > 0 ? textarea.maxLength : 0);

  const val = textarea.value;
  const start = textarea.selectionStart ?? val.length;
  const end = textarea.selectionEnd ?? val.length;
  const sel = val.slice(start, end);
  const openTag = `[color=${color.tag}]`;
  const closeTag = '[/color]';

  let replaceStart = start;
  let replaceEnd = end;
  let replacement = '';
  let nextSelStart = start;
  let nextSelEnd = end;

  // Kasus 1: seluruh seleksi berupa tepat satu pasangan tag warna utuh
  let exactPair = null;
  if (sel) {
    const selPairs = findColorTagPairs(sel, { ignoreInlineCode: false });
    exactPair = selPairs.find((p) => p.openStart === 0 && p.closeEnd === sel.length) || null;
  }

  // Kasus 2: teks yang diblok berada tepat di dalam pasangan tag [color=...]sel[/color]
  let surroundMatch = null;
  if (!exactPair && sel) {
    const before = val.slice(0, start);
    const after = val.slice(end);
    const om = before.match(SURROUND_OPEN_RE);
    const cm = after.match(SURROUND_CLOSE_RE);
    if (om && cm) {
      const outerColor = resolveTradingColor(om[1]);
      if (outerColor) {
        surroundMatch = { openLen: om[0].length, closeLen: cm[0].length, color: outerColor };
      }
    }
  }

  if (exactPair) {
    const inner = sel.slice(exactPair.openEnd, exactPair.closeStart);
    if (exactPair.color.key === color.key) {
      replacement = inner;
      nextSelStart = start;
      nextSelEnd = start + inner.length;
    } else {
      replacement = `${openTag}${inner}${closeTag}`;
      nextSelStart = start;
      nextSelEnd = start + replacement.length;
    }
  } else if (surroundMatch) {
    replaceStart = start - surroundMatch.openLen;
    replaceEnd = end + surroundMatch.closeLen;
    if (surroundMatch.color.key === color.key) {
      replacement = sel;
      nextSelStart = replaceStart;
      nextSelEnd = replaceStart + sel.length;
    } else {
      replacement = `${openTag}${sel}${closeTag}`;
      nextSelStart = replaceStart + openTag.length;
      nextSelEnd = nextSelStart + sel.length;
    }
  } else {
    const inner = sel || 'teks';
    replacement = `${openTag}${inner}${closeTag}`;
    nextSelStart = start + openTag.length;
    nextSelEnd = nextSelStart + inner.length;
  }

  const nextLen = val.length - (replaceEnd - replaceStart) + replacement.length;
  if (limit > 0 && nextLen > limit) {
    onLimit?.(limit);
    return false;
  }

  textarea.focus();
  textarea.setRangeText(replacement, replaceStart, replaceEnd, 'end');
  textarea.setSelectionRange(nextSelStart, nextSelEnd);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

// Ikat listener klik & mousedown (jaga seleksi textarea) pada toolbar statis di HTML.
export function bindColorToolbar(toolbarEl, textarea, opts = {}) {
  if (!toolbarEl || !textarea) return { setLocked: () => {} };

  toolbarEl.addEventListener('mousedown', (e) => {
    if (e.target.closest('button[data-color]')) {
      e.preventDefault();
    }
  });

  toolbarEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-color]');
    if (!btn || btn.disabled) return;
    insertColorTag(textarea, btn.dataset.color, opts);
  });

  return {
    setLocked: (locked) => {
      toolbarEl.querySelectorAll('button[data-color]').forEach((btn) => {
        btn.disabled = Boolean(locked);
      });
    }
  };
}

// Bangun toolbar 3 preset warna trading untuk form dinamis (Tambah Update).
export function createColorToolbar({ textarea, label = 'Warna:', onLimit } = {}) {
  const bar = document.createElement('div');
  bar.className = 'mi-color-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Preset warna teks trading');

  const lbl = document.createElement('span');
  lbl.className = 'mi-color-bar-label';
  lbl.textContent = label;
  bar.append(lbl);

  for (const preset of TRADING_TEXT_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `mi-color-pill is-${preset.key}`;
    btn.dataset.color = preset.tag;
    btn.title = `${preset.label} — [color=${preset.tag}]...[/color]`;
    btn.setAttribute('aria-label', `Warna teks ${preset.label}`);

    const dot = document.createElement('span');
    dot.className = 'mi-color-dot';
    dot.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.textContent = preset.label;

    btn.append(dot, text);
    bar.append(btn);
  }

  const ctrl = bindColorToolbar(bar, textarea, { onLimit });
  return { node: bar, setLocked: ctrl.setLocked };
}
