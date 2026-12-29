// 画面のひな形(index.html の #tpl)を読んで描く小さな仕組み
const TEMPLATE = document.getElementById('tpl').content;
const EVENTS = { onclick: 'onClick', onscroll: 'onScroll', onchange: 'onInput', onpointerdown: 'onPointerDown', onpointermove: 'onPointerMove', onpointerup: 'onPointerUp', onpointercancel: 'onPointerCancel', oncontextmenu: 'onContextMenu' };
const look = (scope, path) => path.trim().split('.').reduce((o, k) => (o == null ? o : o[k]), scope);
const HOLE = /\{\{([^}]+)\}\}/g;
function value(text, scope) {
  const one = text.match(/^\{\{([^}]+)\}\}$/);
  return one ? look(scope, one[1]) : text.replace(HOLE, (_, p) => look(scope, p) ?? '');
}
function nodes(list, scope) {
  return Array.from(list).flatMap((n) => {
    if (n.nodeType === 3) return /\S/.test(n.nodeValue) ? [String(value(n.nodeValue, scope) ?? '')] : [];
    if (n.nodeType !== 1) return [];
    const tag = n.localName;
    if (tag === 'sc-if') return value(n.getAttribute('value'), scope) ? nodes(n.childNodes, scope) : [];
    if (tag === 'sc-for') return (value(n.getAttribute('list'), scope) || []).flatMap((item) => nodes(n.childNodes, { ...scope, [n.getAttribute('as')]: item }));
    const props = {};
    for (const a of n.attributes) {
      if (a.name.startsWith('hint-')) continue;
      props[EVENTS[a.name] || a.name] = value(a.value, scope);
    }
    return [preact.h(tag, props, ...nodes(n.childNodes, scope))];
  });
}
const build = (tpl, scope) => nodes(tpl.childNodes, scope)[0];


const BASICS = [['W', '平地', 'Plains'], ['U', '島', 'Island'], ['B', '沼', 'Swamp'], ['R', '山', 'Mountain'], ['G', '森', 'Forest']];
const symbolUrl = (k) => 'https://svgs.scryfall.io/card-symbols/' + k + '.svg';
const VER = '0.3';
// 更新内容 (新しい順)。起動時と通知ボタンで見せる
const CHANGES = [
  ['0.3', ['PC版「MTGデータベース」の設定ファイルから、デッキの読み込みと書き込み', 'MTGアリーナ形式の書き出しと読み込み', '日本語の画像と高画質の画像の、どちらを優先するか選べる', '一覧は軽い画像を先に出して、高画質に差し替える', 'デッキのフォーマットで使えるカードだけに絞り込める', '右デッキを左側にも置ける (左利き用)', '更新内容を、起動時とベルのボタンから見られる']],
  ['0.2', ['全カードのデータと高画質の画像']]
];
const seenVer = () => { try { return localStorage.getItem('mtgdb-seen') || ''; } catch (e) { return VER; } };
// ひらがなで入れてもカタカナに当たるようにそろえる
const kana = (t) => String(t || '').toLowerCase().replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 96)).trim();
const TYPES = [['Creature', 'クリーチャー'], ['Instant', 'インスタント'], ['Sorcery', 'ソーサリー'], ['Enchantment', 'エンチャント'], ['Artifact', 'アーティファクト'], ['Planeswalker', 'PW'], ['Land', '土地']];
function toCard([id, name, en, mv, colors, type, img, legal, rank, free, mana = '', set = '', ja = '', full = '', ci = null]) {
  const types = TYPES.filter(([e]) => type.includes(e)).map(([, j]) => j);
  const land = type.includes('Land') && !type.includes('Creature');
  const basic = BASICS.find((b) => b[2] === en);
  return { id, name, en, mv, colors: colors.split(''), identity: land ? [] : colors.split(''), types, type: types.join('・'), land, free: !!free, basic: !!basic, legal, hqId: img, jaId: ja, mana, set, fullType: full || type, ci: (ci === null ? colors : ci).split(''), key: kana(name + ' ' + en) };
}

class Component extends preact.Component {
  state = { open: null, part: 'main', search: false, filter: false, q: '', colors: [], mv: [], ty: [], cols: null, det: null, menu: false, syncMsg: '', cur: 0, decks: null, done: false, hand: null, order: null, mull: 0, multi: true, onlyLegal: false, jaFirst: false, left: false, notes: false, seen: null, arena: null, arenaText: '', file: null, toast: '', renaming: false, nameDraft: '', confirmDel: false };
  all = [];
  byId = new Map();
  limit = 60;
  rootRef = (el) => { this.root = el; };
  gridRef = (el) => { if (el) this.grid = el; };
  listRef = (el) => { if (el) this.list = el; };
  flyRef = (el) => { this.flyer = el; };
  pointers = new Map();
  still() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  seed() { return [{ name: '新しいデッキ', format: 'legacy', main: {}, side: {} }]; }
  decks() { return this.state.decks ?? this.seed(); }
  deck() { const d = this.decks(); return d[this.state.cur] ?? d[0]; }
  counts(part) { return this.deck()[part]; }
  patchDeck(change, more, cb) {
    const decks = this.decks().map((d, i) => (i === this.state.cur ? { ...d, ...change, dirty: true } : d));
    this.setState({ decks, done: false, ...more }, cb);
  }
  warn(msg) { clearTimeout(this.toastTimer); this.setState({ toast: msg }); this.toastTimer = setTimeout(() => this.setState({ toast: '' }), 2200); }
  key() { return 'mtgdb-deckbuilder-2'; }
  componentDidMount() {
    if (seenVer() !== VER) this.setState({ notes: true });
    try {
      const v = JSON.parse(localStorage.getItem(this.key()) || 'null');
      if (v) {
        const map = (o) => o && typeof o === 'object' && !Array.isArray(o) && Object.values(o).every((n) => Number.isInteger(n) && n >= 0);
        const ok = Array.isArray(v.decks) && v.decks.length && v.decks.every((d) => d && typeof d.name === 'string' && map(d.main) && map(d.side));
        const old = { 'レガシー': 'legacy', 'モダン': 'modern', 'パイオニア': 'pioneer' };
        const decks = ok ? v.decks.map((d) => ({ ...d, format: old[d.format] ?? d.format ?? '' })) : null;
        this.setState({ open: v.open, cols: v.cols, decks, cur: (decks ?? this.seed())[v.cur] ? v.cur : 0, multi: v.multi !== false, colors: Array.isArray(v.colors) ? v.colors : [], onlyLegal: v.onlyLegal === true, jaFirst: v.jaFirst === true, left: v.left === true });
      }
    } catch (e) {}
    this.load();
  }
  async load() {
    try {
      const r = await fetch('data/cards.json');
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      this.all = d.cards.map(toCard);
      this.ix = cardIndex(this.all);
      this.byId = this.ix.byId;
      this.built = d.built;
      this.setState({ ready: true });
    } catch (e) { this.setState({ failed: true }); }
  }
  componentDidUpdate() {
    try { localStorage.setItem(this.key(), JSON.stringify({ open: this.state.open, cols: this.state.cols, cur: this.state.cur, decks: this.state.decks, multi: this.state.multi, colors: this.state.colors, onlyLegal: this.state.onlyLegal, jaFirst: this.state.jaFirst, left: this.state.left })); } catch (e) { if (!this.saveFailed) { this.saveFailed = true; this.warn('この端末に保存できません'); } }
  }
  entries(part) { return Object.entries(this.counts(part)).map(([id, n]) => ({ c: this.byId.get(id), n })).filter((x) => x.c && x.n > 0); }
  total(part) { return Object.values(this.counts(part)).reduce((x, y) => x + y, 0); }
  more(e) { const g = e.currentTarget; if (g.scrollTop + g.clientHeight > g.scrollHeight - 600 && this.limit < this.found) { this.limit += 60; this.forceUpdate(); } }
  draw() {
    const pool = [];
    this.entries('main').forEach(({ c, n }) => { for (let k = 0; k < n; k++) pool.push(c.id); });
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    return pool;
  }
  room(card, part) {
    const have = this.counts(part)[card.id] || 0, other = this.counts(part === 'main' ? 'side' : 'main')[card.id] || 0;
    let room = card.free ? 999 : Math.max(0, (this.deck().format === 'commander' ? 1 : 4) - other - have);
    if (part === 'side') room = Math.min(room, Math.max(0, 15 - this.total('side')));
    return room;
  }
  change(id, part, d) {
    const card = this.byId.get(id); if (!card) return false;
    const have = this.counts(part)[id] || 0;
    let step = d < 0 ? Math.max(d, -have) : Math.min(d, this.room(card, part));
    if (d > 0 && part === 'side' && this.total('side') + d > 15) this.warn('サイドボードは15枚までです');
    if (!step) return false;
    const a = { ...this.counts(part), [id]: have + step };
    if (!a[id]) delete a[id];
    this.patchDeck({ [part]: a }, {}, () => { if (step > 0) this.bump(id); });
    return true;
  }
  bump(id) {
    if (this.still() || !this.root) return;
    const row = this.root.querySelector('[data-deck="' + id + '"]');
    if (row && row.animate) row.animate([{ filter: 'brightness(2.2)', transform: 'scale(1.06)' }, { filter: 'none', transform: 'none' }], { duration: 420, delay: 260, easing: 'ease-out' });
  }
  fly(from, card) {
    const root = this.root, f = this.flyer;
    if (!root || !f || !f.animate || this.still()) return;
    const zone = root.querySelector('[data-zone="deck"]'); if (!zone) return;
    const to = root.querySelector('[data-deck="' + card.id + '"]') || zone;
    const R = root.getBoundingClientRect(), k = 1;
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect(), z = zone.getBoundingClientRect();
    const x0 = (a.left - R.left) / k + a.width / k / 2 - 30, y0 = (a.top - R.top) / k + a.height / k / 2 - 41;
    const x1 = (b.left - R.left) / k + Math.min(b.width / k, 180) / 2 - 30;
    const y1 = Math.min(Math.max((b.top - R.top) / k + b.height / k / 2 - 41, (z.top - R.top) / k), 760);
    const art = this.art(card); f.style.backgroundImage = 'url(' + art.img + '),url(' + art.low + ')';
    f.animate([
      { transform: 'translate(' + x0 + 'px,' + y0 + 'px) scale(1.2)', opacity: 1 },
      { transform: 'translate(' + (x0 + x1) / 2 + 'px,' + (Math.min(y0, y1) - 40) + 'px) scale(1) rotate(8deg)', opacity: 1, offset: 0.45 },
      { transform: 'translate(' + x1 + 'px,' + y1 + 'px) scale(.45)', opacity: 0.2 }
    ], { duration: 480, easing: 'cubic-bezier(.4,0,.2,1)' });
  }
  art(c) {
    const id = this.state.jaFirst && c.jaId ? c.jaId : c.hqId;
    return { img: scry('png', id), low: scry('small', id) };
  }
  // ---- ファイルの受け渡し
  async readFile(e, done) {
    const input = e.target, f = input.files && input.files[0]; if (!f) return;
    try { if (!this.ix) throw new Error('カード一覧を読み込み中です。少し待ってください'); done(readPc(await f.text())); }
    catch (err) { this.warn(err instanceof SyntaxError ? 'ファイルを読めませんでした' : err.message); }
    input.value = '';
  }
  importPc(data) {
    const { decks, missing } = fromPc(data, this.ix);
    if (!decks.length) { this.warn('PC版にデッキがありません'); return; }
    const all = mergeDecks(this.decks(), decks);
    this.setState({ decks: all, cur: Math.max(0, all.findIndex((d) => d.pcId === decks[0].pcId)), done: false, menu: false });
    this.warn(decks.length + '個のデッキを読み込みました' + (missing ? ' (見つからないカード ' + missing + '枚)' : ''));
  }
  preparePc(data) {
    const r = toPc(data, this.deck(), this.ix, this.state.jaFirst, new Date());
    this.setState({ file: { text: r.text, id: r.id, added: r.added, name: this.deck().name }, menu: false });
  }
  async saveFile() {
    const { text, id } = this.state.file;
    const name = 'MTGデータベース設定.json';
    const done = () => { const decks = this.decks().map((d, i) => (i === this.state.cur ? { ...d, pcId: id, dirty: false } : d)); this.setState({ decks, file: null }); };
    try {
      const f = new File([text], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); done(); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000); done();
  }
  importArena() {
    if (!this.ix) { this.warn('カード一覧を読み込み中です'); return; }
    const { main, side, unknown } = fromArena(this.state.arenaText, this.ix);
    if (!Object.keys(main).length && !Object.keys(side).length) { this.warn('読み取れるカードがありません'); return; }
    const decks = this.decks().concat({ name: '読み込んだデッキ', format: this.deck().format, main, side, dirty: true });
    this.setState({ decks, cur: decks.length - 1, arena: null, done: false, part: 'main' });
    this.warn(unknown.length ? '見つからない ' + unknown.length + '種類: ' + unknown.slice(0, 3).join('、') : '新しいデッキとして読み込みました');
  }
  press(card, e) {
    this.held = false; clearTimeout(this.timer); this.px = e.clientX; this.py = e.clientY;
    this.timer = setTimeout(() => { if (this.pointers.size > 1) return; this.held = true; this.setState({ det: card.id }); }, 450);
  }
  blocked() { return this.held || Date.now() - (this.gesture || 0) < 350; }
  setCols(n) {
    this.setState({ cols: n }, () => { if (this.grid && this.grid.animate && !this.still()) this.grid.animate([{ transform: 'scale(.94)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.34,1.56,.64,1)' }); });
  }
  componentWillUnmount() { clearTimeout(this.timer); clearTimeout(this.toastTimer); }

  renderVals() {
    const s = this.state;
    const isBottom = this.props.mode === 'bottom';
    const open = s.open ?? (this.props.startOpen ?? !isBottom);
    const main = this.counts('main'), side = this.counts('side');
    const inPart = s.part === 'main' ? main : side;
    const sum = (a) => Object.values(a).reduce((x, y) => x + y, 0);
    const mine = this.entries(s.part).sort((a, b) => (a.c.land - b.c.land) || (a.c.mv - b.c.mv) || a.c.name.localeCompare(b.c.name, 'ja'));
    const cols = s.cols ?? (open && !isBottom ? 2 : 3);
    const flip = (key, v) => () => { const a = s[key]; this.setState({ [key]: a.includes(v) ? a.filter((x) => x !== v) : a.concat(v) }); };
    const chip = (label, on, pick) => ({ label, pick, bg: on ? '#f1f3f8' : '#232838', ink: on ? '#101218' : '#f1f3f8' });
    const q = kana(s.q);
    const format = this.deck().format, fi = FORMAT_KEYS.indexOf(format);
    const shown = this.all.filter((c) => {
      const cs = c.colors;
      if (s.onlyLegal && fi >= 0 && !(c.legal & (1 << fi))) return false;
      if (cs.length > 1 && !s.multi) return false;
      if (s.colors.length && !s.colors.some((k) => cs.includes(k))) return false;
      return (!s.mv.length || (!c.land && s.mv.includes(Math.min(c.mv, 6)))) &&
        (!s.ty.length || s.ty.some((t) => c.types.includes(t))) &&
        (!q || c.key.includes(q));
    });
    this.found = shown.length;
    const cards = shown.slice(0, this.limit).map((c) => ({ ...c, ...this.art(c), n: inPart[c.id] || 0, has: inPart[c.id] > 0,
      down: (e) => this.press(c, e),
      add: (e) => { if (this.blocked()) return; const el = e.currentTarget; if (!this.room(c, s.part)) { if (s.part === 'side' && this.total('side') >= 15) this.warn('サイドボードは15枚までです'); if (el.animate && !this.still()) el.animate([{ transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'none' }], { duration: 240 }); return; } this.fly(el, c); this.change(c.id, s.part, 1); } }));
    const rows = mine.map(({ c, n }) => ({ ...c, ...this.art(c), n, shade: open ? '.92' : '.15',
      down: (e) => this.press(c, e),
      sub: () => { if (!this.blocked()) this.change(c.id, s.part, -1); } }));
    const used = new Set(this.entries('main').concat(this.entries('side')).flatMap((x) => x.c.identity));
    const lands = BASICS.map(([k, name, en]) => { const c = this.all.find((x) => x.en === en); return c && { k, name, id: c.id, bg: 'url(' + symbolUrl(k) + ') center/cover', n: inPart[c.id] || 0,
      show: used.has(k), m4: () => this.change(c.id, s.part, -4), m1: () => this.change(c.id, s.part, -1), p1: () => this.change(c.id, s.part, 1), p4: () => this.change(c.id, s.part, 4) }; }).filter((l) => l && l.show);
    const colors = [['W','白'],['U','青'],['B','黒'],['R','赤'],['G','緑']];
    const flipColor = (k) => () => { this.limit = 60; flip('colors', k)(); };
    const pips = colors.map(([k, name]) => ({ bg: 'url(' + symbolUrl(k) + ') center/cover', label: name + 'で絞り込む', pick: flipColor(k), slash: false, pressed: s.colors.includes(k) ? 'true' : 'false',
      op: !s.colors.length || s.colors.includes(k) ? 1 : 0.35, ring: s.colors.includes(k) ? '0 0 0 2px #101218,0 0 0 4px #f1f3f8' : 'none' }))
      .concat({ bg: 'conic-gradient(#f3e9c6 0 20%,#7fbdf0 0 40%,#9b8aa6 0 60%,#ee8b73 0 80%,#76c999 0)', label: s.multi ? '多色を含む' : '多色を含まない', pressed: s.multi ? 'true' : 'false', slash: !s.multi,
        op: s.multi ? 1 : 0.45, ring: 'none', pick: () => { this.limit = 60; this.setState({ multi: !s.multi }); this.warn(s.multi ? '多色カードを含まない' : '多色カードを含む'); } });
    const filterCount = s.mv.length + s.ty.length + (s.onlyLegal && fi >= 0 ? 1 : 0);
    const found = this.byId.get(s.det);
    const det = found ? { ...found, ...this.art(found), info: found.type + (found.land ? '' : ' ・ マナ ' + found.mv) } : null;
    const detRows = det ? [['main', 'メイン', main], ['side', 'サイド', side]].map(([p, label, a]) => ({ label, n: a[found.id] || 0, minus: () => this.change(found.id, p, -1), plus: () => this.change(found.id, p, 1) })) : [];
    return {
      deckName: this.deck().name,
      deckSub: (() => { const m = sum(main), sb = sum(side); if (sb > 15) return 'サイドが' + (sb - 15) + '枚超過'; if (m < 60) return FORMAT_NAMES[format] + ' ・ あと' + (60 - m) + '枚'; return FORMAT_NAMES[format]; })(),
      subInk: sum(main) < 60 || sum(side) > 15 ? '#ffb454' : '#a9b0c0', totalInk: sum(main) < 60 ? '#ffb454' : '#f1f3f8',
      deckList: this.decks().map((d, i) => ({ name: d.name, mark: i === s.cur ? '✓' : '', bg: i === s.cur ? '#2b3142' : 'transparent', count: sum(d.main),
        pick: () => this.setState({ cur: i, menu: false, done: false, part: 'main', renaming: false, confirmDel: false }) })),
      renaming: s.renaming, nameDraft: s.nameDraft, typeName: (e) => this.setState({ nameDraft: e.target.value }),
      saveName: () => { const name = s.nameDraft.trim(); if (!name) { this.warn('デッキ名を入れてください'); return; } this.patchDeck({ name }, { renaming: false }); },
      deckOps: (() => {
        const add = (d, more) => { const { pcId, ...copy } = d; const decks = this.decks().concat(copy); this.setState({ decks, cur: decks.length - 1, done: false, part: 'main', confirmDel: false, ...more }); };
        const op = (label, run, danger) => ({ label, run, bg: danger ? '#ff7a6b' : '#232838', ink: danger ? '#14161c' : '#f1f3f8' });
        return [
          op('新規', () => add({ name: '新しいデッキ', format: 'legacy', main: {}, side: {} }, { renaming: true, nameDraft: '新しいデッキ' })),
          op('名前変更', () => this.setState({ renaming: !s.renaming, nameDraft: this.deck().name, confirmDel: false })),
          op('複製', () => add({ ...this.deck(), name: this.deck().name + ' のコピー', main: { ...main }, side: { ...side } }, { renaming: false })),
          op(s.confirmDel ? '本当に?' : '削除', () => {
            if (this.decks().length < 2) { this.warn('最後のデッキは削除できません'); return; }
            if (!s.confirmDel) { this.setState({ confirmDel: true }); return; }
            const decks = this.decks().filter((d, i) => i !== s.cur);
            this.setState({ decks, cur: Math.max(0, s.cur - 1), confirmDel: false, renaming: false, done: false });
          }, s.confirmDel)
        ];
      })(),
      curve: (() => { const b = [0,0,0,0,0,0,0]; mine.forEach(({ c, n }) => { if (!c.land) b[Math.min(c.mv, 6)] += n; });
        const top = Math.max(1, ...b); return b.map((n, v) => ({ n, label: v === 6 ? '6+' : String(v), h: Math.max(2, Math.round(n / top * 18)) + 'px' })); })(),
      doneLabel: s.done ? '初手7枚を確認' : '完了', doneShort: s.done ? (open ? '初手7枚を確認' : '7枚') : '完了', doneBg: s.done ? '#ffd27a' : '#f1f3f8',
      doneTap: () => { if (!s.done) { this.setState({ done: true }); return; } if (!sum(main)) { this.warn('デッキが空です'); return; } const order = this.draw(); this.setState({ order, hand: order.slice(0, 7), mull: 0 }); },
      showHand: !!s.hand, hand: (s.hand || []).map((i, k) => ({ ...this.byId.get(i), ...this.art(this.byId.get(i)), delay: (Math.min(k, 6) * 0.07) + 's' })),
      handLands: (s.hand || []).filter((i) => this.byId.get(i).land).length,
      handTitle: s.hand ? '手札 ' + s.hand.length + '枚' : '手札', toast: s.toast,
      mullLabel: 'マリガン (' + Math.max(0, 6 - s.mull) + '枚に)',
      drawOne: () => { if (!s.hand || s.hand.length >= s.order.length) { this.warn('山札がありません'); return; } this.setState({ hand: s.order.slice(0, s.hand.length + 1) }); },
      mulligan: () => { if (s.mull >= 6) { this.warn('これ以上マリガンできません'); return; } const mull = s.mull + 1, order = this.draw(); this.setState({ hand: null }, () => this.setState({ order, mull, hand: order.slice(0, 7 - mull) })); },
      redraw: () => { const order = this.draw(); this.setState({ hand: null }, () => this.setState({ order, mull: 0, hand: order.slice(0, 7) })); },
      closeHand: () => this.setState({ hand: null }),
      rootRef: this.rootRef, switchLayout: () => window.switchLayout(), layoutLabel: this.props.mode === 'bottom' ? '画面を「右デッキ」に切り替える' : '画面を「下デッキ」に切り替える', version: 'Ver.' + VER + (this.built ? ' ・ カードデータ ' + this.built : ''), gridRef: this.gridRef, listRef: this.listRef, flyRef: this.flyRef,
      isSide: !isBottom, isBottom, open, closed: !open,
      total: sum(main), sideTotal: sum(side), partName: s.part === 'main' ? 'デッキ' : 'サイドボード', partTotal: sum(inPart),
      pillLeft: s.part === 'main' ? '2px' : '50%', mainInk: s.part === 'main' ? '#101218' : '#a9b0c0', sideInk: s.part === 'side' ? '#101218' : '#a9b0c0',
      sideClosedMark: !open && s.part === 'side',
      toMain: () => this.setState({ part: 'main' }), toSide: () => this.setState({ part: 'side' }),
      cards, rows, lands, pips, empty: !cards.length, emptyText: s.failed ? 'カード一覧を読み込めませんでした。電波のある所で開き直してください' : s.ready ? '当てはまるカードがありません' : 'カード一覧を読み込んでいます…', cols, more: (e) => this.more(e),
      dockW: open ? '186px' : '54px', arrow: open ? '0deg' : '180deg',
      drawerH: open ? 'min(640px, 76dvh)' : '270px', upArrow: open ? '180deg' : '0deg',
      dockLabel: open ? 'デッキをしまう' : 'デッキを開く',
      toggleDock: () => { if (Date.now() - (this.gesture || 0) < 350) return; this.setState({ open: !open }); },
      swipeDown: (e) => { this.sx = e.clientX; this.sy = e.clientY; },
      swipeUp: (e) => {
        if (this.sx == null) return;
        const flipX = s.left && !isBottom ? -1 : 1;
        const dx = (e.clientX - this.sx) * flipX, dy = e.clientY - this.sy; this.sx = null;
        if (Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy)) {
          this.gesture = Date.now(); clearTimeout(this.timer);
          if (isBottom) this.setState({ part: dx < 0 ? 'side' : 'main' });
          else if (dx < 0) this.setState(open ? { part: 'side' } : { open: true });
          else this.setState(s.part === 'side' ? { part: 'main' } : { open: false });
        } else if (isBottom && Math.abs(dy) > 35 && e.currentTarget.tagName === 'BUTTON') {
          this.gesture = Date.now(); this.setState({ open: dy < 0 });
        }
      },
      pinchDown: (e) => { this.pointers.set(e.pointerId, [e.clientX, e.clientY]); if (this.pointers.size === 2) { clearTimeout(this.timer); const [a, b] = [...this.pointers.values()]; this.dist = Math.hypot(a[0] - b[0], a[1] - b[1]); } },
      pinchMove: (e) => {
        if (!this.pointers.has(e.pointerId)) return;
        this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
        if (this.pointers.size !== 2 || !this.dist) return;
        const [a, b] = [...this.pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), r = d / this.dist;
        this.gesture = Date.now();
        if (r > 1.25 && cols > 2) { this.dist = d; this.setCols(cols - 1); }
        else if (r < 0.8 && cols < 4) { this.dist = d; this.setCols(cols + 1); }
      },
      pinchUp: (e) => { this.pointers.delete(e.pointerId); },
      pressMove: (e) => { if (Math.hypot(e.clientX - this.px, e.clientY - this.py) > 10) clearTimeout(this.timer); },
      pressEnd: () => clearTimeout(this.timer),
      noMenu: (e) => e.preventDefault(),
      showSearch: s.search, showFilter: s.filter, q: s.q, typeQ: (e) => { this.limit = 60; if (this.grid) this.grid.scrollTop = 0; this.setState({ q: e.target.value }); },
      toggleSearch: () => this.setState({ search: !s.search, filter: false, q: '' }),
      toggleFilter: () => this.setState({ filter: !s.filter, search: false }),
      filterCount, filterBg: filterCount ? '#3a3120' : '#1d212c', filterInk: filterCount ? '#ffb454' : '#f1f3f8',
      mvs: [0,1,2,3,4,5,6].map((v) => chip(v === 6 ? '6+' : String(v), s.mv.includes(v), flip('mv', v))),
      types: ['クリーチャー','インスタント','ソーサリー','エンチャント','アーティファクト','PW','土地'].map((v) => chip(v, s.ty.includes(v), flip('ty', v))),
      colChoices: [2,3,4].map((n) => chip(n + '列', cols === n, () => this.setCols(n))),
      clearFilter: () => this.setState({ mv: [], ty: [], colors: [], multi: true, onlyLegal: false }),
      legalLabel: fi >= 0 ? FORMAT_NAMES[format] + 'で使えるカードだけ' : 'フォーマットを選ぶと、使えるカードだけにできます',
      legalBg: s.onlyLegal && fi >= 0 ? '#f1f3f8' : '#232838', legalInk: s.onlyLegal && fi >= 0 ? '#101218' : '#f1f3f8',
      toggleLegal: () => { if (fi < 0) { this.warn('デッキ名のメニューでフォーマットを選んでください'); return; } this.limit = 60; if (this.grid) this.grid.scrollTop = 0; this.setState({ onlyLegal: !s.onlyLegal }); },
      formats: ['', ...FORMAT_KEYS].map((k) => chip(FORMAT_NAMES[k], format === k, () => { this.limit = 60; this.patchDeck({ format: k }); })),
      imgModes: [chip('高画質を優先', !s.jaFirst, () => this.setState({ jaFirst: false })), chip('日本語を優先', s.jaFirst, () => this.setState({ jaFirst: true }))],
      sides: [chip('右', !s.left, () => this.setState({ left: false })), chip('左', s.left, () => this.setState({ left: true }))],
      rowDir: s.left ? 'row-reverse' : 'row',
      openNotes: () => this.setState({ notes: true, seen: VER }), showNotes: s.notes, unread: seenVer() !== VER,
      closeNotes: () => { try { localStorage.setItem('mtgdb-seen', VER); } catch (e) {} this.setState({ notes: false }); },
      changes: CHANGES.map(([v, l]) => ({ v: 'Ver.' + v, lines: l.map((t) => ({ t })) })),
      pickIn: (e) => this.readFile(e, (d) => this.importPc(d)), pickOut: (e) => this.readFile(e, (d) => this.preparePc(d)),
      file: s.file && { note: (s.file.added ? '「' + s.file.name + '」を追加した' : '「' + s.file.name + '」を書き直した') + 'ファイルができました' }, saveFile: () => this.saveFile(), closeFile: () => this.setState({ file: null }),
      openExport: () => { if (!this.ix) return; this.setState({ arena: 'out', arenaText: toArena(this.deck(), this.ix), menu: false }); },
      openImport: () => this.setState({ arena: 'in', arenaText: '', menu: false }),
      showArena: !!s.arena, arenaOut: s.arena === 'out', arenaIn: s.arena === 'in', arenaText: s.arenaText,
      typeArena: (e) => this.setState({ arenaText: e.target.value }), closeArena: () => this.setState({ arena: null }), runImport: () => this.importArena(),
      copyArena: () => navigator.clipboard.writeText(s.arenaText).then(() => this.warn('コピーしました'), () => this.warn('コピーできませんでした。文章を長押しで選んでください')),
      det, detRows, closeDet: () => { this.held = false; this.setState({ det: null }); },
      menu: s.menu,
      toggleMenu: () => this.setState({ menu: !s.menu, renaming: false, confirmDel: false }), closeMenu: () => this.setState({ menu: false })
    };
  }
  render() { return build(TEMPLATE, this.renderVals()); }
}

let layout = 'side';
try { if (localStorage.getItem('mtgdb-layout') === 'bottom') layout = 'bottom'; } catch (e) {}
const show = () => preact.render(preact.h(Component, { key: layout, mode: layout }), document.getElementById('app'));
window.switchLayout = () => { layout = layout === 'side' ? 'bottom' : 'side'; try { localStorage.setItem('mtgdb-layout', layout); } catch (e) {} show(); };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
show();
