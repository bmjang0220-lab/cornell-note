'use strict';
// Keeps an approved student's notes on the server, and brings back other devices' changes and the teacher's comments.
// Every note carries ver (the server version it was last in step with) and synced (its `updated` at that moment).
(() => {
  const acct = () => window.Account || null;
  const student = () => { const a = acct(); return a && a.role === 'student' ? a : null; };
  const GONE = 'cornell:gone:' + OWNER;
  let approvedAt = 0, checkedAt = 0, cursor = 0, listed = false, running = false, again = false, timer = 0, firstChange = 0, problem = '';
  const tooBig = new Map(); // note id -> the `updated` that was refused

  const gone = {
    all: () => { try { return JSON.parse(localStorage.getItem(GONE) || '{}'); } catch (e) { return {}; } },
    put: (id, ver) => { const g = gone.all(); if (ver) g[id] = ver; else delete g[id]; try { localStorage.setItem(GONE, JSON.stringify(g)); } catch (e) {} },
  };
  const pack = n => { const { ver, synced, ...rest } = n; return JSON.parse(JSON.stringify(rest)); };
  const same = (a, b) => { // the same writing, whatever the bookkeeping says
    const key = n => JSON.stringify([n.subject, n.unit, n.date, n.summary, n.inkText, n.ink, n.rows.filter(r => r.cue.trim() || r.note.trim())]);
    return key(a) === key(b);
  };
  const store = n => { dirty.add(n.id); flush(); }; // bookkeeping only: keeps `updated` as it is
  const waiting = () => all().filter(n => n.updated > n.synced && n.updated >= approvedAt && (n.ver || !isEmpty(n)) && tooBig.get(n.id) !== n.updated);
  const busyWith = id => { const s = document.getElementById('n-' + id); return drawingId === id || !!(s && s.contains(document.activeElement) && document.activeElement.matches('textarea, input')); };

  function cloud() {
    const a = student(), on = a && approvedAt, left = on ? waiting().length + Object.keys(gone.all()).length : 0;
    $('cloud').hidden = !on;
    if (!on) return;
    $('cloud').className = problem || (left && !navigator.onLine) ? 'late' : '';
    $('cloud').textContent = problem || (!left ? '서버에 저장됨' : navigator.onLine ? '올리는 중' : '인터넷이 연결되면 올립니다');
  }

  /* ---- sending ---- */
  async function send(a, n) {
    const sent = pack(n);
    const r = await a.ok(a.api.rpc('save_note', { p_id: n.id, p_base: n.ver, p_data: sent, p_deleted: false }));
    if (r.conflict) {
      const theirs = r.deleted ? null : clean({ ...r.data, id: n.id });
      n.ver = r.version; // from here on, this device's writing continues as the next version
      if (theirs && same(theirs, n)) { n.synced = n.updated; return store(n); }
      if (theirs && !isEmpty(theirs)) keepCopy(theirs);
      store(n);
      again = true;
      return;
    }
    n.ver = r.version;
    n.synced = sent.updated;
    store(n);
  }
  function keepCopy(theirs) { // both devices changed this note: the other device's writing stays as its own page
    const c = clean({ ...theirs, id: uid(), unit: [theirs.unit, '(다른 기기에서 쓴 내용)'].filter(Boolean).join(' '), guide: '', created: theirs.created + 1, updated: Date.now() });
    notes.set(c.id, c); store(c);
    shown(c);
    toast('다른 기기에서 쓴 내용을 따로 남겨 두었습니다');
  }
  async function push(a) {
    for (const [id, ver] of Object.entries(gone.all())) {
      if (notes.has(id)) { gone.put(id, 0); continue; } // brought back with undo
      const r = await a.ok(a.api.rpc('save_note', { p_id: id, p_base: ver, p_data: {}, p_deleted: true }));
      gone.put(id, 0);
      if (r.conflict && !r.deleted) cursor = 0, listed = false; // changed elsewhere after all: bring it back
    }
    for (const n of waiting()) {
      try { await send(a, n); }
      catch (e) {
        if (!/too_big|too_many|bad_note/.test(String(e && e.message))) throw e;
        tooBig.set(n.id, n.updated);
        problem = '너무 커서 올리지 못한 노트가 있습니다';
      }
    }
  }

  /* ---- receiving ---- */
  function shown(n) { // show a note that arrived, without disturbing someone who is typing
    if (view.type === 'home') return drawHome();
    if (view.type !== 'day' && view.type !== 'subject') return;
    if (document.getElementById('n-' + n.id) && inView(n)) { redraw(n); return drawSide(); }
    const typing = drawingId || ($('sheets').contains(document.activeElement) && document.activeElement.matches('textarea, input'));
    if (typing || (!inView(n) && !document.getElementById('n-' + n.id))) drawSide(); else drawMain();
  }
  function accept(row) { // false when it has to wait
    const mine = notes.get(row.id);
    if (gone.all()[row.id] || (mine && mine.ver >= row.version)) return true;
    if (mine && (mine.updated > mine.synced)) return true; // send() sorts out notes changed on both sides
    if (mine && busyWith(row.id)) return false;
    if (row.deleted) {
      if (mine) { notes.delete(row.id); dirty.add(row.id); flush(); shown(mine); }
      return true;
    }
    const n = clean({ ...row.data, id: row.id });
    if (!n || (!mine && isEmpty(n))) return true;
    n.ver = row.version; n.synced = n.updated;
    notes.set(n.id, n); store(n); shown(n);
    return true;
  }
  async function pull(a) {
    let from = listed ? cursor : 0, waits = false;
    for (;;) {
      const heads = await a.ok(a.api.from('notes').select('id, version, deleted, seq').eq('owner_id', a.user.id).gt('seq', from).order('seq').limit(500));
      const want = heads.filter(h => { const m = notes.get(h.id); return m ? m.ver < h.version : !h.deleted; });
      for (let i = 0; i < want.length; i += 20) {
        const ids = want.slice(i, i + 20).map(h => h.id);
        const rows = await a.ok(a.api.from('notes').select('id, version, deleted, data').eq('owner_id', a.user.id).in('id', ids));
        for (const row of rows) if (!accept(row)) waits = true;
      }
      if (heads.length) from = heads[heads.length - 1].seq;
      if (heads.length < 500) break;
    }
    if (!waits) { cursor = from; listed = true; }
  }

  /* ---- comments ---- */
  const comments = new Map();
  let commentKey = '';
  async function pullComments(a) {
    const list = await a.ok(a.api.from('comments').select('id, note_id, body, created_at, seen_at').eq('owner_id', a.user.id).order('created_at').limit(1000));
    const key = JSON.stringify(list);
    if (key === commentKey) return;
    commentKey = key;
    comments.clear();
    for (const [id, items] of group(list, c => c.note_id)) comments.set(id, items);
    window.paintComments();
    if (view.type === 'home') drawHome();
    if (view.type === 'room') window.drawRoom();
    if (view.type === 'day' || view.type === 'subject') drawSide();
  }
  window.commentsFor = id => comments.get(id) || [];
  window.seeComments = async (id, button) => { // the student says they have read the teacher's comments on a note
    const a = student(); if (!a) return toast('인터넷 연결을 확인해 주세요');
    if (button) button.disabled = true;
    try { await a.ok(a.api.rpc('seen_comments', { p_note: id })); await pullComments(a); if (view.type === 'room') window.drawRoom(); }
    catch (e) { if (button) button.disabled = false; toast(a.explain(e)); }
  };
  window.newComments = n => (comments.get(n.id) || []).filter(c => !c.seen_at).length;
  window.paintComments = root => {
    for (const box of (root || document).querySelectorAll('.tc')) {
      const list = comments.get(box.dataset.id) || [], fresh = list.some(c => !c.seen_at);
      box.hidden = !list.length;
      const ok = el('button', { className: 'primary', textContent: '확인했어요', onclick: async () => {
        const a = student(); if (!a) return toast('인터넷 연결을 확인해 주세요');
        ok.disabled = true;
        try { await a.ok(a.api.rpc('seen_comments', { p_note: box.dataset.id })); await pullComments(a); }
        catch (e) { ok.disabled = false; toast(a.explain(e)); }
      } });
      box.replaceChildren(el('h2', { textContent: '선생님 코멘트' }), ...list.map(c => el('p', { textContent: c.body })), ...(fresh ? [ok] : list.length ? [el('span', { textContent: '확인했습니다' })] : []));
    }
  };
  window.homeComments = () => {
    const n = all().filter(x => window.newComments(x)).sort((x, y) => y.updated - x.updated);
    $('goComments').hidden = !n.length;
    if (!n.length) return;
    $('goComments').querySelector('.note').textContent = `${label(n[0])}${n.length > 1 ? ` 외 ${n.length - 1}개` : ''} 노트에 선생님 코멘트가 있습니다.`;
    $('goComments').onclick = () => openNote(n[0]);
  };

  /* ---- running ---- */
  async function once(a) {
    if (Date.now() - checkedAt > 300000) {
      const mine = await a.ok(a.api.from('class_members').select('approved_at, display_name').eq('student_id', a.user.id));
      const named = mine.find(m => m.approved_at) || mine[0];
      if (named && named.display_name !== window.myName) { window.myName = named.display_name; if (view.type === 'home') drawHome(); }
      const times = mine.filter(m => m.approved_at).map(m => Date.parse(m.approved_at));
      approvedAt = times.length ? Math.min(...times) : 0;
      checkedAt = Date.now();
    }
    problem = tooBig.size && [...tooBig].some(([id, u]) => notes.has(id) && notes.get(id).updated === u) ? '너무 커서 올리지 못한 노트가 있습니다' : '';
    await pull(a);
    if (approvedAt) { await push(a); if (again) { again = false; await push(a); } if (!listed) await pull(a); }
    await pullComments(a);
  }
  async function run() {
    const a = student();
    clearTimeout(timer); timer = 0; firstChange = 0;
    if (!a || !ready || running || !OWNER) return;
    running = true;
    cloud();
    try {
      const work = () => once(a);
      if (navigator.locks) await navigator.locks.request('cornell-sync-' + OWNER, { ifAvailable: true }, async lock => { if (lock) await work(); }); // one tab at a time
      else await work();
    } catch (e) {
      if (/not_allowed/.test(String(e && e.message))) { checkedAt = 0; approvedAt = 0; } // no longer in a class
      else if (navigator.onLine) problem = '아직 올리지 못했습니다. 다시 시도합니다';
    }
    running = false;
    cloud();
    if (!problem && approvedAt && waiting().length) soon();
  }
  function soon() { // a few seconds after the last change, but never later than 20 seconds after the first
    if (!student()) return;
    const now = Date.now();
    if (!firstChange) firstChange = now;
    clearTimeout(timer);
    timer = setTimeout(run, Math.max(0, Math.min(4000, firstChange + 20000 - now)));
    cloud();
  }
  window.noteSaved = n => { if (n.updated > n.synced) { gone.put(n.id, 0); soon(); } };
  window.noteDropped = n => { if (n.ver) { gone.put(n.id, n.ver); soon(); } };
  window.syncNow = run;
  window.addEventListener('cornell-account', () => run());
  window.addEventListener('online', run);
  window.addEventListener('offline', cloud);
  document.addEventListener('visibilitychange', run);
  setInterval(() => { if (!document.hidden) run(); }, 60000);
})();
