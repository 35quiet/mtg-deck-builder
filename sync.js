// PC版「MTGデータベース」の設定ファイルと、MTGアリーナ形式のやりとり (画面に依存しない部分)
const FORMAT_KEYS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'commander', 'pauper'];
const FORMAT_NAMES = { '': '指定なし', standard: 'スタンダード', pioneer: 'パイオニア', modern: 'モダン', legacy: 'レガシー', vintage: 'ヴィンテージ', commander: '統率者', pauper: 'パウパー' };
const scry = (size, id) => 'https://cards.scryfall.io/' + size + '/front/' + id[0] + '/' + id[1] + '/' + id + (size === 'png' ? '.png' : '.jpg');

function cardIndex(all) {
  const byId = new Map(), byName = new Map();
  for (const c of all) {
    byId.set(c.id, c);
    for (const n of [c.en, c.en.split(' // ')[0], c.name, c.name.split(' // ')[0]]) if (!byName.has(n.toLowerCase())) byName.set(n.toLowerCase(), c);
  }
  return { byId, find: (name) => byName.get(String(name || '').trim().toLowerCase()) };
}
const pcCard = (x, ix) => ix.byId.get(x.oid) || ix.find(x.name);

function readPc(text) {
  const data = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!data || !data['共通'] || !Array.isArray(data['共通']['デッキ'])) throw new Error('MTGデータベースの設定ファイルではありません');
  return data;
}

// PC版のデッキを、スマホ版の形にする
function fromPc(data, ix) {
  let missing = 0;
  const decks = data['共通']['デッキ'].map((d) => {
    const part = (list) => {
      const out = {};
      for (const x of list || []) { const c = pcCard(x, ix); if (c) out[c.id] = (out[c.id] || 0) + (x.n || 1); else missing += x.n || 1; }
      return out;
    };
    return { pcId: d.id, name: d['名前'] || 'デッキ', format: FORMAT_KEYS.includes(d['フォーマット']) ? d['フォーマット'] : '', main: part(d['メイン']), side: part(d['サイド']) };
  });
  return { decks, missing };
}

// 読み込んだデッキを合わせる。スマホで直したデッキは消さずに別名で残す
function mergeDecks(mine, incoming) {
  const out = mine.filter((d) => !(d.name === '新しいデッキ' && !Object.keys(d.main).length && !Object.keys(d.side).length));
  const same = (a, b) => JSON.stringify([Object.entries(a.main).sort(), Object.entries(a.side).sort(), a.name]) === JSON.stringify([Object.entries(b.main).sort(), Object.entries(b.side).sort(), b.name]);
  for (const d of incoming) {
    const i = out.findIndex((x) => x.pcId === d.pcId);
    if (i < 0) out.push(d);
    else if (out[i].dirty && !same(out[i], d)) { const { pcId, dirty, ...rest } = out[i]; out[i] = d; out.push({ ...rest, name: rest.name + ' (スマホ版)' }); }
    else out[i] = d;
  }
  return out;
}

function newPcItem(c, n, jaFirst) {
  const id = jaFirst && c.jaId ? c.jaId : c.hqId;
  const leg = {}; FORMAT_KEYS.forEach((k, i) => { leg[k] = c.legal & (1 << i) ? 'legal' : 'not_legal'; });
  return { id, oid: c.id, name: c.en, jn: c.name === c.en ? '' : c.name, mana: c.mana, type: c.fullType, jtype: '',
    img: { s: scry('small', id), n: scry('normal', id), l: scry('large', id), a: scry('art_crop', id), p: scry('png', id) },
    colors: c.colors, ci: c.ci, usd: '', set: c.set, leg, n, cmc: c.mv };
}

// このデッキを PC版の設定に書きこむ。ほかの項目と、ほかのデッキはそのまま残す
function toPc(data, deck, ix, jaFirst, now) {
  const list = data['共通']['デッキ'];
  let target = list.find((d) => d.id === deck.pcId) ;
  const added = !target;
  if (added) {
    if (list.length >= 200) throw new Error('PC版のデッキは200個までです');
    target = { id: deck.pcId || 'd' + now.getTime(), '名前': deck.name, 'メモ': '', 'キーカード': '', '統率者': null, 'メイン': [], 'サイド': [] };
    list.push(target);
  }
  for (const [key, part] of [['メイン', 'main'], ['サイド', 'side']]) {
    const left = new Map(Object.entries(deck[part]));
    const next = [];
    for (const x of target[key] || []) {
      const c = pcCard(x, ix);
      if (!c) { next.push(x); continue; }              // スマホ版が知らないカードは消さない
      const n = left.get(c.id); if (!n) continue;
      left.delete(c.id);
      const item = { ...x, n: Math.min(99, n) };
      if (item.n !== x.n) delete item.vs;               // 版ごとの枚数は合わなくなるので外す
      next.push(item);
    }
    for (const [id, n] of left) { const c = ix.byId.get(id); if (c) next.push(newPcItem(c, Math.min(99, n), jaFirst)); }
    target[key] = next;
  }
  const p = (v) => String(v).padStart(2, '0');
  const day = now.getFullYear() + '/' + p(now.getMonth() + 1) + '/' + p(now.getDate());
  target['名前'] = deck.name; target['フォーマット'] = deck.format; target['更新'] = day;
  data.saved = day + ' ' + p(now.getHours()) + ':' + p(now.getMinutes()) + ':' + p(now.getSeconds());
  data.by = 'スマホ版';
  return { text: JSON.stringify(data, null, 1), id: target.id, added };
}

// アリーナ形式: 2つの顔があるカードは表の名前 (分割カードは両方)
const arenaName = (c) => (/Instant|Sorcery/.test(c.fullType) && c.en.includes(' // ') ? c.en : c.en.split(' // ')[0]);
function toArena(deck, ix) {
  const lines = (o) => Object.entries(o).map(([id, n]) => ix.byId.get(id) && n + ' ' + arenaName(ix.byId.get(id))).filter(Boolean);
  const side = lines(deck.side);
  return ['Deck', ...lines(deck.main), ...(side.length ? ['', 'Sideboard', ...side] : [])].join('\n');
}
function fromArena(text, ix) {
  const main = {}, side = {}, unknown = [];
  let part = main, skip = false, explicit = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { if (!explicit && Object.keys(main).length) part = side; continue; }
    if (/^(deck|デッキ)$/i.test(line)) { part = main; skip = false; explicit = true; continue; }
    if (/^(sideboard|サイドボード)$/i.test(line)) { part = side; skip = false; explicit = true; continue; }
    if (/^(commander|companion|about|統率者|相棒)$/i.test(line)) { skip = true; explicit = true; continue; }
    const m = line.match(/^(\d+)\s*[x×]?\s+(.+?)(?:\s+\([A-Za-z0-9]{2,6}\)(?:\s+\S+)?)?$/);
    if (!m) continue;
    const c = ix.find(m[2]) || ix.find(m[2].replace(/\s*\/+\s*/, ' // '));
    if (!c) { unknown.push(m[2]); continue; }
    if (!skip) part[c.id] = Math.min(99, (part[c.id] || 0) + Number(m[1]));
  }
  return { main, side, unknown };
}
if (typeof module !== 'undefined') module.exports = { cardIndex, readPc, fromPc, mergeDecks, toPc, toArena, fromArena };
