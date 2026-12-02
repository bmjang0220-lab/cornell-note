'use strict';
// Daily guides. Uses index.html's helpers and window.Account, which account.js sets after sign-in.
(() => {
  const LEVELS = {
    first: ['처음', '핵심 단서와 빈칸이 있는 필기, 요약 첫 문장을 채워 줍니다.'],
    practice: ['연습', '핵심 단서만 채워 줍니다. 필기와 요약은 학생이 씁니다.'],
    self: ['스스로', '안내말과 단원명만 줍니다. 나머지는 학생이 씁니다.'],
  };
  const COLUMNS = 'id, class_id, day, subject, unit, message, level, rows, summary, sent_at';
  const acct = () => window.Account || null;
  const p = (textContent, className) => el('p', { textContent, className: className || '' });
  const btn = (textContent, onclick, className) => el('button', { type: 'button', textContent, onclick, className: className || '' });
  const panel = (...kids) => el('section', { className: 'panel' }, ...kids);
  const rowsOf = g => (Array.isArray(g.rows) ? g.rows : []).map(r => ({ cue: str(r && r.cue), note: str(r && r.note) }));
  // Only what the chosen level gives is ever sent, so students cannot read the answers the teacher left out.
  function give(g) {
    const rows = rowsOf(g).map(r => ({ cue: r.cue.trim(), note: g.level === 'first' ? r.note : '' })).filter(r => r.cue || r.note.trim());
    return { ...g, rows: g.level === 'self' ? [] : rows, summary: g.level === 'first' ? g.summary : '' };
  }

  function card(g, action) {
    const rows = rowsOf(g), box = el('article', { className: 'guide' }, el('h3', { textContent: [g.subject, g.unit].filter(Boolean).join(', ') }));
    if (g.message.trim()) box.append(el('p', { className: 'message', textContent: g.message }));
    if (rows.length) box.append(el('h4', { textContent: '선생님이 준비한 초안' }), el('div', { className: 'draft' }, ...rows.map(r =>
      el('div', { className: 'row' }, el('div', { className: 'cue', textContent: r.cue }), el('div', { className: 'note', textContent: r.note })))));
    if (g.summary.trim()) box.append(el('h4', { textContent: '요약 시작 문장' }), el('p', { className: 'message', textContent: g.summary }));
    if (action) box.append(action);
    return box;
  }

  /* ---- student ---- */
  const cache = new Map(); // day -> { list, at }
  let openDay = '', loading = '';
  const started = g => all().find(n => n.guide === g.id);
  async function fetchDay(day) {
    const a = acct();
    if (!a || loading === day) return;
    loading = day;
    const old = cache.get(day);
    try {
      const list = await a.ok(a.api.from('guides').select(COLUMNS).eq('day', day).not('sent_at', 'is', null).order('sent_at'));
      cache.set(day, { list, at: Date.now() });
    } catch (e) { cache.set(day, { list: old ? old.list : [], at: Date.now(), failed: true }); }
    loading = '';
    paint();
    if (view.type === 'home') drawHome();
  }
  function start(g) {
    const mine = started(g);
    if (mine) return openNote(mine);
    const now = Math.max(Date.now(), ...all().map(n => n.created + 1));
    const n = clean({ id: uid(), subject: g.subject, unit: g.unit, date: g.day, rows: rowsOf(g), summary: g.summary, guide: g.id, guideText: g.message, created: now, updated: Date.now() });
    notes.set(n.id, n); save(n); // always a new page: what the student already wrote is never replaced
    openDay = '';
    openNote(n);
  }
  let painted = '';
  function paint() {
    const a = acct(), day = view.type === 'day' ? view.key : '', box = $('guideBox'), got = day && cache.get(day);
    const list = got ? got.list : [];
    box.hidden = !(a && a.role === 'student' && day && !recall && (list.length || got && got.failed));
    const key = JSON.stringify([box.hidden, day, openDay, list, got && got.failed, list.map(g => !!started(g))]);
    if (key === painted) return; // leave the panel alone unless something in it changed
    painted = key;
    if (box.hidden) return box.replaceChildren();
    if (!list.length) return box.replaceChildren(btn('안내말 다시 불러오기', () => { painted = ''; fetchDay(day); }));
    const fresh = list.filter(g => !started(g)).length, on = openDay === day;
    const toggle = btn((day === today() ? '오늘의 안내말 확인' : '이 날의 안내말 확인') + (fresh ? ` (새 안내말 ${fresh})` : ''), () => { openDay = on ? '' : day; paint(); }, 'primary');
    toggle.setAttribute('aria-expanded', String(on));
    box.replaceChildren(toggle, ...(on ? list.map(g => card(g, btn(started(g) ? '쓰던 노트로 가기' : '초안으로 시작하기', () => start(g), 'primary start'))) : []));
  }
  let recent = { list: [], at: 0, busy: false };
  window.recentGuides = () => { // guides of the last three weeks, for the subject rooms
    const a = acct();
    if (!a || a.role !== 'student') return [];
    if (!recent.busy && Date.now() - recent.at > 20000) {
      recent.busy = true;
      const from = dayOf(new Date(Date.now() - 21 * 864e5));
      a.ok(a.api.from('guides').select(COLUMNS).gte('day', from).not('sent_at', 'is', null).order('day').limit(300))
        .then(list => { const changed = JSON.stringify(list) !== JSON.stringify(recent.list); recent = { list, at: Date.now(), busy: false }; if (changed && (view.type === 'home' || view.type === 'room')) render(routed); })
        .catch(() => { recent = { ...recent, at: Date.now(), busy: false }; });
    }
    return recent.list;
  };
  window.startGuide = g => start(g);
  window.homeGuides = () => { // today's guides the student has not started, for the home cards
    const a = acct();
    if (!a || a.role !== 'student') return [];
    const got = cache.get(today());
    if (!got || Date.now() - got.at > 20000) setTimeout(() => fetchDay(today()), 0);
    return got ? got.list.filter(g => !started(g)) : [];
  };
  window.openGuides = () => { openDay = today(); $('search').value = ''; go('#day/' + today()); };
  window.drawGuides = () => {
    paint();
    const a = acct();
    if (!a || a.role !== 'student' || view.type !== 'day') return;
    const got = cache.get(view.key);
    if (!got || Date.now() - got.at > 20000) fetchDay(view.key);
  };
  const poll = () => { if (!document.hidden && view.type === 'day') window.drawGuides(); };
  setInterval(poll, 60000);
  document.addEventListener('visibilitychange', poll);

  /* ---- teacher ---- */
  let turn = 0, filter = '', copy = null;
  const body = (...kids) => $('guideBody').replaceChildren(...kids);
  const draftKey = () => `cornell:guide:${OWNER}:${view.key}`;
  const held = {
    get: () => { try { return JSON.parse(sessionStorage.getItem(draftKey()) || 'null'); } catch (e) { return null; } },
    set: v => { try { sessionStorage.setItem(draftKey(), JSON.stringify(v)); } catch (e) {} },
    clear: () => { try { sessionStorage.removeItem(draftKey()); } catch (e) {} },
  };
  window.drawGuidePage = async () => {
    const mine = ++turn, a = acct();
    $('guideList').hidden = !view.key;
    if (!a) return body(panel(p('선생님 계정으로 로그인하면 쓸 수 있습니다.'), btn('우리 반으로 가기', () => go('#account'))));
    if (a.role !== 'teacher') return body(panel(p('선생님만 쓸 수 있는 화면입니다.')));
    body(panel(p('불러오는 중입니다.')));
    try {
      const rooms = await a.ok(a.api.from('classes').select('id, name').eq('teacher_id', a.user.id).order('created_at'));
      const list = rooms.length ? await a.ok(a.api.from('guides').select(COLUMNS).order('day', { ascending: false }).order('updated_at', { ascending: false }).limit(300)) : [];
      if (mine !== turn) return;
      if (!rooms.length) return body(panel(p('먼저 반을 만들어 주세요.'), btn('우리 반으로 가기', () => go('#account'), 'primary')));
      if (!view.key) return body(...listPanels(rooms, list));
      const g = view.key === 'new' ? null : list.find(x => x.id === view.key);
      if (view.key !== 'new' && !g) return body(panel(p('안내말을 찾지 못했습니다.'), btn('안내말 목록', () => go('#guides'))));
      body(editor(rooms, g));
    } catch (e) { if (mine === turn) body(panel(p(a.explain(e), 'oops'), btn('다시 불러오기', window.drawGuidePage))); }
  };
  async function act(button, work, done) {
    button.disabled = true;
    try { await work(); toast(done); await window.drawGuidePage(); }
    catch (e) { toast(acct().explain(e)); }
    button.disabled = false;
  }
  const table = () => acct().api.from('guides');
  function listPanels(rooms, list) {
    if (filter && !rooms.some(r => r.id === filter)) filter = '';
    const pick = el('select', { onchange: () => { filter = pick.value; window.drawGuidePage(); } }, el('option', { value: '', textContent: '모든 반' }), ...rooms.map(r => el('option', { value: r.id, textContent: r.name })));
    pick.value = filter;
    pick.setAttribute('aria-label', '반 고르기');
    const seen = list.filter(g => !filter || g.class_id === filter);
    const out = [panel(el('div', { className: 'editor fields' }, btn('새 안내말 쓰기', () => { copy = null; go('#guides/new'); }, 'primary'), pick))];
    for (const [day, items] of group(seen, g => g.day)) out.push(panel(el('h3', { textContent: dayText(day, LONG) }), el('ul', { className: 'people wide' }, ...items.map(g => {
      const room = rooms.find(r => r.id === g.class_id);
      const stop = btn('보내기 취소', () => act(stop, () => acct().ok(table().update({ sent_at: null }).eq('id', g.id)), '학생 화면에서 내렸습니다'));
      return el('li', {}, el('span', { className: 'ginfo' }, el('b', { textContent: [g.subject, g.unit].filter(Boolean).join(', ') }), `${room ? room.name : ''}, ${LEVELS[g.level][0]}`),
        el('span', { className: 'tag' + (g.sent_at ? ' on' : ''), textContent: g.sent_at ? '보냄' : '작성 중' }),
        btn('고치기', () => go('#guides/' + g.id)), btn('복사해서 쓰기', () => { copy = g; go('#guides/new'); }), ...(g.sent_at ? [stop] : []),
        acct().confirmBtn('삭제', '정말 삭제', b => act(b, () => acct().ok(table().delete().eq('id', g.id)), '안내말을 삭제했습니다')));
    }))));
    if (!seen.length) out.push(panel(p('아직 쓴 안내말이 없습니다.', 'quiet')));
    return out;
  }

  function editor(rooms, saved) {
    const key = draftKey(), base = saved || (copy ? { ...copy, day: today() } : { class_id: filter || rooms[0].id, day: today(), subject: '', unit: '', message: '', level: 'first', rows: [], summary: '' });
    const back = copy ? null : held.get();
    copy = null;
    const g = { ...base, ...(back || {}) };
    g.rows = rowsOf(g);
    if (!g.rows.length) g.rows = [{ cue: '', note: '' }, { cue: '', note: '' }, { cue: '', note: '' }];
    if (!rooms.some(r => r.id === g.class_id)) g.class_id = rooms[0].id;
    let lastNote = null;
    const keep = () => { if (draftKey() === key) held.set({ class_id: g.class_id, day: g.day, subject: g.subject, unit: g.unit, message: g.message, level: g.level, rows: g.rows, summary: g.summary }); };
    const bind = (node, name, label, extra) => {
      Object.assign(node, extra || {}); node.value = g[name];
      node.oninput = () => { g[name] = node.value; keep(); };
      return el('label', { className: 'f' }, label, node);
    };
    const room = el('select', {}, ...rooms.map(r => el('option', { value: r.id, textContent: r.name })));
    const top = el('div', { className: 'fields' }, bind(room, 'class_id', '반', { disabled: !!saved }), bind(el('input', { type: 'date' }), 'day', '날짜'),
      bind(el('select', {}, ...(g.subject && !SUBJECTS.includes(g.subject) ? [g.subject] : g.subject ? [] : ['']).concat(SUBJECTS).map(s => el('option', { value: s, textContent: s || '과목 고르기' }))), 'subject', '과목'), bind(el('input'), 'unit', '단원명', { maxLength: 60 }));
    const levels = el('fieldset', { className: 'levels' }, el('legend', { textContent: '도움 단계' }), ...Object.entries(LEVELS).map(([id, [name, text]]) => {
      const radio = el('input', { type: 'radio', name: 'level', value: id, checked: g.level === id, onchange: () => { g.level = id; keep(); draw(); } });
      return el('label', {}, radio, el('span', {}, el('b', { textContent: name + ': ' }), text));
    }));
    const message = bind(el('textarea'), 'message', '학생에게 전할 안내말', { maxLength: 2000, placeholder: '예: 오늘은 식물이 양분을 만드는 과정을 배워요. 왼쪽 질문에 답한다고 생각하고 적어 보세요.' });
    const draft = el('div'), preview = el('div');
    function draw() {
      preview.replaceChildren();
      if (g.level === 'self') return draft.replaceChildren();
      const full = g.level === 'first';
      const rows = g.rows.map((r, i) => {
        const cue = el('textarea', { value: r.cue, maxLength: 200, placeholder: '핵심 단서나 질문', oninput: () => { r.cue = cue.value; keep(); } });
        cue.setAttribute('aria-label', `${i + 1}번째 핵심 단서`);
        const note = el('textarea', { value: r.note, maxLength: 800, placeholder: '필기 초안', onfocus: () => { lastNote = note; }, oninput: () => { r.note = note.value; keep(); } });
        note.setAttribute('aria-label', `${i + 1}번째 필기 초안`);
        const del = btn('×', () => { g.rows.splice(i, 1); if (!g.rows.length) g.rows.push({ cue: '', note: '' }); keep(); draw(); });
        del.setAttribute('aria-label', `${i + 1}번째 단락 삭제`);
        return el('div', { className: 'drow' + (full ? '' : ' one') }, cue, ...(full ? [note] : []), del);
      });
      const more = btn('+ 단락 추가', () => { g.rows.push({ cue: '', note: '' }); keep(); draw(); });
      more.disabled = g.rows.length >= 20;
      const blank = btn('필기에 빈칸 넣기', () => {
        if (!lastNote || !lastNote.isConnected) return toast('빈칸을 넣을 필기 칸을 먼저 눌러 주세요');
        lastNote.setRangeText('(        )', lastNote.selectionStart, lastNote.selectionEnd, 'end'); lastNote.oninput(); lastNote.focus();
      });
      draft.replaceChildren(el('h4', { textContent: full ? '필기 초안' : '핵심 단서' }), ...rows, el('div', { className: 'buttons' }, more, ...(full ? [blank] : [])),
        ...(full ? [bind(el('textarea'), 'summary', '요약 시작 문장', { maxLength: 1000, placeholder: '예: 오늘 배운 광합성은' })] : []));
    }
    draw();
    function values() {
      if (!g.subject.trim()) { toast('과목을 적어 주세요'); return null; }
      if (!isDay(g.day)) { toast('날짜를 확인해 주세요'); return null; }
      return { day: g.day, subject: g.subject.trim(), unit: g.unit.trim(), message: g.message.trim(), level: g.level };
    }
    async function store(button, send) {
      const v = values();
      if (!v) return;
      const sent = give(g), content = send ? { rows: sent.rows, summary: sent.summary } : { rows: g.rows.filter(r => r.cue.trim() || r.note.trim()), summary: g.summary };
      if (send && !v.message && !content.rows.length) return toast('안내말이나 초안을 적어 주세요');
      const row = { ...v, ...content, sent_at: send ? (saved && saved.sent_at) || new Date().toISOString() : null };
      button.disabled = true;
      try {
        await acct().ok(saved ? table().update(row).eq('id', saved.id) : table().insert({ ...row, class_id: g.class_id }));
        held.clear();
        toast(send ? '가이드라인을 보냈습니다' : '임시 저장했습니다');
        go('#guides');
      } catch (e) { toast(acct().explain(e)); button.disabled = false; }
    }
    const look = btn('학생 화면 미리보기', () => preview.replaceChildren(el('h4', { textContent: '학생에게 이렇게 보입니다' }), card(give({ ...g, subject: g.subject.trim() || '과목' }))));
    const later = btn('임시 저장', () => store(later, false)), send = btn(saved && saved.sent_at ? '고친 내용 보내기' : '가이드라인 보내기', () => store(send, true), 'primary');
    const note = saved && saved.sent_at ? [p('이미 보낸 안내말입니다. 고쳐도 학생이 쓰던 노트는 바뀌지 않습니다.', 'quiet')] : [];
    return el('section', { className: 'panel editor' }, el('h3', { textContent: saved ? '안내말 고치기' : '새 안내말' }), ...note, top, levels, message, draft,
      el('div', { className: 'buttons' }, look, ...(saved && saved.sent_at ? [] : [later]), send), preview);
  }

  /* ---- start ---- */
  $('guideList').onclick = () => go('#guides');
  $('goGuide').onclick = () => { if (acct() && acct().role === 'teacher') return go('#guides'); openDay = today(); $('search').value = ''; go('#day/' + today()); };
  window.addEventListener('cornell-account', () => {
    const a = acct();
    $('goGuide').hidden = !a || a.role !== 'teacher'; // students see new guides as cards on the home page
    const teacher = !!a && a.role === 'teacher'; // the one action that matters most stands out
    $('goGuide').classList.toggle('lead', teacher); $('goNew').classList.toggle('lead', !teacher);
    if (teacher) $('goNew').before($('goGuide')); // and comes first
    if (a) {
      $('goGuide').querySelector('.cue').textContent = a.role === 'teacher' ? '안내말 보내기' : '오늘의 안내말';
      $('goGuide').querySelector('.note').textContent = a.role === 'teacher' ? '오늘의 안내말과 필기 초안을 학생에게 보냅니다.' : '선생님이 보낸 안내말을 보고 노트를 씁니다.';
    }
    if (view.type === 'guides') window.drawGuidePage(); else if (view.type === 'day') window.drawGuides();
  });
  if (view.type === 'guides') window.drawGuidePage();
})();
