(() => {
  const $ = (s) => document.querySelector(s);
  /* ROW is the height of one table row in px. It is read from the CSS variable --row on #tableWrap
     (48 on desktop, 56 on phones) so the virtual list and the stylesheet always agree. */
  let ROW = 48, HEAD = 36;
  const BUF = 14, MAX_SHOWN = 240;
  const state = {
    fileName: '', container: 'xml', xml: '', entries: [], byId: new Map(), collapsed: new Set(), view: [],
    undo: [], redo: [], editingId: null, q: '', type: 'all', focusId: null, flat: false, range: [-1, -1], total: 0,
    enter: false, anim: new Set(), flashId: null, flashSet: new Set(), sel: new Set(), lastSel: null, warnHidden: false, moreStats: false, toastTimer: null, qTerm: '', savedLen: 0, prevStats: new Map()
  };
  const STATS_PARENT = '/GS_value#0', SUMMARY = [6, 28, 5, 13, 29, 14, 22, 12, 8, 21, 1, 2];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const phone = matchMedia('(max-width: 640px)');
  const hl = (text, q) => {
    if (!q) return esc(text);
    const low = text.toLowerCase(); let i = low.indexOf(q), p = 0, out = '';
    if (i < 0) return esc(text);
    while (i >= 0) { out += esc(text.slice(p, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>'; p = i + q.length; i = low.indexOf(q, p); }
    return out + esc(text.slice(p));
  };
  function toast(msg) {
    const t = $('#toast'); t.innerHTML = '<span></span>'; t.lastChild.textContent = msg; t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
    clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

    const tagOf = (n) => n.tagName.toLowerCase();
  const isKey = (n) => ['k', 'key'].includes(tagOf(n));
  const isDict = (n) => ['d', 'dict'].includes(tagOf(n));
  const rootOf = (doc) => doc.querySelector('plist > dict, plist > d');

  function walk(dict, path, depth, cb) {
    const kids = Array.from(dict.children), seen = Object.create(null);
    for (let i = 0; i < kids.length; i++) {
      if (!isKey(kids[i]) || !kids[i + 1]) continue;
      const keyNode = kids[i], valueNode = kids[i + 1], key = keyNode.textContent || '';
      const n = seen[key] = (seen[key] ?? -1) + 1;
      const id = `${path}/${key}#${n}`;
      if (cb({ id, key, keyNode, valueNode, depth, parent: path }) !== false && isDict(valueNode)) walk(valueNode, id, depth + 1, cb);
      i++;
    }
  }
  function classify(tag, value) {
    if (tag === 't' || tag === 'f' || tag === 'true' || tag === 'false') return 'bool';
    if (value === '') return 'empty';
    return value.length < 40 && /^-?(?:\d+\.?\d*|\.\d+)$/.test(value) ? 'number' : 'text';
  }
  function parse(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const root = rootOf(doc);
    if (doc.querySelector('parsererror') || !root) throw new Error('The decoded data is not a valid Geometry Dash plist.');
    const entries = [];
    walk(root, '', 0, ({ id, key, valueNode, depth, parent }) => {
      const alias = GDAliases.of(parent, key, depth), base = { id, key, depth, parent, alias, kl: key.toLowerCase(), al: alias.toLowerCase() };
      const tag = tagOf(valueNode);
      if (isDict(valueNode)) { entries.push({ ...base, group: true, tag, type: 'group', value: '', count: valueNode.children.length / 2 | 0 }); return; }
      const value = tag === 't' || tag === 'true' ? 'true' : tag === 'f' || tag === 'false' ? 'false' : valueNode.textContent ?? '';
      entries.push({ ...base, group: false, tag, value, type: classify(tag, value) });
    });
    /* name local / played levels so they can be found by title */
    for (let i = 0; i < entries.length; i++) {
      const g = entries[i];
      if (!g.group || !/^\/(LLM_01|GLM_03)#0$/.test(g.parent) || !/^k_\d+$/.test(g.key)) continue;
      let name = '', objs = '', by = '', d9 = 0, dd = 0, auto = false, dem = false, stars = '';
      for (let j = i + 1; j < entries.length && entries[j].depth > g.depth; j++) {
        const c = entries[j]; if (c.depth !== g.depth + 1 || c.group) continue;
        if (c.key === 'k2') name = c.value; else if (c.key === 'k48') objs = c.value; else if (c.key === 'k5') by = c.value;
        else if (c.key === 'k9') d9 = Number(c.value) || 0; else if (c.key === 'k25') auto = c.value === '1'; else if (c.key === 'k17') dem = c.value === '1'; else if (c.key === 'k18') stars = c.value; else if (c.key === 'k43') dd = Number(c.value) || 0;
      }
      g.ic = auto ? 'diffIcon_auto_btn_001' : dem ? 'diffIcon_' + ({ 3: '07', 4: '08', 5: '09', 6: '10' }[dd] || '06') + '_btn_001' : 'diffIcon_0' + Math.min(5, Math.round(d9 / 10)) + '_btn_001';
      if (name) { g.alias = `${name}${by ? ` · by ${by}` : ''}${objs ? ` · ${Number(objs).toLocaleString()} objects` : ''}`; g.al = g.alias.toLowerCase(); }
    }
    return entries;
  }

  /* search operators: key: name: val: =exact >n <n >=n <=n /regex/ */
  function parseQuery(q) {
    const none = () => false, plain = { term: q, key: (e) => e.kl.includes(q) || e.al.includes(q), val: (e) => e.value.toLowerCase().includes(q) };
    if (!q) return plain;
    let m;
    if ((m = /^(?:key|k):(.*)$/.exec(q))) { const t = m[1].trim(); return { term: t, key: (e) => e.kl.includes(t), val: none }; }
    if ((m = /^(?:name|alias|a):(.*)$/.exec(q))) { const t = m[1].trim(); return { term: t, key: (e) => e.al.includes(t), val: none }; }
    if ((m = /^(?:val|value|v):(.*)$/.exec(q))) { const t = m[1].trim(); return { term: t, key: none, val: (e) => e.value.toLowerCase().includes(t) }; }
    if ((m = /^=(.+)$/.exec(q))) { const t = m[1].trim(); return { term: t, key: (e) => e.kl === t || e.al === t, val: (e) => e.value.toLowerCase() === t }; }
    if ((m = /^(>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/.exec(q))) {
      const n = Number(m[2]), op = m[1], ok = (v) => op === '>' ? v > n : op === '<' ? v < n : op === '>=' ? v >= n : v <= n;
      return { term: '', key: none, val: (e) => e.value !== '' && Number.isFinite(Number(e.value)) && ok(Number(e.value)) };
    }
    if ((m = /^\/(.+)\/$/.exec(q))) {
      try { const re = new RegExp(m[1], 'i'); return { term: '', key: (e) => re.test(e.key) || re.test(e.alias), val: (e) => re.test(e.value) }; } catch (err) { return { term: '', key: none, val: none }; }
    }
    return plain;
  }
  function computeView() {
    const type = state.type, out = [], P = parseQuery(state.q), q = state.q;
    state.qTerm = P.term;
    state.flat = !!q || type !== 'all' || !!state.focusId;
    if (state.focusId) { const f = state.byId.get(state.focusId); if (f) out.push(f); }
    else if (!state.flat) {
      let skip = -1;
      for (const e of state.entries) {
        if (skip >= 0) { if (e.depth > skip) continue; skip = -1; }
        out.push(e);
        if (e.group && state.collapsed.has(e.id)) skip = e.depth;
      }
    } else {
      for (const e of state.entries) {
        const hitKey = !q || P.key(e);
        if (e.group) { if (type === 'all' && hitKey) out.push(e); continue; }
        if (type !== 'all' && e.type !== type) continue;
        if (hitKey || P.val(e)) out.push(e);
      }
    }
    state.view = out;
  }

  const ICON = {
    add: '<button class="row-btn add" title="Add key here" aria-label="Add key to group"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>',
    edit: '<button class="row-btn edit" title="Edit" aria-label="Edit value"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/></svg></button>',
    copy: '<button class="row-btn copy" title="Copy value" aria-label="Copy value"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg></button>',
    del: '<button class="row-btn delete" title="Delete" aria-label="Delete entry"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>'
  };
  let gcounts = new Map();
  /* leaves (total, selected) for every group, one pass */
  function groupCounts() {
    const m = new Map(), stack = [];
    for (const e of state.entries) {
      while (stack.length && stack[stack.length - 1].depth >= e.depth) stack.pop();
      if (e.group) { const c = [0, 0]; m.set(e.id, c); stack.push({ depth: e.depth, c }); continue; }
      const on = state.sel.has(e.id);
      for (const s of stack) { s.c[0]++; if (on) s.c[1]++; }
    }
    return m;
  }
  /* ================= Sprite icons (any frame of any game sheet, see resources/gd-icons.js) ================= */
  const GDI = (name, px = 24) => name.startsWith('g:') ? `<img class="gdc" src="resources/${name.slice(2)}.png" width="${px}" height="${px}" alt="" draggable="false" loading="lazy">` : (window.GDIcons ? window.GDIcons.html(name, px) : '');
	const GC_RULES = [[/music|sound|sfx|volume|song/i, 'g:play'], [/auto|retry|checkpoint|restart/i, 'g:recent'], [/grid|snap|zoom|trigger|layer|group/i, 'g:object'], [/follow|player|friend|comment|profile/i, 'g:user'], [/smooth|effect|particle|shader|fps|low|high|glow|hide/i, 'g:quality'], [/lock|password|safe/i, 'g:unlock'], [/^(_isArr)$/, 'g:icon'], [/^kCEK$/, 'g:key'], [/\b(song|artist|music|sfx)\b|^k(45|53|54)$/i, 'g:play'], [/\b(difficulty|diff)\b/i, 'g:demon'], [/\b(length|len|time|duration)\b/i, 'g:time'], [/\b(price|cost|shop|buy)\b/i, 'g:points'], [/\b(rate|rating)\b/i, 'g:rate'], [/\b(download|saved)\b/i, 'g:DL'], [/\b(like|liked)\b/i, 'g:like'], [/dislike/i, 'g:dislike'], [/\b(practice)\b/i, 'g:practice'], [/\b(report)\b/i, 'g:report'], [/\b(recent|history|last)\b/i, 'g:recent'], [/\b(copied|copy|original)\b/i, 'g:copied'], [/\b(creator|user|friend|account|follow)/i, 'g:user'], [/\b(secret|vault|chamber)\b/i, 'g:door'], [/\b(reward|claim)/i, 'g:reward'], [/\b(score|rank|best)\b/i, 'g:score'], [/\b(object|objects|editor)\b/i, 'g:object'], [/\b(setting|option|config|volume|quality)\b/i, 'g:quality'], [/\b(count|total|number|amount)\b/i, 'g:stats'], [/\b(jump)/i, 'g:jumps'], [/\b(death|died)/i, 'g:death'], [/\b(complete|finished|beat)/i, 'g:trophy2'], [/\b(unlock)/i, 'g:unlock'], [/\b(info|version|id)\b/i, 'g:info'], [/\b(add|new|create)\b/i, 'g:plus']];
	const gcIcon = (e) => { const t = e.alias + ' ' + e.key; for (const [re, ic] of GC_RULES) if (re.test(t)) return ic; return e.group ? 'g:folder' : e.type === 'bool' ? 'g:reward' : e.type === 'number' ? 'g:stats' : e.type === 'empty' ? 'g:quality' : 'g:info'; };
  const STAT_ICON = { 22: 'orbs', 12: 'usercoin', 8: 'secretcoin', 28: 'moon', 5: 'demon', 3: 'star', 4: 'star', 15: 'u:daily', 7: 'u:mappack', 40: 'u:gauntlet', 14: 'orbs', 16: 'fire', 17: 'ice', 18: 'poison', 19: 'shadow', 20: 'lava', 21: 'key', 43: 'goldkey', 23: 'earth', 24: 'blood', 25: 'metal', 26: 'light', 27: 'soul', 29: 'diamondshard', 13: 'diamonds', 6: 'star', 1: 'u:replay', 2: 'attempts', 9: 'death_skullIcon_001', 10: 'GJ_likesIcon_001', 11: 'u:rate', 41: 'u:lists', 42: 'diffIcon_05_btn_001', 30: 'u:pathicon1', 31: 'u:pathicon2', 32: 'u:pathicon3', 33: 'u:pathicon4', 34: 'u:pathicon5', 35: 'u:pathicon6', 36: 'u:pathicon7', 37: 'u:pathicon8', 38: 'u:pathicon9', 39: 'u:pathicon10' };
  const TOP_ICON = { valueKeeper: 'u:gear', unlockValueKeeper: 'u:unlock', GS_value: 'u:stats', GS_completed: 'i:completes', GS_3: 'i:usercoin', GS_4: 'i:coin', GS_5: 'u:mappack', GS_6: 'u:shop', GS_11: 'i:chest', GS_19: 'i:chest', GS_20: 'i:key', GS_30: 'i:wraith', GS_21: 'u:dailyreward', GS_25: 'i:chest', GS_31: 'i:moon', GS_12: 'u:reward', GS_15: 'u:reward', GS_26: 'u:path', GS_27: 'u:lists', GLM_01: 'i:star', GLM_03: 'u:hammer', GLM_10: 'u:daily', GLM_16: 'u:gauntlet', GLM_18: 'u:mappack', GLM_19: 'u:mappack', GLM_21: 'u:lists', GLM_22: 'u:lists', LLM_01: 'u:creator', LLM_03: 'u:lists', reportedAchievements: 'u:ach', customObjectDict: 'u:hsv' };
  const KEY_RULES = [[/\b(gold|event) keys?\b/i, 'i:goldkey'], [/\bdemon keys?\b/i, 'i:key'], [/treasure room/i, 'u:vault'], [/wraith/i, 'i:wraith'], [/diamond shard/i, 'i:diamondshard'], [/shard|fire|ice|poison|lava|shadow/i, null], [/demon/i, 'i:demon'], [/diamond/i, 'i:diamonds'], [/orb/i, 'i:orbs'], [/coin/i, 'i:coin'], [/star/i, 'i:star'], [/moon/i, 'i:moon'], [/music|song/i, 'u:music'], [/sfx|sound/i, 'u:sfx'], [/daily/i, 'u:daily'], [/weekly/i, 'u:weekly'], [/event/i, 'u:event'], [/gauntlet/i, 'u:gauntlet'], [/chest/i, 'i:chest'], [/like/i, 'u:likebtn'], [/download/i, 'i:download'], [/time|day/i, 'i:time'], [/attempt/i, 'i:attempts'], [/lock/i, 'u:lock'], [/user|account|name|player/i, 'u:profile']];
  const ACH_RULES = [[/shardFire/, 'i:fire'], [/shardIce/, 'i:ice'], [/shardPoison/, 'i:poison'], [/shardShadow/, 'i:shadow'], [/shardLava/, 'i:lava'], [/shardEarth/, 'i:earth'], [/shardBlood/, 'i:blood'], [/shardMetal/, 'i:metal'], [/shardLight/, 'i:light'], [/shardSoul/, 'i:soul'], [/shard/, 'i:fire'], [/usercoins/, 'i:usercoin'], [/demoncoin|coins/, 'i:secretcoin'], [/stars/, 'i:star'], [/diamonds/, 'i:diamonds'], [/demon/, 'i:demon'], [/mappacks/, 'u:mappack'], [/daily/, 'u:dailyreward'], [/gauntlets/, 'u:epic'], [/like/, 'u:likebtn'], [/rate/, 'u:rate'], [/follow|friends/, 'u:profile'], [/submit|creator/, 'u:hammer'], [/secret/, 'u:vault'], [/attempt/, 'i:attempts'], [/jump/, 'u:replay'], [/special/, 'u:warn'], [/moreGames|facebook|youtube|twitter/, 'u:share'], [/level/, 'u:play']];
  const HINT_ICON = [[/Fire shard/, 'i:fire'], [/Ice shard/, 'i:ice'], [/Poison shard/, 'i:poison'], [/Shadow shard/, 'i:shadow'], [/Lava shard/, 'i:lava'], [/Earth shard/, 'i:earth'], [/Blood shard/, 'i:blood'], [/Metal shard/, 'i:metal'], [/Light shard/, 'i:light'], [/Soul shard/, 'i:soul'], [/Demon key/, 'i:key'], [/Gold key/, 'i:goldkey'], [/^Orbs/, 'i:orbs'], [/^Diamonds/, 'i:diamonds']];
  const PLAYER_ICON = { playerFrame: 'u:profile', playerShip: 'u:profile', playerName: 'u:profile', playerUserID: 'u:profile', bgVolume: 'u:music', sfxVolume: 'u:sfx', playerUDID: 'u:lock', GJA_001: 'u:profile', GJA_002: 'u:lock', GJA_005: 'u:lock', GJA_003: 'u:profile', secretNumber: 'u:vault', hasRP: 'u:safe', hasDRP: 'i:demon', playerColor: 'u:color', playerColor2: 'u:color', playerColor3: 'u:color', playerStreak: 'u:hsv', playerShipStreak: 'u:hsv', playerDeathEffect: 'u:warn' };
  const titleCase = (s) => String(s).replace(/(^|[\s(\/-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  function iconFor(e) {
    if (!e) return '';
    if (e.ic) return e.ic;
    if (/^(_isArr|kCEK)$/.test(e.key)) return gcIcon(e);
    if (e.depth === 0 && PLAYER_ICON[e.key]) return PLAYER_ICON[e.key];
    if (e.depth === 1 && e.parent.startsWith('/reportedAchievements')) { for (const [re, ic] of ACH_RULES) if (re.test(e.key)) return ic; return 'u:ach'; }
    if (e.depth === 1 && e.parent.startsWith('/GS_completed')) return /^gdemon|^ddemon|^demon/.test(e.key) ? 'i:demon' : /star/.test(e.key) ? 'i:star' : /^pack/.test(e.key) ? 'u:mappack' : /^d/.test(e.key) ? 'u:dailyreward' : /^g/.test(e.key) ? 'u:gauntlet' : /^n_/.test(e.key) ? 'i:completes' : 'u:check';
    if (e.depth === 1 && e.parent.startsWith('/valueKeeper')) return /^(i|ball|ship|bird|dart|robot|spider|swing|jetpack|special|death|c\d+)_/.test(e.key) ? 'u:shop' : gcIcon(e);
    if (e.depth === 1 && e.parent.startsWith('/unlockValueKeeper')) return /demon key 1/i.test(e.alias) ? 'i:bluekey' : /demon key 2/i.test(e.alias) ? 'i:greenkey' : /demon key 3/i.test(e.alias) ? 'i:orangekey' : /wraith/i.test(e.alias) ? 'i:wraith' : /treasure room/i.test(e.alias) ? 'u:vault' : 'u:unlock';
    if (e.parent === STATS_PARENT && STAT_ICON[e.key]) return STAT_ICON[e.key].includes(':') ? STAT_ICON[e.key] : 'i:' + STAT_ICON[e.key];
    const top = (e.id.split('/')[1] || '').split('#')[0];
    if (e.depth === 0) return TOP_ICON[e.key] || (e.group ? 'u:folder' : 'u:gear');
    if (/^(LLM_01|GLM_03)#\d+$/.test(e.parent.split('/')[1] || '') && /^k_\d+$/.test(e.key)) return 'u:level';
    if (/^\d+$/.test(e.key) && e.parent === STATS_PARENT) return 'u:stats';
    for (const [re, ic] of KEY_RULES) if (re.test(e.alias + ' ' + e.key)) return ic || gcIcon(e);
    return gcIcon(e);
  }
  /* icons are shown only for things you edit (game items, stats, icons, achievements...), never for generic UI */
  const KEEP_IC = /^(i:|u:(ach|gauntlet|mappack|daily|dailyreward|level|color|hsv|shop|path\w*)$)/;
  const editIcon = (e) => { const ic = iconFor(e); return ic && KEEP_IC.test(ic) ? ic : ''; };
  const hintHtml = (e) => { const h = GDAliases.hint ? GDAliases.hint(e) : ''; if (!h) return ''; const hi = HINT_ICON.find(([re]) => re.test(h)); return `<span class="val-hint">${hi ? GDI(hi[1], 16) : ''}${esc(h)}</span>`; };
  const PROG_TOPS = new Set(['GLM_01', 'GLM_03', 'GLM_10', 'GLM_16']);
  const isLevelDict = (e) => e.group && e.depth === 1 && PROG_TOPS.has((e.parent.split('/')[1] || '').split('#')[0]);
  function rowHtml(e, i, start, quiet) {
    const q = state.qTerm, n = quiet ? 999 : i - start;
    const cls = [e.group ? 'group' : '', (state.enter && n < 14) || state.anim.has(e.id) ? 'enter' : '', e.id === state.flashId || state.flashSet.has(e.id) ? 'flash' : '', state.sel.has(e.id) ? 'selected' : ''].filter(Boolean).join(' ');
    const indent = state.flat ? 0 : e.depth;
    const open = e.group && !state.collapsed.has(e.id);
    const chev = e.group ? `<button class="chev${open ? ' open' : ''}" aria-label="${open ? 'Collapse' : 'Expand'} group" aria-expanded="${open}"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>` : state.flat ? '' : '<span class="chev"></span>';
    const gs = e.group ? gcounts.get(e.id) : null;
    const shown = e.group ? `${e.count} items${gs && gs[1] ? `<span class="sel-note">${gs[1].toLocaleString()} selected</span>` : ''}` : e.value.length > MAX_SHOWN ? e.value.slice(0, MAX_SHOWN) + '…' : e.value;
    const box = e.group
      ? (gs && gs[0] ? `<input type="checkbox" class="sel-box grp-box" aria-label="Select everything in ${esc(e.key)}"${gs[1] === gs[0] ? ' checked' : ''}${gs[1] > 0 && gs[1] < gs[0] ? ' data-ind="1"' : ''}>` : '')
      : `<input type="checkbox" class="sel-box" aria-label="Select ${esc(e.key)}"${state.sel.has(e.id) ? ' checked' : ''}>`;
    return `<tr class="${cls}" data-id="${esc(e.id)}" style="--d:${n * 24}ms">
      <td class="sel-col">${box}</td>
      <td><div class="kcell" style="padding-left:calc(${indent} * var(--ind, 18px))" title="${esc((e.alias ? e.alias + '\n' : '') + 'Key: ' + e.key + '\nPath: ' + e.id.replace(/#\d+/g, ''))}">${chev}${liveIcon(e) || (editIcon(e) ? `<span class="kic">${GDI(editIcon(e), 26)}</span>` : '')}<div class="kt"><div class="key-name">${hl(e.key, q)}</div>${e.alias ? `<div class="key-alias">${hl(titleCase(e.alias), q)}</div>` : ''}</div></div></td>
      <td class="value-cell"${e.group ? '' : ` title="${esc(e.value.slice(0, 600))}"`}>${e.group ? shown + (isLevelDict(e) ? '<button class="insp" data-prog="1">Edit Progress</button>' : '') : (e.key === 'k4' && e.value.length > 20 ? '<button class="insp" data-insp="1">Edit Level</button>' : '') + hl(shown, q) + hintHtml(e)}</td>
      <td class="type-col"><span class="type-tag ${e.type}">${e.type}</span></td>
      <td><div class="row-actions">${e.group ? ICON.add : ICON.copy + ICON.edit}${ICON.del}</div></td></tr>`;
  }

  /* ---- virtual list ----
     Only the rows near the viewport exist in the DOM. Scrolling does NOT rebuild the table:
       - the rendered window is only moved when the viewport gets close to its edge (hysteresis),
       - the move is incremental: rows that stay are kept, only the rows entering/leaving are touched,
       - group checkbox counts are cached and only recomputed when data/selection change (force).
     A forced render (data, selection, resize) rebuilds the window once. */
  const SPACER = (cls, px) => `<tr class="spacer ${cls}" aria-hidden="true"><td colspan="5" style="height:${px}px"></td></tr>`;
  function syncRow() {
    const wrap = $('#tableWrap'), r = parseFloat(getComputedStyle(wrap).getPropertyValue('--row')) || 48;
    const changed = r !== ROW; ROW = r;
    HEAD = wrap.querySelector('thead')?.offsetHeight || HEAD;
    return changed;
  }
  function applyBoxes(root) { for (const b of root.querySelectorAll('[data-ind]')) b.indeterminate = true; }
  function render(force) {
    const wrap = $('#tableWrap'), body = $('#dataBody'), n = state.view.length;
    const top = Math.max(0, wrap.scrollTop - HEAD), bottom = top + wrap.clientHeight;
    const [os, oe] = state.range;
    const first = Math.max(0, Math.floor(top / ROW)), last = Math.min(n, Math.ceil(bottom / ROW));
    /* still inside the rendered window with a little margin: nothing to do (this is the common scroll case) */
    if (!force && n && os >= 0 && first - 3 >= os && last + 3 <= oe) return;
    if (!force && n && os >= 0 && os === 0 && oe === n && first >= 0 && last <= n) return;
    const start = Math.max(0, first - BUF), end = Math.min(n, last + BUF);
    if (!force && start === os && end === oe) return;
    if (force) gcounts = groupCounts();
    const keepA = Math.max(os, start), keepB = Math.min(oe, end);
    const tsp = body.firstElementChild, bsp = body.lastElementChild;
    const incremental = !force && n && os >= 0 && keepA < keepB && tsp && tsp.classList.contains('top') && bsp && bsp.classList.contains('bot');
    if (incremental) {
      for (let i = os; i < keepA; i++) tsp.nextElementSibling.remove();
      for (let i = keepB; i < oe; i++) bsp.previousElementSibling.remove();
      if (start < keepA) { let h = ''; for (let i = start; i < keepA; i++) h += rowHtml(state.view[i], i, start, true); tsp.insertAdjacentHTML('afterend', h); }
      if (end > keepB) { let h = ''; for (let i = keepB; i < end; i++) h += rowHtml(state.view[i], i, start, true); bsp.insertAdjacentHTML('beforebegin', h); }
      tsp.firstElementChild.style.height = start * ROW + 'px';
      bsp.firstElementChild.style.height = (n - end) * ROW + 'px';
      state.range = [start, end];
      applyBoxes(body);
      return;
    }
    if (!n) { state.range = [-1, -1]; body.innerHTML = `<tr class="spacer"><td colspan="5" class="no-match">${state.entries.length ? 'No entries match your search.' : ''}</td></tr>`; }
    else {
      state.range = [start, end];
      let html = SPACER('top', start * ROW);
      for (let i = start; i < end; i++) html += rowHtml(state.view[i], i, start);
      body.innerHTML = html + SPACER('bot', (n - end) * ROW);
      applyBoxes(body);
    }
    state.enter = false; state.anim.clear(); state.flashId = null; state.flashSet.clear();
  }

  function chrome() {
    const leaves = state.view.reduce((a, e) => a + (e.group ? 0 : 1), 0);
    $('#fileName').textContent = state.fileName;
    $('#fileMeta').textContent = `${state.total.toLocaleString()} values${state.undo.length ? ' · edited' : ''}`;
    $('#resultText').textContent = state.flat ? `${leaves.toLocaleString()} of ${state.total.toLocaleString()} values` : `${state.total.toLocaleString()} values`;
    const groups = state.entries.some((e) => e.group), anyOpen = state.entries.some((e) => e.group && !state.collapsed.has(e.id));
    const folding = !groups || state.flat;
    $('#collapseBtn').hidden = $('#openBtn').hidden = folding;
    $('#collapseBtn').disabled = !anyOpen; $('#openBtn').disabled = state.entries.every((e) => !e.group || !state.collapsed.has(e.id));
    document.title = (isDirty() ? '• ' : '') + 'GDSaveEditor';
    $('#quickBtn').hidden = !state.byId.has(STATS_PARENT);
    $('#levelsBtn').hidden = !state.byId.has(STATS_PARENT);
    $('#gauntletsBtn').hidden = !state.byId.has(STATS_PARENT);
    $('#unlockBtn').hidden = !state.byId.has('/valueKeeper#0');
    $('#iconKitBtn').hidden = true;
    $('#undoBtn').disabled = !state.undo.length; $('#redoBtn').disabled = !state.redo.length;
    selChrome(); warnChrome();
  }
  const MOD_KEYS = ['hasRP', 'hasDRP', 'isMod'];
  const modFlags = () => state.entries.filter((e) => e.depth === 0 && !e.group && MOD_KEYS.includes(e.key) && e.value !== '' && e.value !== '0' && e.value !== 'false');
  function warnChrome() {
    const flags = state.warnHidden ? [] : modFlags();
    $('#warnBar').hidden = !flags.length;
    if (flags.length) $('#warnText').textContent = `This save has moderator flags set (${flags.map((e) => `${e.key} = ${e.value}`).join(', ')}). They give comment-deleting and rating tools in the game. Reset them if you did not expect this.`;
  }
  const shownLeaves = () => state.view.filter((e) => !e.group);
  function selChrome() {
    for (const id of state.sel) if (!state.byId.has(id)) state.sel.delete(id);
    const n = state.sel.size, shown = shownLeaves(), inView = shown.filter((e) => state.sel.has(e.id)).length;
    if (!drag) $('#selBar').hidden = !n; /* keep the layout still while a sweep is in progress */
    let sum = '';
    if (n && n <= 5000) { let t = 0, ok = true; for (const id of state.sel) { const e = state.byId.get(id); const v = e && e.value !== '' ? Number(e.value) : NaN; if (!Number.isFinite(v)) { ok = false; break; } t += v; } if (ok) sum = ` · Σ ${t.toLocaleString(undefined, { maximumFractionDigits: 4 })}`; }
    $('#selCount').textContent = `${n.toLocaleString()} selected${sum}`;
    const all = $('#selAll'); all.checked = !!shown.length && inView === shown.length; all.indeterminate = inView > 0 && inView < shown.length;
    $('#selVisibleBtn').disabled = !shown.length || inView === shown.length;
  }
  function refresh(resetScroll) {
    computeView();
    const wrap = $('#tableWrap'); syncRow();
    if (resetScroll) wrap.scrollTop = 0; else wrap.scrollTop = Math.min(wrap.scrollTop, Math.max(0, state.view.length * ROW - wrap.clientHeight));
    chrome(); render(true);

  }
  function reindex() {
    state.byId = new Map(state.entries.map((e) => [e.id, e]));
    state.total = state.entries.reduce((a, e) => a + (e.group ? 0 : 1), 0);
  }

    const bump = (item, d) => { const g = state.byId.get(item.parent); if (g) g.count += d; };
  const directOf = (items) => items.filter((x) => x.parent === items[0].parent && x.depth === items[0].depth).length;
  const leavesOf = (items) => items.reduce((n, e) => n + (e.group ? 0 : 1), 0);
  function blockOf(item) {
    const index = state.entries.indexOf(item);
    let end = index + 1;
    while (end < state.entries.length && state.entries[end].depth > item.depth) end++;
    return { index, items: state.entries.slice(index, end) };
  }
  function insertBlock(op) {
    state.entries.splice(op.index, 0, ...op.items);
    for (const it of op.items) state.byId.set(it.id, it);
    state.total += leavesOf(op.items); bump(op.items[0], directOf(op.items));
  }
  function removeBlock(op) {
    const i = state.entries.indexOf(op.items[0]);
    if (i >= 0) state.entries.splice(i, op.items.length);
    for (const it of op.items) state.byId.delete(it.id);
    state.total -= leavesOf(op.items); bump(op.items[0], -directOf(op.items));
  }
  function record(op) { state.undo.push(op); if (state.undo.length > 200) state.undo.shift(); state.redo = []; }
  function apply(op, undo) {
    if (op.t === 'batch') {
      const list = undo ? op.ops.slice().reverse() : op.ops;
      for (const o of list) apply(o, undo);
    } else if (op.t === 'multi') {
      for (const x of op.edits) { const e = state.byId.get(x.id); if (!e) continue; e.value = undo ? x.old : x.new; e.type = classify(e.tag, e.value); state.flashSet.add(e.id); }
    } else if (op.t === 'edit') {
      const e = state.byId.get(op.id); if (!e) return;
      e.value = undo ? op.old : op.new; e.type = classify(e.tag, e.value); state.flashId = e.id;
    } else if ((op.t === 'del') === undo) insertBlock(op);
    else removeBlock(op);
  }
  function step(from, to, undo) {
    const op = from.pop(); if (!op) return;
    apply(op, undo); to.push(op); refresh();
  }

    function toggleGroup(g) {
    const opening = state.collapsed.has(g.id);
    if (opening) state.collapsed.delete(g.id); else state.collapsed.add(g.id);
    computeView();
    if (opening) {
      const i = state.view.indexOf(g);
      for (let j = i + 1; j <= i + 12 && state.view[j] && state.view[j].depth > g.depth; j++) state.anim.add(state.view[j].id);
    }
    chrome(); render(true);
  }
  $('#collapseBtn').addEventListener('click', () => {
    state.collapsed = new Set(state.entries.filter((e) => e.group).map((e) => e.id));
    refresh(true);
  });
  $('#openBtn').addEventListener('click', () => {
    state.collapsed = new Set();
    refresh(true);
  });

  async function openFile(file) {
    if (!file) return;
    try {
      const { xml, container } = await GDCodec.decode(await file.arrayBuffer());
      loadDecoded(xml, container, file.name);
    } catch (err) { toast(err.message || 'Unable to read this file'); }
  }
  /* shared by openFile() */
  function loadDecoded(xml, container, fileName) {
    const entries = parse(xml);
    state.sel = new Set(); state.lastSel = null; state.warnHidden = false; state.savedLen = 0; state.prevStats = new Map();
    Object.assign(state, { fileName, xml, container, entries, undo: [], redo: [], q: '', type: 'all', focusId: null, enter: true, collapsed: new Set(entries.filter((e) => e.group && e.depth >= 1).map((e) => e.id)) });
    reindex();
    $('#searchInput').value = ''; $('#typeFilter').value = 'all';
    const first = !document.body.classList.contains('has-file');
    if (first) { $('#dropZone').classList.add('out'); setTimeout(() => ($('#dropZone').hidden = true), 380); }
    document.body.classList.add('has-file');
    const panel = $('#dataPanel'); panel.hidden = false; panel.classList.remove('in'); void panel.offsetWidth; panel.classList.add('in');
    refresh(true); toast(`Decoded ${state.total.toLocaleString()} values`);
  }

  function buildXml() {
    const doc = new DOMParser().parseFromString(state.xml, 'application/xml'), root = rootOf(doc), dicts = new Map([['', root]]);
    walk(root, '', 0, ({ id, keyNode, valueNode }) => {
      const e = state.byId.get(id);
      if (!e || e.added) { keyNode.remove(); valueNode.remove(); return false; }
      if (e.group) { dicts.set(id, valueNode); return; }
      const tag = tagOf(valueNode);
      if (['t', 'f', 'true', 'false'].includes(tag)) {
        const want = e.value === 'true' ? 't' : 'f';
        if (tag !== want) valueNode.replaceWith(doc.createElement(want));
      } else if (valueNode.textContent !== e.value) valueNode.textContent = e.value;
      return false;
    });
    for (const e of state.entries) {
      const parent = e.added && dicts.get(e.parent); if (!parent) continue;
      const sample = Array.from(parent.children).find(isKey) || Array.from(root.querySelectorAll('k, key'))[0];
      const keyNode = doc.createElement(sample ? tagOf(sample) : 'k'); keyNode.textContent = e.key;
      const valueNode = doc.createElement(e.group ? tagOf([...doc.getElementsByTagName('*')].find((n) => n !== root && isDict(n)) || root) : e.type === 'bool' ? (e.value === 'true' ? 't' : 'f') : e.tag);
      if (!e.group && e.type !== 'bool') valueNode.textContent = e.value;
      parent.append(keyNode, valueNode);
      if (e.group) dicts.set(e.id, valueNode);
    }
    return '<?xml version="1.0"?>' + new XMLSerializer().serializeToString(doc.documentElement);
  }
  function xmlToJson(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const conv = (n) => {
      const tag = tagOf(n);
      if (isDict(n)) {
        const o = {}, kids = Array.from(n.children);
        for (let i = 0; i < kids.length; i++) {
          if (!isKey(kids[i]) || !kids[i + 1]) continue;
          let k = kids[i].textContent || '', c = 2; const base = k;
          while (k in o) k = `${base}#${c++}`;
          o[k] = conv(kids[++i]);
        }
        return o;
      }
      if (tag === 't' || tag === 'true') return true;
      if (tag === 'f' || tag === 'false') return false;
      const v = n.textContent ?? '';
      if (tag === 'i' || tag === 'r') { const x = Number(v); return v.trim() !== '' && Number.isFinite(x) && (tag === 'r' || Number.isSafeInteger(x)) ? x : v; }
      return v;
    };
    return JSON.stringify(conv(rootOf(doc)), null, 2);
  }
  function download(bytes, name, mime) {
    afterExport();
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: mime })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const baseName = () => state.fileName.replace(/\.[^.]+$/, '') || 'save';

    $('#dataBody').addEventListener('click', (ev) => {
    const tr = ev.target.closest('tr[data-id]'); if (!tr) return;
    const item = state.byId.get(tr.dataset.id); if (!item) return;
    if (ev.target.closest('.sel-col')) {
      ev.preventDefault();
      if (ev.detail === 0) { const t = rowTarget(item); toggleSel(item, t.on, false); } /* keyboard (Space) */
      return;
    }
    if (ev.target.closest('[data-prog]')) return openProg(item);
    if (ev.target.closest('.copy')) return copyText(item.value, 'Value copied');
    if (ev.target.closest('.add')) return openAdd(item.id);
    if (ev.target.closest('.delete')) {
      tr.classList.add('leaving');
      setTimeout(() => {
        const op = { t: 'del', ...blockOf(item) };
        record(op); apply(op, false); refresh();
        toast(item.group ? `Group deleted (${leavesOf(op.items).toLocaleString()} values)` : 'Entry deleted');
      }, 220);
    } else if (item.group && item.depth === 0 && /^reportedAchievements/.test(item.key) && !ev.target.closest('.chev')) openAch();
    else if (item.group) toggleGroup(item);
    else if (item.depth === 0 && kitTabFor(item.key) >= 0 && !ev.target.closest('.edit, .row-actions')) openKit(kitTabFor(item.key));
    /* phones have no double-click: a plain tap on a value row opens the editor */
    else if (ev.target.closest('.edit') || (phone.matches && !ev.target.closest('.row-actions, .chev, .insp'))) {
      state.editingId = item.id; $('#editKey').value = item.key; $('#editValue').value = item.value;
      $('#editTitle .ttxt').textContent = `Edit ${item.key}`; $('#editError').textContent = ''; $('#editDialog').showModal();
    }
  });
  const STAT_MAX = 2147483647;
  const isStat = (e) => !!e && !e.group && e.parent === STATS_PARENT && /^\d+$/.test(e.key);
  const normStat = (v) => { const t = String(v).trim(); return /^\d+$/.test(t) ? String(Number(t)) : t; };
  const badStat = (v) => !/^\d+$/.test(v) ? 'Stats must be whole numbers 0 or higher (no spaces, letters or decimals).' : Number(v) > STAT_MAX ? `Stats cannot exceed ${STAT_MAX.toLocaleString()} (the game stores them as a 32-bit number).` : '';
  const invalidItem = (e, v) => (isStat(e) ? badStat(v) : invalid(e.type === 'bool' ? 'b' : e.tag, v));
  const invalid = (tag, v) => tag === 'i' && !/^-?\d+$/.test(v) ? 'This value must be a whole number.'
    : tag === 'r' && !/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v) ? 'This value must be a number.'
    : tag === 'b' && !['true', 'false'].includes(v) ? 'Use true or false.' : '';

  function openAdd(parentId) {
    const groups = state.entries.filter((e) => e.group && (e.depth === 0 || e.id === parentId));
    const label = (e) => (e.alias ? `${e.key} · ${e.alias}` : e.key);
    $('#addParent').innerHTML = '<option value="">Top level</option>' + groups.map((e) => `<option value="${esc(e.id)}">${esc(e.depth ? e.id.replace(/#\d+/g, '') : label(e))}</option>`).join('');
    $('#addParent').value = parentId || '';
    $('#addKey').value = ''; $('#addValue').value = ''; $('#addBool').value = 'true'; $('#addType').value = 's';
    $('#addError').textContent = ''; syncAddType(); $('#addDialog').showModal(); $('#addKey').focus();
  }
  function syncAddType() {
    const t = $('#addType').value;
    $('#addValueWrap').hidden = t === 'd' || t === 'b'; $('#addBoolWrap').hidden = t !== 'b';
  }
  $('#addType').addEventListener('change', syncAddType);
  $('#addKeyBtn').addEventListener('click', () => openAdd(''));
  $('#addForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveAddBtn') return;
    ev.preventDefault();
    const parentId = $('#addParent').value, parent = parentId ? state.byId.get(parentId) : null, key = $('#addKey').value.trim(), t = $('#addType').value;
    const v = t === 'b' ? $('#addBool').value : t === 'd' ? '' : $('#addValue').value;
    const bad = !key ? 'Enter a key name.'
      : state.entries.some((e) => e.parent === parentId && e.key === key) ? 'This group already has a key with that name.'
      : invalid(t, v);
    if (bad) { $('#addError').textContent = bad; return; }
    $('#addDialog').close();
    const id = `${parentId}/${key}#0`, alias = GDAliases.of(parentId, key, parent ? parent.depth + 1 : 0);
    const tag = t === 'b' ? (v === 'true' ? 't' : 'f') : t === 'd' ? tagOf(rootOf(new DOMParser().parseFromString(state.xml, 'application/xml'))) : t;
    const base = { id, key, depth: parent ? parent.depth + 1 : 0, parent: parentId, alias, kl: key.toLowerCase(), al: alias.toLowerCase(), tag, added: true };
    const item = t === 'd' ? { ...base, group: true, type: 'group', value: '', count: 0 } : { ...base, group: false, value: v, type: classify(tag, v) };
    let index = state.entries.length;
    if (parent) index = blockOf(parent).index + blockOf(parent).items.length;
    const op = { t: 'add', index, items: [item] };
    record(op); apply(op, false);
    state.collapsed.delete(parentId); state.q = ''; state.type = 'all'; state.focusId = null; state.flashId = id;
    $('#searchInput').value = ''; $('#typeFilter').value = 'all';
    refresh();
    const at = state.view.indexOf(item), wrap = $('#tableWrap');
    if (at >= 0) { wrap.scrollTop = Math.max(0, at * ROW - wrap.clientHeight / 2); state.flashId = id; render(true); }
    toast(`Added ${key}`);
  });

  $('#editForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveEditBtn') return;
    ev.preventDefault();
    const item = state.byId.get(state.editingId); if (!item) return;
    const v = isStat(item) ? normStat($('#editValue').value) : $('#editValue').value;
    const bad = invalidItem(item, v);
    if (bad) { $('#editError').textContent = bad; return; }
    $('#editDialog').close();
    if (v === item.value) return;
    const op = { t: 'edit', id: item.id, old: item.value, new: v };
    record(op); apply(op, false); refresh(); toast('Value updated');
  });
  /* ---- dark / light theme ---- */
  $('#themeBtn').addEventListener('click', () => {
    const light = document.documentElement.dataset.theme !== 'light';
    if (light) document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
    document.querySelector('meta[name=theme-color]').content = light ? '#f1f3ee' : '#101112';
    try { localStorage.setItem('gdse-theme', light ? 'light' : 'dark'); } catch (e) {}
  });
  /* ---- moderator flag safety ---- */
  $('#warnHideBtn').addEventListener('click', () => { state.warnHidden = true; warnChrome(); });
  $('#warnFixBtn').addEventListener('click', () => {
    const edits = modFlags().map((e) => ({ id: e.id, old: e.value, new: e.type === 'bool' ? 'false' : '0' }));
    if (!edits.length) return;
    const op = { t: 'multi', edits }; record(op); apply(op, false); refresh(); toast('Moderator flags reset');
  });

  /* ---- multi-select + bulk edit ---- */
  /* leaves inside a group */
  const groupLeaves = (g) => { const { items } = blockOf(g); return items.filter((x) => !x.group); };
  /* what a click on this row's checkbox should do: select (on) or deselect */
  function rowTarget(item) {
    if (!item.group) return { on: !state.sel.has(item.id) };
    const l = groupLeaves(item);
    return { on: !(l.length && l.every((x) => state.sel.has(x.id))) };
  }
  /* ids covered by the rows between two view indexes; groups pull in all of their leaves */
  function rangeIds(a, b) {
    const ids = [], lo = Math.max(0, Math.min(a, b)), hi = Math.min(state.view.length - 1, Math.max(a, b));
    for (let i = lo; i <= hi; i++) {
      const e = state.view[i];
      if (!e.group) ids.push(e.id);
      else for (const x of groupLeaves(e)) ids.push(x.id);
    }
    return ids;
  }
  function toggleSel(item, on, range) {
    const b = state.view.indexOf(item);
    if (range && state.lastSel && state.lastSel !== item.id) {
      const a = state.view.findIndex((e) => e.id === state.lastSel);
      if (a >= 0 && b >= 0) {
        for (const id of rangeIds(a, b)) on ? state.sel.add(id) : state.sel.delete(id);
        state.lastSel = item.id; selChrome(); return render(true);
      }
    }
    for (const id of item.group ? groupLeaves(item).map((x) => x.id) : [item.id]) on ? state.sel.add(id) : state.sel.delete(id);
    state.lastSel = item.id; selChrome(); render(true);
  }

  /* ---- hold a checkbox and drag up or down to sweep-select (auto-scrolls near the edges) ---- */
  let drag = null;
  const headH = () => HEAD;
  function idxAt(y) {
    const wrap = $('#tableWrap'), r = wrap.getBoundingClientRect();
    const i = Math.floor((y - r.top + wrap.scrollTop - headH()) / ROW);
    return Math.max(0, Math.min(state.view.length - 1, i));
  }
  function dragApply() {
    const { a, b, on, base } = drag;
    state.sel = new Set(base);
    for (const id of rangeIds(a, b)) on ? state.sel.add(id) : state.sel.delete(id);
    selChrome(); render(true);
  }
  function dragMove() {
    const b = idxAt(drag.y);
    if (b === drag.b) return false;
    drag.b = b; drag.moved = true; dragApply(); return true;
  }
  function dragTick() {
    if (!drag) return;
    const wrap = $('#tableWrap'), r = wrap.getBoundingClientRect(), top = r.top + headH(), edge = 44;
    let dy = 0;
    if (drag.y < top + edge) dy = -Math.ceil(Math.min(1, (top + edge - drag.y) / edge) * 22);
    else if (drag.y > r.bottom - edge) dy = Math.ceil(Math.min(1, (drag.y - (r.bottom - edge)) / edge) * 22);
    if (dy) wrap.scrollTop += dy;
    if (!dragMove() && dy) render(false);
    drag.raf = requestAnimationFrame(dragTick);
  }
  function dragEnd(ev) {
    if (!drag) return;
    cancelAnimationFrame(drag.raf);
    if (ev && ev.type === 'pointerup') { drag.y = ev.clientY; dragMove(); }
    const last = state.view[drag.b];
    if (last) state.lastSel = last.id;
    document.body.classList.remove('sel-dragging');
    try { getSelection().removeAllRanges(); } catch (e) {}
    drag = null; selChrome(); render(true);
  }
  $('#dataBody').addEventListener('pointerdown', (ev) => {
    if (drag || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    const td = ev.target.closest('td.sel-col'); if (!td) return;
    const tr = td.closest('tr[data-id]'); if (!tr) return;
    const item = state.byId.get(tr.dataset.id); if (!item) return;
    if (item.group && !td.querySelector('.sel-box')) return;
    ev.preventDefault();
    const a = state.view.indexOf(item); if (a < 0) return;
    if (ev.shiftKey && state.lastSel) return toggleSel(item, rowTarget(item).on, true);
    drag = { a, b: a, on: rowTarget(item).on, base: new Set(state.sel), y: ev.clientY, moved: false, raf: 0 };
    try { $('#tableWrap').setPointerCapture(ev.pointerId); } catch (e) {}
    document.body.classList.add('sel-dragging');
    dragApply();
    drag.raf = requestAnimationFrame(dragTick);
  });
  $('#tableWrap').addEventListener('pointermove', (ev) => { if (drag) { drag.y = ev.clientY; ev.preventDefault(); dragMove(); } });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) $('#tableWrap').addEventListener(t, dragEnd);
  window.addEventListener('blur', dragEnd);
  document.addEventListener('selectstart', (ev) => { if (drag) ev.preventDefault(); });

  function selectShown(on) {
    for (const e of shownLeaves()) on ? state.sel.add(e.id) : state.sel.delete(e.id);
    selChrome(); render(true);
  }
  $('#selAll').addEventListener('change', (e) => selectShown(e.target.checked));
  $('#selVisibleBtn').addEventListener('click', () => selectShown(true));
  $('#selInvertBtn').addEventListener('click', invertSel);
  $('#selDeleteBtn').addEventListener('click', deleteSel);
  function invertSel() {
    const pool = state.flat ? shownLeaves() : state.entries.filter((e) => !e.group);
    for (const e of pool) state.sel.has(e.id) ? state.sel.delete(e.id) : state.sel.add(e.id);
    selChrome(); render(true);
  }
  function deleteSel() {
    const items = selItems(); if (!items.length) return;
    const ops = [];
    for (const it of items) { const op = { t: 'del', ...blockOf(it) }; apply(op, false); ops.push(op); }
    state.redo = []; state.undo.push({ t: 'batch', ops }); if (state.undo.length > 200) state.undo.shift();
    state.sel.clear(); state.lastSel = null; refresh();
    toast(`Deleted ${items.length.toLocaleString()} value${items.length === 1 ? '' : 's'} · Undo brings them back`);
  }
  $('#selClearBtn').addEventListener('click', () => { state.sel.clear(); state.lastSel = null; selChrome(); render(true); });

  const selItems = () => state.entries.filter((e) => !e.group && state.sel.has(e.id));
  const isNum = (e) => e.type === 'number' && Number.isFinite(Number(e.value));
  const isInt = (e) => e.tag === 'i' || (e.tag !== 'r' && /^-?\d+$/.test(e.value));
  function bulkPlan() {
    const items = selItems(), mode = $('#bulkMode').value, allBool = items.length && items.every((e) => e.type === 'bool');
    const raw = allBool ? $('#bulkBool').value : $('#bulkValue').value, plan = [], skipped = [];
    const operand = Number(raw);
    for (const e of items) {
      let v;
      if (mode === 'set') v = isStat(e) ? normStat(raw) : raw;
      else {
        if (!isNum(e)) { skipped.push(e); continue; }
        const cur = Number(e.value);
        v = String(mode === 'add' ? cur + operand : mode === 'sub' ? cur - operand : cur * operand);
        if (isStat(e)) { const r = Math.round(Number(v)); if (!Number.isSafeInteger(r)) { skipped.push(e); continue; } v = String(Math.min(STAT_MAX, Math.max(0, r))); }
        else if (isInt(e)) { const r = Math.round(Number(v)); if (!Number.isSafeInteger(r)) { skipped.push(e); continue; } v = String(r); }
        else if (!Number.isFinite(Number(v))) { skipped.push(e); continue; }
      }
      if (invalidItem(e, v)) { skipped.push(e); continue; }
      if (v !== e.value) plan.push({ id: e.id, old: e.value, new: v });
    }
    return { items, plan, skipped, mode, raw };
  }
  function bulkSync() {
    const items = selItems(), nums = items.filter(isNum).length, allBool = items.length && items.every((e) => e.type === 'bool');
    const mode = $('#bulkMode');
    for (const o of mode.options) if (o.value !== 'set') o.disabled = !nums;
    if (!nums && mode.value !== 'set') mode.value = 'set';
    $('#bulkBoolWrap').hidden = !(allBool && mode.value === 'set'); $('#bulkValueWrap').hidden = allBool && mode.value === 'set';
    $('#bulkValue').placeholder = mode.value === 'set' ? '' : 'Number';
    const { plan, skipped, raw, mode: m } = bulkPlan();
    $('#bulkPreview').textContent = m !== 'set' && (raw.trim() === '' || !Number.isFinite(Number(raw))) ? 'Enter a number.'
      : `Will change ${plan.length.toLocaleString()} value${plan.length === 1 ? '' : 's'}${skipped.length ? `, skip ${skipped.length.toLocaleString()} (not valid for that type)` : ''}.`;
    $('#bulkError').textContent = '';
  }
  function openBulk() {
    const items = selItems(); if (!items.length) return;
    const c = { number: 0, text: 0, bool: 0, empty: 0 }; for (const e of items) c[e.type]++;
    $('#bulkTitle .ttxt').textContent = `Edit ${items.length.toLocaleString()} values`;
    $('#bulkInfo').textContent = [c.number && `${c.number.toLocaleString()} numbers`, c.text && `${c.text.toLocaleString()} text`, c.bool && `${c.bool.toLocaleString()} booleans`, c.empty && `${c.empty.toLocaleString()} empty`].filter(Boolean).join(' · ');
    $('#bulkMode').value = 'set'; $('#bulkValue').value = ''; $('#bulkBool').value = 'true';
    bulkSync(); $('#bulkDialog').showModal();
  }
  $('#bulkEditBtn').addEventListener('click', openBulk);
  for (const id of ['#bulkMode', '#bulkValue', '#bulkBool']) { $(id).addEventListener('input', bulkSync); $(id).addEventListener('change', bulkSync); }
  $('#bulkForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveBulkBtn') return;
    ev.preventDefault();
    const { plan, skipped, mode, raw } = bulkPlan();
    if (mode !== 'set' && (raw.trim() === '' || !Number.isFinite(Number(raw)))) { $('#bulkError').textContent = 'Enter a number.'; return; }
    if (!plan.length) { $('#bulkError').textContent = skipped.length ? 'The value is not valid for the selected entries.' : 'Nothing would change.'; return; }
    $('#bulkDialog').close();
    const op = { t: 'multi', edits: plan };
    record(op); apply(op, false); refresh();
    toast(`Updated ${plan.length.toLocaleString()} value${plan.length === 1 ? '' : 's'}${skipped.length ? ` · skipped ${skipped.length.toLocaleString()}` : ''}`);
  });


  /* ---- quick stats editor ---- */
  const QUICK = [
    ['Currency', [14, 22, 13, 29, 21, 43, 28, 6, 12, 8]],
    ['Progress', [5, 3, 4, 15, 7, 40, 41, 42, 11, 10, 9, 1, 2]],
    ['Shards', [16, 17, 18, 19, 20, 23, 24, 25, 26, 27]],
    ['Path progress', [30, 31, 32, 33, 34, 35, 36, 37, 38, 39]]
  ];
  const statsGroup = () => state.byId.get(STATS_PARENT);
  const statEntry = (k) => state.entries.find((e) => e.parent === STATS_PARENT && e.key === String(k) && !e.group);
  const QMAX = 2147483647, SHARDS = [16, 17, 18, 19, 20, 23, 24, 25, 26, 27];
  const qInputs = () => [...$('#quickBody').querySelectorAll('input[data-key]')];
  const qNum = (inp) => Number(normStat(inp.value)) || 0;
  const qItem = (k, value, old, extraCls = '') => {
    const label = GDAliases.STATS[k] || `Stat ${k}`;
    return `<div class="quick-item${extraCls}" data-search="${esc((label + ' key ' + k).toLowerCase())}"><label><span>${GDI(STAT_ICON[k] || '', 22)}${esc(label)} <small>key ${k}</small></span>` +
      `<input class="field" type="text" inputmode="numeric" data-key="${k}" data-old="${esc(old)}" value="${esc(value)}" placeholder="not set" autocomplete="off"></label>` +
      `<span class="qbtns"><button type="button" class="qb" data-qa="+1000">+1K</button><button type="button" class="qb" data-qa="+100000">+100K</button><button type="button" class="qb" data-qa="+1000000">+1M</button><button type="button" class="qb" data-qa="max">Max</button><button type="button" class="qb" data-qa="zero">0</button><button type="button" class="qb" data-qa="reset" title="Undo my edit of this field">↺</button></span></div>`;
  };
  function qMark() {
    let n = 0; const add = $('#quickMode').value === 'add';
    for (const inp of qInputs()) {
      const v = normStat(inp.value), ch = add ? v !== '' && v !== '0' : v !== '' && v !== inp.dataset.old;
      inp.closest('.quick-item').classList.toggle('changed', ch); if (ch) n++;
    }
    $('#quickChanged').textContent = n ? `${n} changed` : 'No changes';
  }
  function qApply(inp, act) {
    const add = $('#quickMode').value === 'add', old = Number(inp.dataset.old) || 0, base = add ? qNum(inp) : (normStat(inp.value) === '' ? old : qNum(inp));
    let v;
    if (act === 'reset') v = add ? '' : inp.dataset.old;
    else if (act === 'zero') v = add ? '' : '0';
    else if (act === 'max') v = String(add ? QMAX - old : QMAX);
    else v = String(Math.min(QMAX, base + Number(act)));
    inp.value = v;
  }
  function qPreset(name) {
    const add = $('#quickMode').value === 'add', by = (k) => qInputs().find((i) => i.dataset.key === String(k));
    const each = (keys, fn) => keys.forEach((k) => { const i = by(k); if (i) fn(i); });
    if (name === 'maxcur') each([14, 29, 21], (i) => qApply(i, 'max'));
    else if (name === 'shards1000') each(SHARDS, (i) => { i.value = String(add ? Math.max(0, 1000 - (Number(i.dataset.old) || 0)) : 1000); });
    else if (name === 'shards+100') each(SHARDS, (i) => qApply(i, '+100'));
    else if (name === 'shards0') each(SHARDS, (i) => qApply(i, 'zero'));
    else if (name === 'reset') qInputs().forEach((i) => qApply(i, 'reset'));
    qMark();
  }
  const QUICK_ICON = { Currency: 'i:diamonds', Progress: 'i:star', Shards: 'i:fire', 'Path progress': 'u:pathicon1', 'Other stats': 'u:stats', 'Added fields': 'u:plus' };
  function openQuick() {
    if (!statsGroup()) return toast('This file has no GS_value stats (open CCGameManager.dat)');
    const known = new Set(QUICK.flatMap(([, k]) => k.map(String)));
    const other = state.entries.filter((x) => x.parent === STATS_PARENT && !x.group && x.alias && /^\d+$/.test(x.key) && !known.has(x.key) && Number.isFinite(Number(x.value))).map((x) => Number(x.key)).sort((p, q) => p - q);
    $('#quickBody').innerHTML = [...QUICK, ...(other.length ? [['Other stats', other]] : [])].map(([title, keys]) => `<section class="quick-sec"><h3 class="quick-title">${esc(title)}</h3><div class="quick-grid">` + keys.map((k) => {
      const e = statEntry(k); return qItem(k, e ? e.value : '', e ? e.value : '');
    }).join('') + '</div></section>').join('') + '<section class="quick-sec" id="quickCustomSec" hidden><h3 class="quick-title">Added fields</h3><div class="quick-grid" id="quickCustom"></div></section>';
    $('#quickMode').value = 'set'; $('#quickFilter').value = ''; $('#quickAddKey').value = ''; $('#quickAddVal').value = '';
    $('#quickError').textContent = ''; qMark(); $('#quickDialog').showModal();
  }
  $('#quickBody').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-qa]'); if (!b) return;
    qApply(b.closest('.quick-item').querySelector('input'), b.dataset.qa); qMark();
  });
  $('#quickBody').addEventListener('input', qMark);
  $('#quickMode').addEventListener('change', () => { for (const i of qInputs()) i.value = $('#quickMode').value === 'add' ? '' : i.dataset.old; $('#quickBody').classList.toggle('add-mode', $('#quickMode').value === 'add'); qMark(); });
  $('#quickFilter').addEventListener('input', () => {
    const f = $('#quickFilter').value.trim().toLowerCase();
    for (const it of $('#quickBody').querySelectorAll('.quick-item')) it.hidden = !!f && !it.dataset.search.includes(f);
    for (const sec of $('#quickBody').querySelectorAll('.quick-sec')) sec.hidden = sec.id === 'quickCustomSec' ? !sec.querySelector('.quick-item') : !!f && ![...sec.querySelectorAll('.quick-item')].some((i) => !i.hidden);
  });
  $('#quickPresetBtn').addEventListener('click', () => { const v = $('#quickPreset').value; if (v) qPreset(v); });
  $('#quickAddBtn').addEventListener('click', () => {
    const k = $('#quickAddKey').value.trim(), v = normStat($('#quickAddVal').value);
    if (!/^\d{1,4}$/.test(k)) return ($('#quickError').textContent = 'Stat key must be a number, e.g. 14.');
    const bad = v === '' ? '' : badStat(v); if (bad) return ($('#quickError').textContent = bad);
    $('#quickError').textContent = '';
    let inp = qInputs().find((i) => i.dataset.key === String(Number(k)));
    if (!inp) { const e = statEntry(Number(k)); $('#quickCustom').insertAdjacentHTML('beforeend', qItem(Number(k), e ? e.value : '', e ? e.value : '')); $('#quickCustomSec').hidden = false; inp = qInputs().find((i) => i.dataset.key === String(Number(k))); }
    if (v !== '') inp.value = v; inp.scrollIntoView({ block: 'center' }); inp.focus(); qMark();
  });
  /* set stats (creating missing ones in the same string format the game uses); applies and returns the ops */
  function statOps(changes) {
    const group = statsGroup(), ops = [];
    const sibling = state.entries.find((e) => e.parent === STATS_PARENT && !e.group && e.tag === 's') || state.entries.find((e) => e.parent === STATS_PARENT && !e.group && /^\d+$/.test(e.key));
    const tag = sibling ? sibling.tag : 's';
    for (const [key, v] of changes) {
      const e = statEntry(key);
      if (e) { if (e.value === v) continue; const op = { t: 'edit', id: e.id, old: e.value, new: v }; apply(op, false); ops.push(op); continue; }
      const blk = blockOf(group), id = `${STATS_PARENT}/${key}#0`, alias = GDAliases.of(STATS_PARENT, key, 1);
      const item = { id, key, depth: group.depth + 1, parent: STATS_PARENT, alias, kl: key.toLowerCase(), al: alias.toLowerCase(), tag, added: true, group: false, value: v, type: classify(tag, v) };
      const op = { t: 'add', index: blk.index + blk.items.length, items: [item] }; apply(op, false); ops.push(op);
    }
    return ops;
  }
  $('#quickBtn').addEventListener('click', openQuick);

  $('#quickForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveQuickBtn') return;
    ev.preventDefault();
    const changes = [];
    const add = $('#quickMode').value === 'add';
    for (const inp of $('#quickBody').querySelectorAll('input[data-key]')) {
      let v = normStat(inp.value); const old = inp.dataset.old;
      if (v === '' || (add && v === '0')) continue;
      const bad = badStat(v);
      if (bad) { $('#quickError').textContent = `${GDAliases.STATS[inp.dataset.key] || 'Stat ' + inp.dataset.key}: ${bad}`; inp.focus(); return; }
      if (add) v = String(Math.min(QMAX, (Number(old) || 0) + Number(v)));
      if (v === old) continue;
      changes.push([inp.dataset.key, v]);
    }
    if (!changes.length) { $('#quickError').textContent = 'Nothing to change.'; return; }
    $('#quickDialog').close();
    const ops = statOps(changes);
    state.redo = []; state.undo.push({ t: 'batch', ops }); if (state.undo.length > 200) state.undo.shift();
    refresh(); toast(`Updated ${changes.length} stat${changes.length === 1 ? '' : 's'}`);
  });


  const GAME_LEVELS = [
    ['Main levels', [[1, 'Stereo Madness'], [2, 'Back On Track'], [3, 'Polargeist'], [4, 'Dry Out'], [5, 'Base After Base'], [6, 'Cant Let Go'], [7, 'Jumper'], [8, 'Time Machine'], [9, 'Cycles'], [10, 'xStep'], [11, 'Clutterfunk'], [12, 'Theory of Everything'], [13, 'Electroman Adventures'], [14, 'Clubstep'], [15, 'Electrodynamix'], [16, 'Hexagon Force'], [17, 'Blast Processing'], [18, 'Theory of Everything 2'], [19, 'Geometrical Dominator'], [20, 'Deadlocked'], [21, 'Fingerdash'], [22, 'Dash']]],
    ['The Challenge', [[3001, 'The Challenge']]],
    ['Tower', [[5001, 'The Tower'], [5002, 'The Sewers'], [5003, 'The Cellar'], [5004, 'The Secret Hollow']]],
    ['Meltdown', [[1001, 'The Seven Seas'], [1002, 'Viking Arena'], [1003, 'Airborne Robots']]],
    ['World', [[2001, 'Payload'], [2002, 'Beast Mode'], [2003, 'Machina'], [2004, 'Years'], [2005, 'Frontlines'], [2006, 'Space Pirates'], [2007, 'Striker'], [2008, 'Embers'], [2009, 'Round 1'], [2010, 'Monster Dance Off']]],
    ['SubZero', [[4001, 'Press Start'], [4002, 'Nock Em'], [4003, 'Power Trip']]]
  ];
  const DONE_PARENT = '/GS_completed#0';

  /* ---- shared helpers that build one undo step out of many edits ---- */
  const OPS = {
    list: [],
    begin() { this.list = []; },
    rootTag() { return tagOf(rootOf(new DOMParser().parseFromString(state.xml, 'application/xml'))); },
    item(parent, key, tag, value) {
      const id = `${parent.id}/${key}#0`, alias = GDAliases.of(parent.id, key, parent.depth + 1);
      return { id, key, depth: parent.depth + 1, parent: parent.id, alias, kl: key.toLowerCase(), al: alias.toLowerCase(), tag, added: true, group: false, value, type: classify(tag, value) };
    },
    group(key) {
      let g = state.byId.get(`/${key}#0`); if (g) return g;
      const alias = GDAliases.of('', key, 0);
      g = { id: `/${key}#0`, key, depth: 0, parent: '', alias, kl: key.toLowerCase(), al: alias.toLowerCase(), tag: this.rootTag(), added: true, group: true, type: 'group', value: '', count: 0 };
      const op = { t: 'add', index: state.entries.length, items: [g] }; apply(op, false); this.list.push(op); return g;
    },
    addMany(parent, items) {
      if (!items.length) return; const b = blockOf(parent), op = { t: 'add', index: b.index + b.items.length, items }; apply(op, false); this.list.push(op);
    },
    set(e, val) { if (e.value === val) return; const op = { t: 'edit', id: e.id, old: e.value, new: val }; apply(op, false); this.list.push(op); },
    del(e) { const op = { t: 'del', ...blockOf(e) }; apply(op, false); this.list.push(op); },
    commit(msg) {
      const n = this.list.length; if (!n) { toast('Nothing to change'); return false; }
      record({ t: 'batch', ops: this.list }); this.list = []; refresh(); toast(msg(n)); return true;
    }
  };
  const kid = (g, k) => state.entries.find((e) => e.parent === g.id && e.key === k && !e.group);
  const kidsTag = (parentId, kinds, fb) => (state.entries.find((e) => e.parent === parentId && !e.group && kinds.includes(e.tag)) || {}).tag || fb;
  const levelIdOf = (g) => { const k1 = kid(g, 'k1'); if (k1 && /^\d+$/.test(k1.value)) return k1.value; const m = /(\d+)$/.exec(g.key); return m ? m[1] : ''; };
  const isOn = (e) => !!e && e.value !== '0' && e.value !== '';
  const pctOf = (v) => { v = String(v).trim(); return v === '' ? null : /^\d+$/.test(v) && Number(v) <= 100 ? String(Number(v)) : false; };

  /* coins: official levels live in GS_value as unique_<id>_<n>, other levels in GS_3 (verified) or GS_4 (pending) as <id>_<n> */
  const coinEntry = (lid, n, official) => official
    ? state.entries.find((e) => e.parent === STATS_PARENT && e.key === `unique_${lid}_${n}`)
    : state.entries.find((e) => !e.group && (e.parent === '/GS_3#0' || e.parent === '/GS_4#0') && e.key === `${lid}_${n}`);
  function setCoin(lid, n, official, want) {
    const e = coinEntry(lid, n, official);
    if (want && e) return OPS.set(e, '1');
    if (!want && e) return OPS.del(e);
    if (!want) return;
    const grp = official ? state.byId.get(STATS_PARENT) : OPS.group('GS_3'); if (!grp) return;
    OPS.addMany(grp, [OPS.item(grp, official ? `unique_${lid}_${n}` : `${lid}_${n}`, kidsTag(grp.id, ['s', 'string'], 's'), '1')]);
  }
  function setDone(id, want) {
    const g = state.byId.get(DONE_PARENT); if (!g) return;
    const e = state.entries.find((x) => x.parent === DONE_PARENT && x.key === 'n_' + id && !x.group);
    if (want && e) OPS.set(e, '1'); else if (!want && e) OPS.del(e);
    else if (want) OPS.addMany(g, [OPS.item(g, 'n_' + id, kidsTag(g.id, ['s', 'string'], 's'), '1')]);
  }
  function setPct(g, key, val) {
    const e = kid(g, key);
    if (e) OPS.set(e, val); else OPS.addMany(g, [OPS.item(g, key, kidsTag(g.id, ['i', 'integer'], 'i'), val)]);
  }

  /* ================= Level Progress (every official level: normal %, practice %, 3 coins, completed) ================= */
  const lvGroup = (id) => state.byId.get(`/GLM_01#0/${id}#0`);
  const lvRows = () => [...$('#levelsBody').querySelectorAll('tr[data-id]')];
  function lvMark() {
    let n = 0;
    for (const i of $('#levelsBody').querySelectorAll('input[data-was]')) if ((i.type === 'checkbox' ? (i.checked ? '1' : '0') : i.value.trim()) !== i.dataset.was) n++;
    $('#levelsCount').textContent = n ? `${n} changed` : 'No changes';
  }
  function openLevels() {
    const row = ([id, name]) => {
      const g = lvGroup(id), nv = g ? (kid(g, 'k19')?.value ?? '0') : '', pv = g ? (kid(g, 'k20')?.value ?? '0') : '';
      const done = isOn(state.entries.find((e) => e.parent === DONE_PARENT && e.key === 'n_' + id && !e.group));
      const coin = (n) => { const on = isOn(coinEntry(id, n, true)); return `<input type="checkbox" data-coin="${n}" data-was="${on ? 1 : 0}"${on ? ' checked' : ''} aria-label="Coin ${n}">`; };
      return `<tr data-id="${id}"><td class="lp-name">${esc(name)}</td>` +
        `<td><input class="field lp-n" type="text" inputmode="numeric" maxlength="3" data-was="${nv}" value="${nv}"${g ? '' : ' disabled title="This level has no progress entry in GLM_01"'} aria-label="Normal mode percent"></td>` +
        `<td><input class="field lp-p" type="text" inputmode="numeric" maxlength="3" data-was="${pv}" value="${pv}"${g ? '' : ' disabled title="This level has no progress entry in GLM_01"'} aria-label="Practice mode percent"></td>` +
        `<td class="lp-coins">${coin(1)}${coin(2)}${coin(3)}</td>` +
        `<td><input type="checkbox" class="lp-done" data-was="${done ? 1 : 0}"${done ? ' checked' : ''} aria-label="Completed"></td></tr>`;
    };
    $('#levelsBody').innerHTML = GAME_LEVELS.map(([title, list]) => `<section class="quick-sec"><h3 class="quick-title">${esc(title)}<button type="button" class="btn btn-quiet lv-all" data-on="1">100% All</button><button type="button" class="btn btn-quiet lv-all" data-on="0">Reset</button></h3>` +
      `<div class="lp-wrap"><table class="lp"><thead><tr><th>Level</th><th>Normal %</th><th>Practice %</th><th>Coins</th><th>Done</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div></section>`).join('');
    lvMark(); $('#levelsDialog').showModal();
  }
  $('#levelsBody').addEventListener('input', lvMark);
  $('#levelsBody').addEventListener('change', lvMark);
  $('#levelsBody').addEventListener('click', (ev) => {
    const b = ev.target.closest('.lv-all'); if (!b) return;
    const on = b.dataset.on === '1';
    for (const tr of b.closest('.quick-sec').querySelectorAll('tr[data-id]')) {
      for (const i of tr.querySelectorAll('input')) {
        if (i.disabled) continue;
        if (i.type === 'checkbox') i.checked = on; else i.value = on ? '100' : '0';
      }
    }
    lvMark();
  });
  $('#levelsAll').addEventListener('click', () => { for (const b of $('#levelsBody').querySelectorAll('.lv-all[data-on="1"]')) b.click(); });
  $('#levelsBtn').addEventListener('click', openLevels);
  $('#levelsClose').addEventListener('click', () => $('#levelsDialog').close());
  $('#levelsForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveLevelsBtn') return;
    ev.preventDefault();
    for (const i of $('#levelsBody').querySelectorAll('input.field:not(:disabled)')) if (pctOf(i.value) === false) { i.focus(); return toast('Percent must be a whole number from 0 to 100'); }
    OPS.begin();
    for (const tr of lvRows()) {
      const id = tr.dataset.id, g = lvGroup(id);
      for (const [cls, key] of [['.lp-n', 'k19'], ['.lp-p', 'k20']]) {
        const inp = tr.querySelector(cls), v = pctOf(inp.value);
        if (g && !inp.disabled && v !== null && inp.value.trim() !== inp.dataset.was) setPct(g, key, v);
      }
      for (const c of tr.querySelectorAll('[data-coin]')) if ((c.checked ? '1' : '0') !== c.dataset.was) setCoin(id, c.dataset.coin, true, c.checked);
      const d = tr.querySelector('.lp-done'); if ((d.checked ? '1' : '0') !== d.dataset.was) setDone(id, d.checked);
    }
    $('#levelsDialog').close();
    OPS.commit((n) => `Level progress updated (${n} change${n === 1 ? '' : 's'})`);
  });

  /* ================= Edit Progress on one level (GLM_01 / GLM_03 / GLM_10 / GLM_16) ================= */
  const PR = { gid: '', lid: '', official: false };
  function openProg(g) {
    PR.gid = g.id; PR.lid = levelIdOf(g); PR.official = g.parent === '/GLM_01#0';
    $('#progTitle .ttxt').textContent = (g.alias || g.key).split(' · ')[0];
    $('#progInfo').textContent = PR.lid ? `Level ID ${PR.lid}. Percent is 0 to 100. Leave a box empty to keep it.` : 'Could not find the level ID, so coins cannot be edited here.';
    $('#progNormal').value = kid(g, 'k19')?.value ?? '';
    $('#progPractice').value = kid(g, 'k20')?.value ?? '';
    for (const c of $('#progDialog').querySelectorAll('[data-coin]')) { c.checked = isOn(coinEntry(PR.lid, c.dataset.coin, PR.official)); c.disabled = !PR.lid; }
    $('#progError').textContent = ''; $('#progDialog').showModal();
  }
  $('#progForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveProgBtn') return;
    ev.preventDefault();
    const g = state.byId.get(PR.gid); if (!g) return $('#progDialog').close();
    const nv = pctOf($('#progNormal').value), pv = pctOf($('#progPractice').value);
    if (nv === false || pv === false) { $('#progError').textContent = 'Percent must be a whole number from 0 to 100.'; return; }
    OPS.begin();
    if (nv !== null) setPct(g, 'k19', nv);
    if (pv !== null) setPct(g, 'k20', pv);
    if (PR.lid) for (const c of $('#progDialog').querySelectorAll('[data-coin]')) setCoin(PR.lid, c.dataset.coin, PR.official, c.checked);
    $('#progDialog').close();
    OPS.commit((n) => `Progress updated (${n} change${n === 1 ? '' : 's'})`);
  });

  /* ================= Unlock icons and colours (valueKeeper i_<n>, ship_<n> ... c0_<n>, c1_<n>) ================= */
  const idsOf = (t) => GDIconKit.count(t).filter((n) => n > 0);
  const colorIds = () => (window.GDColorData?.colors || []).map((_, n) => n);
  const UNLOCK_SETS = [
    ['Cubes', 'i_', () => idsOf('player')], ['Ships', 'ship_', () => idsOf('ship')], ['Balls', 'ball_', () => idsOf('ball')],
    ['UFOs', 'bird_', () => idsOf('bird')], ['Waves', 'dart_', () => idsOf('dart')], ['Robots', 'robot_', () => idsOf('robot')],
    ['Spiders', 'spider_', () => idsOf('spider')], ['Swings', 'swing_', () => idsOf('swing')], ['Jetpacks', 'jetpack_', () => idsOf('jetpack')],
    ['Primary colours', 'c1_', colorIds], ['Secondary colours', 'c0_', colorIds]
  ];
  const VK = '/valueKeeper#0';
  const ukOn = (pre, n) => isOn(state.entries.find((e) => e.parent === VK && e.key === pre + n && !e.group));
  function openUnlock() {
    if (!state.byId.has(VK)) return toast('This file has no valueKeeper (open CCGameManager.dat)');
    $('#unlockBody').innerHTML = UNLOCK_SETS.map(([name, pre, ids], i) => {
      const list = ids(); let have = 0; for (const n of list) if (ukOn(pre, n)) have++;
      return `<label class="lv-row"><input type="checkbox" data-uk="${i}"><span>${esc(name)}<small>${have} / ${list.length}</small></span></label>`;
    }).join('');
    $('#unlockMode').value = 'unlock'; $('#unlockDialog').showModal();
  }
  $('#unlockBtn').addEventListener('click', openUnlock);
  $('#unlockClose').addEventListener('click', () => $('#unlockDialog').close());
  $('#unlockAll').addEventListener('click', () => { for (const c of $('#unlockBody').querySelectorAll('input')) c.checked = true; });
  $('#unlockNone').addEventListener('click', () => { for (const c of $('#unlockBody').querySelectorAll('input')) c.checked = false; });
  $('#unlockForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveUnlockBtn') return;
    ev.preventDefault();
    const vk = state.byId.get(VK), lock = $('#unlockMode').value === 'lock', tag = kidsTag(VK, ['s', 'string'], 's'), add = []; let touched = 0;
    OPS.begin();
    const picked = [...$('#unlockBody').querySelectorAll('input:checked')].map((c) => UNLOCK_SETS[Number(c.dataset.uk)]);
    if (!picked.length) { $('#unlockDialog').close(); return toast('Nothing to change'); }
    const have = new Map(); for (const e of state.entries) if (e.parent === VK && !e.group) have.set(e.key, e);
    for (const [, pre, ids] of picked) for (const n of ids()) {
      const e = have.get(pre + n);
      if (lock) { if (e) { OPS.del(e); touched++; } } else if (e) { if (e.value !== '1') touched++; OPS.set(e, '1'); } else { add.push(OPS.item(vk, pre + n, tag, '1')); touched++; }
    }
    OPS.addMany(vk, add);
    $('#unlockDialog').close();
    OPS.commit(() => `${lock ? 'Locked' : 'Unlocked'} ${touched} item${touched === 1 ? '' : 's'}`);
  });


  /* ---- complete gauntlets: each gauntlet is 5 online levels, completed levels are GS_completed/c_<levelID> ---- */
  const GAUNTLETS = [
    [1, 'Fire', 'fire', ['27732941', '28200611', '27483789', '28225110', '27448202']],
    [2, 'Ice', 'ice', ['20635816', '28151870', '25969464', '24302376', '27399722']],
    [3, 'Poison', 'poison', ['28179535', '29094196', '29071134', '26317634', '12107595']],
    [4, 'Shadow', 'shadow', ['26949498', '26095850', '27973097', '27694897', '26070995']],
    [5, 'Lava', 'lava', ['18533341', '28794068', '28127292', '4243988', '28677296']],
    [6, 'Bonus', 'bonus', ['28255647', '27929950', '16437345', '28270854', '29394058']],
    [7, 'Chaos', 'chaos', ['25886024', '4259126', '26897899', '7485599', '19862531']],
    [8, 'Demon', 'demon', ['18025697', '23189196', '27786218', '27728679', '25706351']],
    [9, 'Time', 'time', ['40638411', '32614529', '31037168', '40937291', '35165900']],
    [10, 'Crystal', 'crystal', ['37188385', '35280911', '37187779', '36301959', '36792656']],
    [11, 'Magic', 'magic', ['37269362', '29416734', '36997718', '39853981', '39853458']],
    [12, 'Spike', 'spike', ['27873500', '34194741', '34851342', '36500807', '39749578']],
    [13, 'Monster', 'monster', ['43908596', '41736289', '42843431', '44063088', '44131636']],
    [14, 'Doom', 'doom', ['38427291', '38514054', '36966088', '38398923', '36745142']],
    [15, 'Death', 'death', ['44121158', '43923301', '43537990', '33244195', '35418014']],
    [16, 'Forest', 'new01', ['105693414', '86517581', '92149907', '95484955', '106517747']],
    [18, 'Force', 'new03', ['37925002', '68048356', '110772842', '15619194', '90809996']],
    [19, 'Spooky', 'new04', ['75191065', '64856159', '122545424', '126600303', '84330334']],
    [21, 'Water', 'new06', ['57871639', '82135935', '81764520', '80044470', '92971865']],
    [22, 'Haunted', 'new07', ['110679874', '110398067', '108372523', '70511594', '82977900']],
    [23, 'Acid', 'new08', ['128992032', '127028328', '124602136', '105524765', '83158255']],
    [25, 'Power', 'new10', ['91791295', '63521554', '88500687', '112995381', '76421638']],
    [29, 'Halloween', 'new14', ['75243812', '57953054', '102341639', '97472588', '85257263']],
    [30, 'Treasure', 'new15', ['119731730', '113352688', '116662608', '91446593', '109446115']],
    [32, 'Spider', 'new17', ['131860273', '131048791', '133405788', '144576348', '111342843']],
    [33, 'Gem', 'new18', ['95594512', '112290936', '69954089', '115528545', '92275315']],
    [34, 'Inferno', 'new19', ['91380905', '68790607', '75603568', '57066554', '49941534']],
    [35, 'Portal', 'new20', ['75101593', '62995779', '93878047', '71496773', '58964029']],
    [36, 'Strange', 'new21', ['68265721', '41092171', '99230232', '96419926', '78878411']],
    [37, 'Fantasy', 'new22', ['92555035', '94887416', '85219434', '89465157', '82357008']],
    [38, 'Christmas', 'new23', ['41429267', '66057230', '113410989', '58968008', '66001175']],
    [40, 'Mystery', 'new25', ['39113837', '64896078', '95819007', '56026863', '94266027']],
    [41, 'Cursed', 'new26', ['96732638', '70680001', '69487890', '89886591', '8660411']],
    [42, 'Cyborg', 'new27', ['82261821', '97102482', '28165621', '103877520', '108627188']],
    [43, 'Castle', 'new28', ['80218929', '95436164', '64302902', '65044525', '66960655']],
    [44, 'Grave', 'new29', ['75214901', '151374505', '151423673', '151475804', '75289880']],
    [46, 'World', 'new31', ['83313115', '83325036', '83302544', '83325083', '81451870']],
    [47, 'Galaxy', 'new32', ['83294687', '83323867', '83320529', '83315343', '83324930']],
    [48, 'Universe', 'new33', ['83323273', '83025300', '83296274', '83256789', '83323659']],
    [49, 'Discord', 'new34', ['89521875', '90475659', '90117883', '88266256', '88775556']],
    [50, 'Split', 'new35', ['90459731', '90475597', '90471222', '90251922', '90475473']],
    [51, 'NCS I', 'ncs01', ['110715909', '110774313', '110665441', '110610038', '109432148']],
    [52, 'NCS II', 'ncs02', ['110681124', '110774310', '110638716', '110473393', '110774330']],
    [53, 'Space', 'space', ['116270632', '115688378', '116203102', '116284755', '116285912']],
    [54, 'Cosmos', 'cosmos', ['116116117', '116285414', '116250952', '116284799', '116285948']],
    [55, 'Random', 'random', ['129492004', '128386467', '127896329', '129492597', '129408642']],
    [56, 'Chance', 'chance', ['129492629', '129456456', '129487213', '129307974', '129491597']],
    [60, 'Love', 'love', ['60679881', '45937808', '78096064', '114485646', '126939667']],
    [61, 'Duality', 'duality', ['145628243', '146183176', '146189840', '146115357', '146190903']],
    [62, 'Paradox', 'paradox', ['146035236', '145748548', '146173235', '146119098', '146120577']]
  ];
  const cEntry = (lvl) => state.entries.find((e) => e.parent === DONE_PARENT && e.key === 'c_' + lvl && !e.group);
  const cDone = (lvl) => { const e = cEntry(lvl); return !!e && e.value !== '0' && e.value !== ''; };
  const gDone = (g) => g[3].every(cDone);
  const gInputs = () => [...$('#gauntletGrid').querySelectorAll('.gaunt')];
  function gPaint() {
    const on = gInputs().filter((b) => b.classList.contains('on')).length;
    const changed = gInputs().filter((b) => b.classList.contains('on') !== (b.dataset.was === '1')).length;
    $('#gauntletInfo').textContent = `${on} of ${GAUNTLETS.length} selected` + (changed ? ` · ${changed} changed` : '');
  }
  function openGauntlets() {
    $('#gauntletGrid').innerHTML = GAUNTLETS.map((g, i) => `<button type="button" class="gaunt${gDone(g) ? ' on' : ''}" data-i="${i}" data-was="${gDone(g) ? 1 : 0}" aria-pressed="${gDone(g)}" title="${esc(g[1])} (${g[0]})"><img src="resources/gauntlets/${g[2]}.png" alt="" loading="lazy" draggable="false"><span>${esc(g[1])}</span></button>`).join('');
    gPaint(); $('#gauntletsDialog').showModal();
  }
  $('#gauntletGrid').addEventListener('click', (ev) => {
    const b = ev.target.closest('.gaunt'); if (!b) return;
    b.classList.toggle('on'); b.setAttribute('aria-pressed', b.classList.contains('on')); gPaint();
  });
  $('#gauntletAll').addEventListener('click', () => { gInputs().forEach((b) => b.classList.add('on')); gPaint(); });
  $('#gauntletNone').addEventListener('click', () => { gInputs().forEach((b) => b.classList.remove('on')); gPaint(); });
  $('#gauntletsBtn').addEventListener('click', openGauntlets);
  $('#gauntletsClose').addEventListener('click', () => $('#gauntletsDialog').close());
  $('#gauntletsForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveGauntletsBtn') return;
    ev.preventDefault();
    const group = state.byId.get(DONE_PARENT); if (!group) { toast('This save has no completed-levels list'); return; }
    const sibling = state.entries.find((e) => e.parent === DONE_PARENT && !e.group), tag = sibling ? sibling.tag : 's';
    const ops = []; let total = 0;
    for (const b of gInputs()) {
      const g = GAUNTLETS[Number(b.dataset.i)], want = b.classList.contains('on'); if (want) total++;
      if (want === (b.dataset.was === '1')) continue;
      for (const lvl of g[3]) {
        const e = cEntry(lvl);
        if (want && e) { if (!cDone(lvl)) { const op = { t: 'edit', id: e.id, old: e.value, new: '1' }; apply(op, false); ops.push(op); } }
        else if (want) {
          const blk = blockOf(state.byId.get(DONE_PARENT)), key = 'c_' + lvl, id = `${DONE_PARENT}/${key}#0`, alias = GDAliases.of(DONE_PARENT, key, 1);
          const item = { id, key, depth: group.depth + 1, parent: DONE_PARENT, alias, kl: key.toLowerCase(), al: alias.toLowerCase(), tag, added: true, group: false, value: '1', type: classify(tag, '1') };
          const op = { t: 'add', index: blk.index + blk.items.length, items: [item] }; apply(op, false); ops.push(op);
        } else if (e) { const op = { t: 'del', ...blockOf(e) }; apply(op, false); ops.push(op); }
      }
    }
    $('#gauntletsDialog').close();
    if (!ops.length) return toast('Nothing to change');
    state.redo = []; state.undo.push({ t: 'batch', ops }); if (state.undo.length > 200) state.undo.shift();
    refresh(); toast(`Updated gauntlets (${total} completed)`);
  });


  /* ---- live icons: the player's own icon (and achievement rewards) drawn with the save's colours ---- */
  const KIT_KEY = { playerFrame: 0, playerShip: 1, playerBall: 2, playerBird: 3, playerDart: 4, playerRobot: 5, playerSpider: 6, playerSwing: 7, playerJetpack: 8 };
  const KIT_COLOR_KEYS = new Set(['playerColor', 'playerColor2', 'playerColor3', 'playerGlow', 'playerIconType']);
  const KIT_FIELD = ['playerFrame', 'playerShip', 'playerBall', 'playerBird', 'playerDart', 'playerRobot', 'playerSpider', 'playerSwing', 'playerJetpack'];
  const KIT_TYPE = ['player', 'ship', 'ball', 'bird', 'dart', 'robot', 'spider', 'swing', 'jetpack'];
  const kitTabFor = (key) => key in KIT_KEY ? KIT_KEY[key] : KIT_COLOR_KEYS.has(key) ? Math.min(8, Math.max(0, topInt('playerIconType', 1))) : -1;
  const ownOpts = () => { const s = topInt('playerColor2', 3), g = topInt('playerColor3', -1); return { primary: topInt('playerColor', 0), secondary: s, glow: g === -1 ? s : g, glowOn: topInt('playerGlow', 0) > 0 }; };
  const ACH_BY_ID = new Map((window.GDAch || []).map((r) => [r[0], r]));
  const REWARD_TYPE = { icon: 'player', ship: 'ship', ball: 'ball', bird: 'bird', dart: 'dart', robot: 'robot', spider: 'spider', swing: 'swing', jetpack: 'jetpack' };
  const UNLOCK_PREFIX = { icon: 'i_', ship: 'ship_', ball: 'ball_', bird: 'bird_', dart: 'dart_', robot: 'robot_', spider: 'spider_', swing: 'swing_', jetpack: 'jetpack_', color: 'c1_', color2: 'c0_', special: 'special_' };
  const achId = (k) => String(k).replace(/^geometry\.ach\./, '');
  const liveCv = (t, n, px, cls) => `<canvas class="live ${cls || ''}" data-t="${t}" data-n="${n}" width="${px * 2}" height="${px * 2}" style="width:${px}px;height:${px}px"></canvas>`;
  function rewardHtml(r, px, cls) {
    if (!r) return '';
    if (REWARD_TYPE[r[3]]) return liveCv(REWARD_TYPE[r[3]], r[4], px, cls);
    if (r[3] === 'color' || r[3] === 'color2') { const c = GDIconKit.COLORS[r[4]]; return c ? `<span class="swatch ${cls || ''}" style="background:rgb(${c});width:${px - 8}px;height:${px - 8}px" title="Colour ${r[4]}"></span>` : ''; }
    if (r[3] === '') return `<span class="rw-coin ${cls || ''}" title="Secret coin">${GDI('i:secretcoin', px - 8)}</span>`;
    if (r[3] === 'death') return `<span class="rw-text" title="Death effect ${r[4]}">FX ${r[4]}</span>`;
    return '';
  }
  function liveIcon(e) {
    if (e.group) return '';
    if (e.depth === 0 && e.key in KIT_KEY) return `<span class="kic own">${liveCv(KIT_TYPE[KIT_KEY[e.key]], topInt(e.key, 1), 36)}</span>`;
    if (e.depth === 0 && KIT_COLOR_KEYS.has(e.key)) { const i = kitTabFor(e.key); return `<span class="kic own">${liveCv(KIT_TYPE[i], topInt(KIT_FIELD[i], 1), 36)}</span>`; }
    if (e.depth === 1 && e.parent.startsWith('/valueKeeper')) {
      const m = /^(i|ship|ball|bird|dart|robot|spider|swing|jetpack)_(\d+)$/.exec(e.key), c = /^c([01])_(\d+)$/.exec(e.key);
      if (m) return `<span class="kic own">${liveCv(m[1] === 'i' ? 'player' : m[1], Number(m[2]), 36)}</span>`;
      if (c && GDIconKit.COLORS[c[2]]) return `<span class="kic own"><span class="swatch" style="background:rgb(${GDIconKit.COLORS[c[2]]});width:28px;height:28px" title="${c[1] === '1' ? 'Primary' : 'Secondary'} colour ${c[2]}"></span></span>`;
    }
    if (e.depth === 1 && e.parent.startsWith('/reportedAchievements')) { const h = rewardHtml(ACH_BY_ID.get(achId(e.key)), 36); return h ? `<span class="kic own">${h}</span>` : ''; }
    return '';
  }
  function paintLive(root) {
    const o = ownOpts();
    (root || document).querySelectorAll('canvas.live').forEach((cv) => {
      const sig = [cv.dataset.t, cv.dataset.n, o.primary, o.secondary, o.glow, o.glowOn].join();
      if (cv.dataset.sig === sig) return; cv.dataset.sig = sig;
      GDIconKit.draw(cv, cv.dataset.t, Number(cv.dataset.n), o, cv.width);
    });
  }
  new MutationObserver(() => paintLive($('#dataBody'))).observe($('#dataBody'), { childList: true, subtree: true });

  /* ---- achievements: reportedAchievements/<id> = completed; rewards are drawn in the achievement's icon ---- */
  const ACH_CATS = [
    ['Levels', /^(level|mdlevel|subzero|world|v2\.|v3\.)/], ['Towers and map packs', /^(tower|mappacks|gauntlets)/], ['Stars and moons', /^(stars|moons)/],
    ['Coins', /^(coins|usercoins|mdcoin|demoncoin)/], ['Demons and insane', /^(demon\d|insane)/], ['Diamonds and shards', /^(diamonds|shard)/],
    ['Paths', /^path/], ['Daily and lists', /^(daily|lists)/], ['Online and social', /^(like|rate|follow|friends|submit|creator|custom|hyped|moreGames|facebook|youtube|twitter|steam)/],
    ['Play stats', /^(jump|attempt)/], ['Secrets', /^(secret|special|v\d\.secret)/]
  ];
  const achCat = (id) => { for (let i = 0; i < ACH_CATS.length; i++) if (ACH_CATS[i][1].test(id)) return i; return ACH_CATS.length; };
  const AG = { cat: 0, q: '', filter: 'all', want: new Map(), was: new Map() };
  const achGroup = () => state.entries.find((e) => e.group && e.depth === 0 && /^reportedAchievements/.test(e.key));
  let achIdx = new Map();
  const achIndex = () => { const g = achGroup(); achIdx = new Map(); if (g) for (const e of state.entries) if (e.parent === g.id && !e.group) achIdx.set(achId(e.key), e); };
  const achEntry = (id) => achIdx.get(id);
  function achRows() {
    const q = AG.q.trim().toLowerCase();
    return (window.GDAch || []).filter((r) => (AG.cat === ACH_CATS.length + 1 || achCat(r[0]) === AG.cat) && (!q || (r[1] + ' ' + r[2] + ' ' + r[0]).toLowerCase().includes(q))
      && (AG.filter === 'all' || (AG.filter === 'done') === !!AG.want.get(r[0])));
  }
  function achCatsHtml() {
    const all = window.GDAch || [], names = ACH_CATS.map((c) => c[0]).concat(['Other', 'All']);
    return names.map((n, i) => {
      const list = i === names.length - 1 ? all : all.filter((r) => achCat(r[0]) === i); if (!list.length) return '';
      const d = list.filter((r) => AG.want.get(r[0])).length;
      return `<button type="button" class="ach-cat${AG.cat === i ? ' on' : ''}" data-i="${i}"><span>${n}</span><em>${d}/${list.length}</em></button>`;
    }).join('');
  }
  function achPaint() {
    const rows = achRows();
    $('#achList').innerHTML = rows.map((r) => {
      const on = !!AG.want.get(r[0]), rw = rewardHtml(r, 44, on ? '' : 'locked');
      return `<button type="button" class="ach-row${on ? ' on' : ''}" data-id="${esc(r[0])}" aria-pressed="${on}"><span class="ach-ic">${rw || '<i class="ach-none"></i>'}</span><span class="ach-tx"><b>${esc(r[1])}</b><small>${esc(r[2])}</small></span><span class="ach-box" aria-hidden="true"></span></button>`;
    }).join('') || '<p class="ach-empty">No achievements match</p>';
    $('#achCats').innerHTML = achCatsHtml();
    const total = (window.GDAch || []).length, done = [...AG.want.values()].filter(Boolean).length;
    const changed = [...AG.want].filter(([k, v]) => v !== AG.was.get(k)).length;
    $('#achInfo').textContent = `${done} of ${total} completed` + (changed ? ` · ${changed} changed` : '');
    paintLive($('#achList'));
  }
  function openAch() {
    if (!achGroup()) return toast('This save has no achievements list');
    achIndex(); AG.want = new Map(); AG.was = new Map(); AG.q = ''; AG.filter = 'all'; AG.cat = 0; $('#achSearch').value = '';
    (window.GDAch || []).forEach((r) => { const e = achEntry(r[0]), v = !!e && e.value !== '0' && e.value !== ''; AG.want.set(r[0], v); AG.was.set(r[0], v); });
    [...$('#achFilter').children].forEach((b) => b.classList.toggle('on', b.dataset.f === 'all'));
    achPaint(); $('#achDialog').showModal();
  }
  $('#achList').addEventListener('click', (ev) => { const b = ev.target.closest('.ach-row'); if (!b) return; AG.want.set(b.dataset.id, !AG.want.get(b.dataset.id)); const on = AG.want.get(b.dataset.id); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); const rw = b.querySelector('.locked, .live, .swatch'); if (rw) rw.classList.toggle('locked', !on); achCounts(); });
  function achCounts() {
    const total = (window.GDAch || []).length, done = [...AG.want.values()].filter(Boolean).length, changed = [...AG.want].filter(([k, v]) => v !== AG.was.get(k)).length;
    $('#achInfo').textContent = `${done} of ${total} completed` + (changed ? ` · ${changed} changed` : '');
    $('#achCats').innerHTML = achCatsHtml();
  }
  $('#achCats').addEventListener('click', (ev) => { const b = ev.target.closest('.ach-cat'); if (!b) return; AG.cat = Number(b.dataset.i); achPaint(); $('#achList').scrollTop = 0; });
  $('#achSearch').addEventListener('input', (ev) => { AG.q = ev.target.value; achPaint(); });
  $('#achFilter').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; AG.filter = b.dataset.f; [...$('#achFilter').children].forEach((x) => x.classList.toggle('on', x === b)); achPaint(); });
  const achSetShown = (v) => { achRows().forEach((r) => AG.want.set(r[0], v)); achPaint(); };
  $('#achAll').addEventListener('click', () => achSetShown(true));
  $('#achNone').addEventListener('click', () => achSetShown(false));
  $('#achClose').addEventListener('click', () => $('#achDialog').close());
  $('#achForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveAchBtn') return;
    ev.preventDefault();
    const group = achGroup(); if (!group) return; achIndex();
    const sibling = state.entries.find((e) => e.parent === group.id && !e.group);
    const tag = sibling ? sibling.tag : 's', val = sibling && sibling.value !== '0' && sibling.value !== '' ? sibling.value : '100';
    const prefix = sibling ? (/^geometry\.ach\./.test(sibling.key) ? 'geometry.ach.' : '') : 'geometry.ach.';
    const ops = [], newlyDone = [];
    for (const [id, want] of AG.want) {
      if (want === AG.was.get(id)) continue;
      if (want) newlyDone.push(id);
      const e = achEntry(id);
      if (want && e) { const op = { t: 'edit', id: e.id, old: e.value, new: val }; apply(op, false); ops.push(op); }
      else if (want) {
        const blk = blockOf(group), key = prefix + id, nid = `${group.id}/${key}#0`, alias = GDAliases.of(group.id, key, group.depth + 1);
        const item = { id: nid, key, depth: group.depth + 1, parent: group.id, alias, kl: key.toLowerCase(), al: alias.toLowerCase(), tag, added: true, group: false, value: val, type: classify(tag, val) };
        const op = { t: 'add', index: blk.index + blk.items.length, items: [item] }; apply(op, false); ops.push(op);
      } else if (e) { const op = { t: 'del', ...blockOf(e) }; apply(op, false); ops.push(op); }
    }
    if ($('#achUnlock').checked && newlyDone.length) {
      const vk = state.entries.find((e) => e.group && e.depth === 0 && e.key === 'valueKeeper');
      if (vk) {
        const have = new Set(state.entries.filter((e) => e.parent === vk.id && !e.group).map((e) => e.key)), items = [];
        for (const id of newlyDone) {
          const r = ACH_BY_ID.get(id), pre = r && UNLOCK_PREFIX[r[3]]; if (!pre || r[4] < 0) continue;
          const key = pre + r[4]; if (have.has(key)) continue; have.add(key);
          const nid = `${vk.id}/${key}#0`, alias = GDAliases.of(vk.id, key, vk.depth + 1);
          items.push({ id: nid, key, depth: vk.depth + 1, parent: vk.id, alias, kl: key.toLowerCase(), al: alias.toLowerCase(), tag: 's', added: true, group: false, value: '1', type: classify('s', '1') });
        }
        if (items.length) { const blk = blockOf(vk), op = { t: 'add', index: blk.index + blk.items.length, items }; apply(op, false); ops.push(op); }
      }
    }
    $('#achDialog').close();
    if (!ops.length) return toast('Nothing to change');
    state.redo = []; state.undo.push({ t: 'batch', ops }); if (state.undo.length > 200) state.undo.shift();
    refresh(); toast(`Updated ${ops.length} achievement${ops.length === 1 ? '' : 's'}`);
  });

  /* ---- icon kit: pick icons and colours (keys playerFrame, playerShip, ... playerColor, playerColor2, playerColor3, playerGlow) ---- */
  const KIT_TYPES = [
    ['player', 'Cube', 'playerFrame', 0], ['ship', 'Ship', 'playerShip', 1], ['ball', 'Ball', 'playerBall', 2], ['bird', 'UFO', 'playerBird', 3], ['dart', 'Wave', 'playerDart', 4],
    ['robot', 'Robot', 'playerRobot', 5], ['spider', 'Spider', 'playerSpider', 6], ['swing', 'Swing', 'playerSwing', 7], ['jetpack', 'Jetpack', 'playerJetpack', 8]
  ];
  const kit = { tab: 1, sel: {}, was: {}, colors: {}, wasColors: {}, glowOn: false, wasGlow: false, ver: 0, order: 'new', bg: 0, fire: 1, wasFire: 1, fr: 0, timer: 0 };
  const topEntry = (key) => { const any = state.entries.find((e) => ['playerName', 'playerColor', 'playerFrame'].includes(e.key) && !e.group); return state.entries.find((e) => !e.group && e.key === key && (!any || e.parent === any.parent)); };
  const topInt = (key, def) => { const e = topEntry(key); const n = e ? parseInt(e.value, 10) : NaN; return Number.isFinite(n) ? n : def; };
  function setTop(key, value, ops) {
    value = String(value);
    const e = topEntry(key);
    if (e) { if (e.value === value) return; const op = { t: 'edit', id: e.id, old: e.value, new: value }; apply(op, false); ops.push(op); return; }
    const sib = state.entries.find((x) => ['playerColor', 'playerName', 'playerFrame'].includes(x.key) && !x.group); if (!sib) return;
    const alias = GDAliases.of(sib.parent, key, sib.depth), tag = 'i';
    const item = { id: `${sib.parent === '' || sib.parent === '/' ? '' : sib.parent}/${key}#0`, key, depth: sib.depth, parent: sib.parent, alias, kl: key.toLowerCase(), al: alias.toLowerCase(), tag, added: true, group: false, value, type: classify(tag, value) };
    const op = { t: 'add', index: state.entries.indexOf(sib) + 1, items: [item] }; apply(op, false); ops.push(op);
  }
  const KIT_UNLOCK = { player: 'cube', bird: 'ufo', dart: 'wave', ball: 'ball' };
  const kitTip = (t, n) => { const u = window.GDColorData?.unlocks?.[KIT_UNLOCK[t[0]] || t[0]]?.[n]; return `${t[1]} #${n}` + (u ? ` · ${u[0]}${u[2] ? ' (unobtainable)' : ''}: ${u[1]}` : ''); };
  const kitType = () => KIT_TYPES[kit.tab];
  const kitOpts = () => { const c = kit.colors; return { primary: c.primary, secondary: c.secondary, glow: c.glow === -1 ? c.secondary : c.glow, glowOn: kit.glowOn }; };
  const kitSeen = new Set();
  const kitObserver = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) { kitSeen.add(en.target); kitDrawCell(en.target); } else kitSeen.delete(en.target); }), { root: null, rootMargin: '200px' }) : null;
  function kitDrawCell(cv) {
    if (cv.dataset.ver === String(kit.ver)) return; cv.dataset.ver = kit.ver;
    GDIconKit.draw(cv, cv.dataset.type, Number(cv.dataset.n), kitOpts(), 64);
  }
  function kitPreview() {
    const t = kitType(), n = kit.sel[t[0]];
    const fireOn = t[0] === 'ship' && kit.fire >= 2 && GDIconKit.FIRE[kit.fire];
    GDIconKit.draw($('#kitBig'), t[0], n, { ...kitOpts(), fire: fireOn ? { t: kit.fire, f: kit.fr } : null }, 160);
    $('#kitFire').hidden = t[0] !== 'ship';
    $('#kitFire').querySelectorAll('.fire-opt').forEach((b) => b.classList.toggle('on', Number(b.dataset.f) === kit.fire));
    $('#kitName').textContent = kitTip(t, n);
    $('#kitModes').innerHTML = KIT_TYPES.map((x, i) => `<button type="button" class="kit-mode${i === kit.tab ? ' on' : ''}" data-i="${i}" title="${x[1]} #${kit.sel[x[0]]}"><canvas data-m="${x[0]}" width="48" height="48"></canvas></button>`).join('');
    $('#kitModes').querySelectorAll('canvas').forEach((cv) => GDIconKit.draw(cv, cv.dataset.m, kit.sel[cv.dataset.m], kitOpts(), 48));
    const changed = KIT_TYPES.filter((x) => kit.sel[x[0]] !== kit.was[x[0]]).length + ['primary', 'secondary', 'glow'].filter((k) => kit.colors[k] !== kit.wasColors[k]).length + (kit.glowOn !== kit.wasGlow ? 1 : 0) + (kit.fire !== kit.wasFire ? 1 : 0);
    $('#kitInfo').textContent = changed ? `${changed} change${changed === 1 ? '' : 's'}` : 'No changes';
  }
  function kitFrame() {
    const t = kitType(); if (t[0] !== 'ship' || !GDIconKit.FIRE[kit.fire]) return;
    GDIconKit.draw($('#kitBig'), 'ship', kit.sel.ship, { ...kitOpts(), fire: { t: kit.fire, f: kit.fr } }, 160);
  }
  $('#kitFire').addEventListener('click', (ev) => { const b = ev.target.closest('.fire-opt'); if (!b) return; kit.fire = Number(b.dataset.f); kitPreview(); });
  $('#kitDialog').addEventListener('close', () => clearInterval(kit.timer));
  function kitRecolor() {
    kit.ver++; kitPreview();
    kitSeen.forEach(kitDrawCell);
    [...$('#kitColors').querySelectorAll('.kit-row')].forEach((row) => {
      const v = kit.colors[row.dataset.ch];
      row.querySelectorAll('.sw').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === v));
      row.querySelector('input').value = String(v);
    });
  }
  function kitGrid() {
    const t = kitType(), list = GDIconKit.count(t[0]);
    kitSeen.forEach((c) => kitObserver && kitObserver.unobserve(c)); kitSeen.clear();
    $('#kitGrid').innerHTML = list.map((n) => `<button type="button" class="kit-cell${n === kit.sel[t[0]] ? ' on' : ''}" data-n="${n}" title="${esc(kitTip(t, n))}"><canvas data-type="${t[0]}" data-n="${n}" width="64" height="64"></canvas><span>${n}</span></button>`).join('');
    $('#kitGrid').querySelectorAll('canvas').forEach((cv) => kitObserver ? kitObserver.observe(cv) : kitDrawCell(cv));
    [...$('#kitTabs').children].forEach((b, i) => b.classList.toggle('on', i === kit.tab));
    const gr = $('#kitGrid'), on = gr.querySelector('.on'); gr.scrollTop = on ? Math.max(0, on.offsetTop - gr.offsetTop - 40) : 0;
    kitPreview();
  }
  function kitBuildColors() {
    const order = window.GDColorOrder?.[kit.order] || window.GDColorData?.order || GDIconKit.COLORS.map((_, i) => i);
    const colorTip = (ch, i) => { const u = window.GDColorData?.unlocks?.[ch === 'primary' ? 'color1' : 'color2']?.[i]; return u ? ' · ' + (u[1] || u[0]) : ''; };
    const sw = (ch, label, extra) => `<div class="kit-row" data-ch="${ch}"><b>${label}</b><div class="sws">${extra || ''}${order.map((i) => `<button type="button" class="sw" data-v="${i}" title="${i}${colorTip(ch, i)}" style="background:rgb(${GDIconKit.COLORS[i]})"></button>`).join('')}</div><input class="field" inputmode="numeric" aria-label="${label} colour number"></div>`;
    $('#kitColors').innerHTML = sw('primary', 'Primary') + sw('secondary', 'Secondary') + sw('glow', 'Glow', '<button type="button" class="sw same" data-v="-1" title="Same as secondary">=2</button>') + `<label class="check-row"><input type="checkbox" id="kitGlowOn"> Glow enabled</label><div class="kit-tools"><button type="button" class="btn btn-outline" id="kitRand">Random</button><button type="button" class="btn btn-quiet" id="kitRevert">Revert</button><span class="grow"></span><button type="button" class="btn btn-quiet${kit.order === 'new' ? ' on' : ''}" data-ord="new">New order</button><button type="button" class="btn btn-quiet${kit.order === 'classic' ? ' on' : ''}" data-ord="classic">Classic order</button></div>`;
    $('#kitGlowOn').checked = kit.glowOn;
  }
  function openKit(tab) {
    KIT_TYPES.forEach(([t, , key]) => { kit.sel[t] = topInt(key, 1); kit.was[t] = kit.sel[t]; });
    kit.colors = { primary: topInt('playerColor', 0), secondary: topInt('playerColor2', 3), glow: topInt('playerColor3', -1) };
    kit.wasColors = { ...kit.colors };
    kit.glowOn = topInt('playerGlow', 0) > 0; kit.wasGlow = kit.glowOn;
    kit.fire = kit.wasFire = topInt('playerShipStreak', 1); kit.fr = 0;
    $('#kitFire').innerHTML = '<b>Ship Fire</b>' + [1, 2, 3, 4, 5, 6].map((f) => `<button type="button" class="fire-opt" data-f="${f}" title="Fire ${f}${GDIconKit.FIRE[f] ? '' : ' (no preview)'}">${GDIconKit.FIRE[f] ? `<img src="resources/shipfire/shipfire0${f}_001.png" alt="">` : ''}<span>${f}</span></button>`).join('');
    clearInterval(kit.timer); kit.timer = setInterval(() => { if (kit.fire >= 2 && kitType()[0] === 'ship') { kit.fr++; kitFrame(); } }, 80);
    kit.tab = Number.isInteger(tab) ? tab : Math.min(8, Math.max(0, topInt('playerIconType', 1)));
    $('#kitActive').checked = false; kit.ver++;
    $('#kitTabs').innerHTML = KIT_TYPES.map(([, label], i) => `<button type="button" class="kit-tab" data-i="${i}">${label}</button>`).join('');
    kitBuildColors();
    $('#kitGlowOn').checked = kit.glowOn;
    kitGrid(); kitRecolor(); $('#kitDialog').showModal();
  }
  $('#kitTabs').addEventListener('click', (ev) => { const b = ev.target.closest('.kit-tab'); if (!b) return; kit.tab = Number(b.dataset.i); kitGrid(); });
  $('#kitGrid').addEventListener('click', (ev) => {
    const b = ev.target.closest('.kit-cell'); if (!b) return;
    kit.sel[kitType()[0]] = Number(b.dataset.n);
    $('#kitGrid').querySelectorAll('.kit-cell.on').forEach((x) => x.classList.remove('on')); b.classList.add('on'); kitPreview();
  });
  $('#kitColors').addEventListener('click', (ev) => { const b = ev.target.closest('.sw'); if (!b) return; kit.colors[b.closest('.kit-row').dataset.ch] = Number(b.dataset.v); kitRecolor(); });
  $('#kitColors').addEventListener('change', (ev) => {
    if (ev.target.id === 'kitGlowOn') { kit.glowOn = ev.target.checked; return kitRecolor(); }
    const row = ev.target.closest('.kit-row'); if (!row) return;
    const v = parseInt(ev.target.value, 10), min = row.dataset.ch === 'glow' ? -1 : 0;
    if (Number.isFinite(v) && v >= min && v <= 106) kit.colors[row.dataset.ch] = v;
    kitRecolor();
  });
  $('#kitModes').addEventListener('click', (ev) => { const b = ev.target.closest('.kit-mode'); if (!b) return; kit.tab = Number(b.dataset.i); kitGrid(); });
  $('#kitBg').addEventListener('click', () => { kit.bg = (kit.bg + 1) % 3; $('#kitPrev').className = 'kit-preview' + (kit.bg ? ' bg' + kit.bg : ''); });
  $('#kitPng').addEventListener('click', () => {
    const t = kitType(), a = document.createElement('a');
    const cv = document.createElement('canvas'); cv.width = cv.height = 512;
    GDIconKit.draw(cv, t[0], kit.sel[t[0]], kitOpts(), 512, () => { a.href = cv.toDataURL('image/png'); a.download = `gd-${t[0]}-${kit.sel[t[0]]}.png`; a.click(); });
  });
  $('#kitColors').addEventListener('click', (ev) => {
    const o = ev.target.closest('[data-ord]'), pick = (a) => a[Math.floor(Math.random() * a.length)];
    if (o) { kit.order = o.dataset.ord; kitBuildColors(); return kitRecolor(); }
    if (ev.target.closest('#kitRand')) {
      KIT_TYPES.forEach(([t]) => { kit.sel[t] = pick(GDIconKit.count(t)); });
      kit.colors.primary = Math.floor(Math.random() * 107); kit.colors.secondary = Math.floor(Math.random() * 107);
      kitGrid(); kitRecolor();
    } else if (ev.target.closest('#kitRevert')) {
      KIT_TYPES.forEach(([t]) => { kit.sel[t] = kit.was[t]; }); kit.colors = { ...kit.wasColors }; kit.glowOn = kit.wasGlow;
      kitBuildColors(); kitGrid(); kitRecolor();
    }
  });
  $('#iconKitBtn').addEventListener('click', () => openKit());
  $('#kitClose').addEventListener('click', () => $('#kitDialog').close());
  $('#kitForm').addEventListener('submit', (ev) => {
    if (ev.submitter?.id !== 'saveKitBtn') return;
    ev.preventDefault();
    const ops = [];
    for (const [t, , key] of KIT_TYPES) if (kit.sel[t] !== kit.was[t]) setTop(key, kit.sel[t], ops);
    if (kit.colors.primary !== kit.wasColors.primary) setTop('playerColor', kit.colors.primary, ops);
    if (kit.colors.secondary !== kit.wasColors.secondary) setTop('playerColor2', kit.colors.secondary, ops);
    if (kit.colors.glow !== kit.wasColors.glow) setTop('playerColor3', kit.colors.glow, ops);
    if (kit.glowOn !== kit.wasGlow) setTop('playerGlow', kit.glowOn ? 1 : 0, ops);
    if (kit.fire !== kit.wasFire) setTop('playerShipStreak', kit.fire, ops);
    if ($('#kitActive').checked) setTop('playerIconType', kitType()[3], ops);
    $('#kitDialog').close();
    if (!ops.length) return toast('Nothing to change');
    state.redo = []; state.undo.push({ t: 'batch', ops }); if (state.undo.length > 200) state.undo.shift();
    refresh(); toast(`Updated ${ops.length} value${ops.length === 1 ? '' : 's'}`);
  });

  $('#exportDatBtn').addEventListener('click', async () => {
    try {
      download(await GDCodec.encode(buildXml(), state.container), `${baseName()}.edited.dat`, 'application/octet-stream');
      toast('Exported .dat · rename it to the original file name to use it');
    } catch (e) { toast(e.message || 'Export failed'); }
  });
  $('#exportJsonBtn').addEventListener('click', () => {
    try { download(xmlToJson(buildXml()), `${baseName()}.json`, 'application/json;charset=utf-8'); toast('JSON exported'); }
    catch (e) { toast(e.message || 'Export failed'); }
  });
  $('#exportXmlBtn').addEventListener('click', () => { download(buildXml(), `${baseName()}.xml`, 'application/xml;charset=utf-8'); toast('XML exported'); });
  const DEMO_XML = '<?xml version="1.0"?><plist version="1.0" gjver="2.0"><dict><k>playerName</k><s>Demo player</s><k>playerUserID</k><i>1234</i><k>playerFrame</k><i>12</i><k>playerShip</k><i>9</i><k>playerBall</k><i>4</i><k>playerBird</k><i>7</i><k>playerDart</k><i>3</i><k>playerRobot</k><i>5</i><k>playerSpider</k><i>2</i><k>playerSwing</k><i>6</i><k>playerJetpack</k><i>2</i><k>playerColor</k><i>12</i><k>playerColor2</k><i>3</i><k>playerColor3</k><i>9</i><k>playerGlow</k><t/><k>playerIconType</k><i>1</i><k>GS_value</k><d><k>1</k><s>1200</s><k>2</k><s>45000</s><k>13</k><s>320</s></d><k>reportedAchievements</k><d><k>geometry.ach.level01b</k><s>100</s><k>geometry.ach.level01a</k><s>100</s><k>geometry.ach.stars01</k><s>100</s><k>geometry.ach.coins01</k><s>100</s></d><k>valueKeeper</k><d><k>gv_0001</k><t/><k>i_12</k><s>1</s></d></dict></plist>';
  $('#demoBtn').addEventListener('click', () => openFile(new File([DEMO_XML], 'demo-save.xml', { type: 'text/xml' })));
  for (const id of ['#browseBtn', '#dropBrowse']) $(id).addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', (e) => { openFile(e.target.files[0]); e.target.value = ''; });

  let timer;
  $('#searchInput').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.focusId = null; state.q = e.target.value.trim().toLowerCase(); refresh(true); }, 120);
  });
  $('#typeFilter').addEventListener('change', (e) => { state.focusId = null; state.type = e.target.value; refresh(true); });
  $('#undoBtn').addEventListener('click', () => step(state.undo, state.redo, true));
  $('#redoBtn').addEventListener('click', () => step(state.redo, state.undo, false));

  let raf = 0;
  const schedule = (force) => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(force); }); };
  $('#tableWrap').addEventListener('scroll', () => schedule(false), { passive: true });
  new ResizeObserver(() => { syncRow(); schedule(true); }).observe($('#tableWrap'));

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
  window.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); openFile(e.dataTransfer.files[0]); });

  /* ================= QoL: clipboard, dirty state, effects ================= */
  const isDirty = () => state.undo.length !== state.savedLen;
  window.addEventListener('beforeunload', (ev) => { if (isDirty()) { ev.preventDefault(); ev.returnValue = ''; } });
  async function copyText(text, msg) {
    try { await navigator.clipboard.writeText(text); }
    catch (err) { const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.append(t); t.select(); try { document.execCommand('copy'); } catch (e2) {} t.remove(); }
    toast(msg);
  }
  const pathOf = (e) => e.id.replace(/#\d+/g, '');
  function copySel() {
    const items = selItems(); if (!items.length) return toast('Nothing selected');
    copyText(items.map((e) => `${pathOf(e)}\t${e.value}`).join('\n'), `Copied ${items.length.toLocaleString()} row${items.length === 1 ? '' : 's'}`);
  }
  $('#selCopyBtn').addEventListener('click', copySel);
  $('#dataBody').addEventListener('dblclick', (ev) => {
    const tr = ev.target.closest('tr[data-id]'); if (!tr || ev.target.closest('.sel-col, .row-actions, .chev')) return;
    const item = state.byId.get(tr.dataset.id); if (item && !item.group) tr.querySelector('.edit')?.click();
  });
  function countUp(el, from, to) {
    const t0 = performance.now(), dur = 520;
    el.classList.add('bump');
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / dur), v = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      el.textContent = v.toLocaleString();
      if (k < 1) requestAnimationFrame(tick); else setTimeout(() => el.classList.remove('bump'), 300);
    };
    requestAnimationFrame(tick);
  }
  function burst(x, y) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (let i = 0; i < 18; i++) {
      const p = document.createElement('i'), ang = Math.random() * Math.PI * 2, d = 40 + Math.random() * 70;
      p.className = 'spark'; p.style.left = x + 'px'; p.style.top = y + 'px';
      p.style.setProperty('--dx', Math.cos(ang) * d + 'px'); p.style.setProperty('--dy', Math.sin(ang) * d - 20 + 'px'); p.style.setProperty('--h', 70 + Math.random() * 60);
      document.body.append(p); setTimeout(() => p.remove(), 900);
    }
  }
  function afterExport() { state.savedLen = state.undo.length; chrome(); burst(innerWidth / 2, innerHeight - 40); }
  document.addEventListener('pointerdown', (ev) => {
    const b = ev.target.closest('.btn'); if (!b || b.disabled) return;
    const r = b.getBoundingClientRect(), k = (r.width / (b.offsetWidth || r.width)) || 1, s = Math.max(b.offsetWidth, b.offsetHeight) * 2, p = document.createElement('span');
    p.className = 'ripple'; p.style.cssText = `width:${s}px;height:${s}px;left:${(ev.clientX - r.left) / k - b.clientLeft - s / 2}px;top:${(ev.clientY - r.top) / k - b.clientTop - s / 2}px`;
    b.append(p); setTimeout(() => p.remove(), 650);
  });

  /* ================= Help drawer ================= */
  const drawer = $('#helpDrawer');
  function openHelp(tab) {
    if (tab) showTab(tab);
    if (!drawer.open) { drawer.classList.remove('closing'); drawer.showModal(); }
  }
  function closeHelp() {
    if (!drawer.open) return;
    drawer.classList.add('closing'); setTimeout(() => { drawer.close(); drawer.classList.remove('closing'); }, 200);
  }
  function showTab(name) {
    for (const b of $('#helpTabs').children) { const on = b.dataset.tab === name; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
    for (const s of $('#helpBody').children) { const on = s.dataset.sec === name; s.hidden = !on; if (on) { s.classList.remove('sec-in'); void s.offsetWidth; s.classList.add('sec-in'); } }
    $('#helpBody').scrollTop = 0;
  }
  $('#helpBtn').addEventListener('click', () => openHelp());
  $('#helpClose').addEventListener('click', closeHelp);
  drawer.addEventListener('cancel', (ev) => { ev.preventDefault(); closeHelp(); });
  /* a drag that starts inside the panel and ends on its edge or the backdrop must not count as a backdrop click */
  let downOn = null;
  drawer.addEventListener('pointerdown', (ev) => { downOn = ev.target; });
  drawer.addEventListener('click', (ev) => {
    if (ev.target === drawer) { if (downOn === drawer) closeHelp(); downOn = null; return; }
    const t = ev.target.closest('[data-tab]'); if (t && t.closest('#helpTabs')) return showTab(t.dataset.tab);
    const g = ev.target.closest('[data-tab-go]'); if (g) return showTab(g.dataset.tabGo);
    const c = ev.target.closest('[data-cmd]'); if (c) { closeHelp(); runCmd(c.dataset.cmd); }
  });

  /* ================= Command palette ================= */
  const hasFile = () => document.body.classList.contains('has-file');
  function goTo(e) {
    state.q = ''; state.type = 'all'; state.focusId = null; $('#searchInput').value = ''; $('#typeFilter').value = 'all';
    let p = e.parent; while (p) { state.collapsed.delete(p); const g = state.byId.get(p); p = g ? g.parent : ''; }
    computeView(); chrome();
    const i = state.view.indexOf(e), wrap = $('#tableWrap');
    wrap.scrollTop = Math.max(0, i * ROW - wrap.clientHeight / 3); state.flashId = e.id; render(true);
  }
  function revertAll() {
    if (!state.undo.length) return toast('Nothing to revert');
    while (state.undo.length) { const op = state.undo.pop(); apply(op, true); state.redo.push(op); }
    refresh(); toast('All changes reverted');
  }
  const CMDS = [
    ['open', 'Open Save File…', 'Choose a .dat or .xml save', false, () => $('#fileInput').click()],
    ['export-dat', 'Export Game Save (.dat)', 'Ctrl+S', true, () => $('#exportDatBtn').click()],
    ['export-json', 'Export As JSON', '', true, () => $('#exportJsonBtn').click()],
    ['export-xml', 'Export As XML', '', true, () => $('#exportXmlBtn').click()],
    ['levels', 'Level Progress', 'Normal %, practice % and coins of every official level', true, () => !$('#levelsBtn').hidden && $('#levelsBtn').click()],
    ['gauntlets', 'Complete Gauntlets', 'Set how many gauntlets are completed', true, () => !$('#gauntletsBtn').hidden && $('#gauntletsBtn').click()],
    ['unlock', 'Unlock Icons And Colours', 'Unlock or lock whole icon sets', true, () => !$('#unlockBtn').hidden && $('#unlockBtn').click()],
    ['iconkit', 'Icon Picker', 'Choose icons and colours', true, () => !$('#iconKitBtn').hidden && $('#iconKitBtn').click()],
    ['quick', 'Quick Stats', 'Orbs, keys, diamonds, shards', true, () => !$('#quickBtn').hidden && $('#quickBtn').click()],
    ['add', 'Add Key', '', true, () => $('#addKeyBtn').click()],
    ['undo', 'Undo', 'Ctrl+Z', true, () => $('#undoBtn').click()],
    ['redo', 'Redo', 'Ctrl+Y', true, () => $('#redoBtn').click()],
    ['revert', 'Revert All Changes', 'Undo everything since opening', true, revertAll],
    ['collapse', 'Collapse All Groups', '', true, () => $('#collapseBtn').click()],
    ['expand', 'Expand All Groups', '', true, () => $('#openBtn').click()],
    ['sel-all', 'Select All Shown', 'Ctrl+A', true, () => selectShown(true)],
    ['sel-inv', 'Invert Selection', 'Ctrl+I', true, invertSel],
    ['sel-clear', 'Clear Selection', 'Esc', true, () => $('#selClearBtn').click()],
    ['sel-copy', 'Copy Selected Rows', 'Ctrl+Shift+C', true, copySel],
    ['search', 'Focus Search Box', '/', true, () => $('#searchInput').focus()],
    ['theme', 'Switch Dark Or Light Theme', '', false, () => $('#themeBtn').click()],
    ['help', 'Open Help', '? or F1', false, () => openHelp()],
    ['keys', 'Keyboard Shortcuts', '', false, () => openHelp('keys')]
  ];
  function runCmd(id) { const c = CMDS.find((x) => x[0] === id); if (c && (!c[3] || hasFile())) c[4](); }
  const pal = $('#palette'), palList = $('#palList'), palInput = $('#palInput');
  let palItems = [], palSel = 0;
  function palBuild() {
    const toks = palInput.value.toLowerCase().split(/\s+/).filter(Boolean), hit = (s) => toks.every((t) => s.includes(t));
    palItems = CMDS.filter((c) => (!c[3] || hasFile()) && hit(`${c[1]} ${c[2]}`.toLowerCase())).map((c) => ({ label: c[1], hint: c[2], kind: 'Command', run: c[4] }));
    if (toks.length && hasFile()) {
      let n = 0;
      for (const e of state.entries) {
        if (n >= 40) break;
        if (!(e.depth === 0 || e.alias)) continue;
        if (hit(`${e.key} ${e.alias}`.toLowerCase())) { n++; palItems.push({ label: e.key, hint: e.alias || (e.group ? `${e.count} items` : e.value.slice(0, 40)), kind: 'Go to', run: () => goTo(e) }); }
      }
    }
    palSel = 0; palDraw();
  }
  function palDraw() {
    palList.innerHTML = palItems.length ? palItems.map((it, i) => `<li role="option" data-i="${i}" class="${i === palSel ? 'on' : ''}" style="--d:${Math.min(i, 12) * 18}ms"><span class="pk">${esc(it.kind)}</span><b>${esc(it.label)}</b><small>${esc(it.hint)}</small></li>`).join('') : '<li class="empty">No matches</li>';
    palList.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  function palRun(i) { const it = palItems[i]; if (!it) return; pal.close(); setTimeout(it.run, 30); }
  function openPalette() { if (!pal.open) { palInput.value = ''; pal.showModal(); } palBuild(); palInput.focus(); }
  $('#cmdBtn').addEventListener('click', openPalette);
  palInput.addEventListener('input', palBuild);
  palInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); palSel = Math.min(palItems.length - 1, palSel + 1); palDraw(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); palSel = Math.max(0, palSel - 1); palDraw(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); palRun(palSel); }
  });
  palList.addEventListener('click', (ev) => { const li = ev.target.closest('li[data-i]'); if (li) palRun(+li.dataset.i); });
  palList.addEventListener('pointermove', (ev) => { const li = ev.target.closest('li[data-i]'); if (li && +li.dataset.i !== palSel) { palSel = +li.dataset.i; palList.querySelector('.on')?.classList.remove('on'); li.classList.add('on'); } });
  let palDown = null;
  pal.addEventListener('pointerdown', (ev) => { palDown = ev.target; });
  pal.addEventListener('click', (ev) => { if (ev.target === pal && palDown === pal) pal.close(); palDown = null; });

  $('#searchInput').addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && ev.target.value) { ev.target.value = ''; state.q = ''; state.focusId = null; state.qTerm = ''; refresh(true); ev.stopPropagation(); }
  });

  document.addEventListener('keydown', (e) => {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'k') { e.preventDefault(); return openPalette(); }
    if (mod && k === 's') { e.preventDefault(); if (hasFile()) $('#exportDatBtn').click(); return; }
    if (e.key === 'F1' || (e.key === '?' && !typing && !mod)) { e.preventDefault(); return drawer.open ? closeHelp() : openHelp(); }
    if (mod && e.shiftKey && k === 'c' && hasFile() && state.sel.size) { e.preventDefault(); return copySel(); }
    if (e.key === '/' && !typing && !mod) { e.preventDefault(); $('#searchInput').focus(); }
    if (e.key === 'Escape' && !typing && state.sel.size && !document.querySelector('dialog[open]')) { state.sel.clear(); state.lastSel = null; selChrome(); render(true); return; }
    if (!mod || typing) return;
    if (k === 'a' && state.entries.length) { e.preventDefault(); selectShown(true); return; }
    if (k === 'i' && state.entries.length) { e.preventDefault(); invertSel(); return; }
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); step(state.undo, state.redo, true); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); step(state.redo, state.undo, false); }
  });

  document.querySelectorAll('[data-gdi]').forEach((el) => { el.innerHTML = GDI(el.dataset.gdi, Number(el.dataset.px) || 18); });
  /* ================= Edit level -> external website (set editLevelUrl in config.js) ================= */
  const lv = { name: '', groupId: '' };
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-insp]'); if (!b) return;
    const row = b.closest('tr'), e = row && state.byId.get(row.dataset.id); if (!e) return;
    const p = e.parent && state.byId.get(e.parent);
    lv.name = (p && p.alias) || 'level'; lv.groupId = e.parent;
    const url = ((window.GD_CONFIG && GD_CONFIG.editLevelUrl) || '').trim();
    $('#levelTitle .ttxt').textContent = lv.name.split(' · ')[0];
    $('#levelSoon').hidden = !!url; $('#levelGo').hidden = !url;
    if (url) { $('#levelGoLink').href = url; $('#levelGoLink').textContent = url; }
    $('#levelDialog').showModal();
  });
  $('#levelClose').addEventListener('click', () => $('#levelDialog').close());
  $('#levelCancel').addEventListener('click', () => $('#levelDialog').close());
  $('#levelGoLink').addEventListener('click', () => $('#levelDialog').close());
  /* ================= Level export (.gmd / .gdlvl, gdshare / gmd-api formats) ================= */
  function levelXml(groupId, flat) {
    const doc = new DOMParser().parseFromString(buildXml(), 'application/xml'); let node = null;
    walk(rootOf(doc), '', 0, ({ id, valueNode }) => { if (id === groupId) { node = valueNode; return false; } });
    if (!node) throw new Error('Level not found');
    let s = new XMLSerializer().serializeToString(node);
    if (tagOf(node) === 'dict') s = s.replace(/<(\/?)key>/g, '<$1k>').replace(/<(\/?)dict>/g, '<$1d>').replace(/<(\/?)string>/g, '<$1s>').replace(/<(\/?)integer>/g, '<$1i>').replace(/<(\/?)real>/g, '<$1r>').replace(/<true\/>/g, '<t/>').replace(/<false\/>/g, '<f/>');
    if (flat) return `<?xml version="1.0"?><plist version="1.0" gjver="2.0"><dict>${s.replace(/^<d>|<\/d>$/g, '')}</dict></plist>`;
    return `<?xml version="1.0"?><plist version="1.0" gjver="2.0"><dict><k>root</k>${s}</dict></plist>`;
  }
  async function levelExport(kind) {
    const xml = levelXml(lv.groupId), enc = new TextEncoder(), safe = lv.name.split(' · ')[0].replace(/[^\w.\- ]+/g, '_').trim() || 'level';
    if (kind === 'gmd') download(xml, `${safe}.gmd`, 'application/xml;charset=utf-8');
    else if (kind === 'gdlvl') {
      const gz = new Uint8Array(await new Response(new Blob([levelXml(lv.groupId, true)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
      let bin = ''; for (let i = 0; i < gz.length; i += 8192) bin += String.fromCharCode(...gz.subarray(i, i + 8192));
      download(btoa(bin).replace(/\+/g, '-').replace(/\//g, '_'), `${safe}.gdlvl`, 'text/plain;charset=utf-8');
    }
    toast(`Exported ${safe}.${kind}`);
  }
  for (const k of ['gmd', 'gdlvl']) $('#lvExp_' + k).addEventListener('click', () => levelExport(k).catch((e) => toast('Export failed: ' + e.message)));
})();
