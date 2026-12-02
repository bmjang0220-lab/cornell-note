'use strict';
// Messenger-style view for students: a list of subject "rooms", and in each room the teacher's guides and comments
// as speech bubbles, with the student's notes as cards. Writing still happens on the Cornell page.
(() => {
  const acct = () => window.Account || null;
  const btn = (textContent, onclick, className) => el('button', { type: 'button', textContent, onclick, className: className || '' });
  const at = (day, hour) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, hour || 8).getTime(); };
  const stamp = (ms, day) => Number.isFinite(ms) ? ms : at(day);
  const short = t => {
    if (!Number.isFinite(t)) return '';
    const d = new Date(t), now = new Date(), same = dayOf(d) === dayOf(now);
    if (same) return d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
    if (dayOf(new Date(now - 864e5)) === dayOf(d)) return '어제';
    return d.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
  };
  const firstLine = s => String(s || '').split('\n').find(x => x.trim()) || '';
  const avatar = s => paint(el('span', { className: 'avatar', textContent: lookOf(s)[0] }), s);

  function events(subject) { // everything that happened in one subject, oldest first
    const list = [];
    for (const n of all().filter(x => subj(x) === subject)) {
      const made = n.created > 1e12 ? n.created : at(n.date, 9); // when the page was started
      list.push({ t: made, day: n.date, kind: 'note', n });
      for (const c of window.commentsFor ? window.commentsFor(n.id) : []) {
        const said = stamp(Date.parse(c.created_at), n.date);
        list.push({ t: said, day: n.date, kind: 'comment', c, n });
        if (c.seen_at) { const read = Date.parse(c.seen_at); list.push({ t: Number.isFinite(read) ? read : said + 1, day: n.date, kind: 'seen', c, n }); }
      }
    }
    for (const g of window.recentGuides ? window.recentGuides() : []) if (g.subject === subject) list.push({ t: stamp(Date.parse(g.sent_at), g.day), day: g.day, kind: 'guide', g });
    return list.sort((a, b) => a.day.localeCompare(b.day) || a.t - b.t);
  }
  const begun = g => all().find(n => n.guide === g.id);
  const unread = evs => evs.filter(e => (e.kind === 'guide' && !begun(e.g)) || (e.kind === 'comment' && !e.c.seen_at)).length;
  function preview(e) {
    if (e.kind === 'guide') return '선생님: ' + (firstLine(e.g.message) || `${e.g.subject} 안내말을 보냈어요`);
    if (e.kind === 'comment') return '선생님: ' + firstLine(e.c.body);
    if (e.kind === 'seen') return '나: 확인했어요';
    return '나: ' + (complete(e.n) ? '노트 완성 ✓' : parts(e.n).map(([name, on]) => (on ? '✓' : '○') + name).join(' '));
  }

  /* ---- the list on the home page ---- */
  window.drawRooms = box => {
    const subjects = [...new Set([...all().map(subj), ...(window.recentGuides ? window.recentGuides().map(g => g.subject) : [])])].filter(Boolean);
    const rooms = subjects.map(s => { const evs = events(s); return { s, evs, last: evs[evs.length - 1] }; }).filter(r => r.last)
      .sort((a, b) => b.last.day.localeCompare(a.last.day) || b.last.t - a.last.t);
    box.replaceChildren(...rooms.map(({ s, evs, last }) => {
      const count = unread(evs);
      return el('button', { className: 'roomrow', onclick: () => go('#room/' + encodeURIComponent(s)) }, avatar(s),
        el('span', { className: 'rtxt' }, el('b', { textContent: s }), el('span', { textContent: preview(last) })),
        el('span', { className: 'rmeta' }, el('span', { textContent: last.day === today() ? short(last.t) : short(at(last.day, 12)) }),
          ...(count ? [el('span', { className: 'badge', textContent: String(count) })] : [])));
    }), el('button', { className: 'roomrow add', onclick: () => writeToday(true) }, el('span', { className: 'avatar plus', textContent: '+' }),
      el('span', { className: 'rtxt' }, el('b', { textContent: '과목 추가' }), el('span', { textContent: '오늘 배운 과목을 골라 노트를 시작해요' }))));
  };

  /* ---- one room ---- */
  function bubble(side, text, time, ...extra) {
    return el('div', { className: 'msg ' + side }, ...(side === 'them' ? [el('span', { className: 'avatar teacher', textContent: '선생님' })] : []),
      el('div', { className: 'body' }, ...(side === 'them' ? [el('span', { className: 'who', textContent: '선생님' })] : []),
        el('div', { className: 'bubble' }, el('p', { textContent: text }), ...extra), el('span', { className: 'time', textContent: time })));
  }
  function noteCard(n) {
    const rows = n.rows.filter(r => r.cue.trim() || r.note.trim()).slice(0, 2);
    return el('div', { className: 'msg me' }, el('div', { className: 'body' },
      el('button', { className: 'notecard', onclick: () => openNote(n) },
        el('b', { textContent: `📝 ${subjName(subj(n))} 노트${n.unit.trim() ? ' · ' + n.unit.trim() : ''}` }),
        el('span', { className: 'prog', textContent: complete(n) ? '✓ 완성' : parts(n).map(([name, on]) => (on ? '✓' : '○') + name).join('  ') }),
        ...rows.map(r => el('span', { className: 'mini' }, el('span', { textContent: r.cue || ' ' }), el('span', { textContent: r.note || ' ' }))),
        el('span', { className: 'open', textContent: '노트 펼쳐서 쓰기 ›' }))));
  }
  window.drawRoom = () => {
    const s = view.key, evs = events(s), box = $('roomBody');
    $('roomTitle').replaceChildren(avatar(s), el('span', { textContent: s }));
    const kids = [];
    let day = '';
    for (const e of evs) {
      if (e.day !== day) kids.push(el('div', { className: 'daychip', textContent: dayText(day = e.day, LONG) }));
      if (e.kind === 'note') kids.push(noteCard(e.n));
      else if (e.kind === 'guide') {
        const g = e.g, mine = begun(g);
        kids.push(bubble('them', [g.unit && `[${g.unit}]`, g.message || `${g.subject} 안내말을 보냈어요`].filter(Boolean).join('\n'), short(e.t),
          mine ? el('span', { className: 'hint', textContent: '노트를 시작했어요' }) : btn('초안으로 시작하기', () => window.startGuide(g), 'primary')));
      } else if (e.kind === 'comment') {
        const c = e.c;
        kids.push(bubble('them', c.body, short(e.t), ...(c.seen_at ? [] : [btn('확인했어요', b => window.seeComments(e.n.id, b.target), 'primary')])));
      } else kids.push(bubble('me', '확인했어요 👍', short(e.t)));
    }
    if (!evs.length) kids.push(el('p', { className: 'empty', textContent: '아직 대화가 없어요. 아래 버튼으로 오늘 노트를 시작해 보세요.' }));
    box.replaceChildren(...kids);
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; scrollTo(0, document.body.scrollHeight); });
  };
  $('roomWrite').onclick = () => { // today's page for this subject, new or carried on
    const s = view.key, mine = all().find(n => n.date === today() && subj(n) === s);
    if (mine) return openNote(mine);
    const now = Math.max(Date.now(), ...all().map(n => n.created + 1));
    const n = clean({ id: uid(), subject: s, unit: '', date: today(), created: now, updated: Date.now() });
    notes.set(n.id, n); save(n); openNote(n);
  };
  $('roomBack').onclick = () => go('#home');
})();
