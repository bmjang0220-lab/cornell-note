'use strict';
// The teacher's view of students' notes (read only) and comments.
(() => {
  const acct = () => window.Account || null;
  const p = (textContent, className) => el('p', { textContent, className: className || '' });
  const btn = (textContent, onclick, className) => el('button', { type: 'button', textContent, onclick, className: className || '' });
  const panel = (...kids) => el('section', { className: 'panel' }, ...kids);
  const body = (...kids) => $('classBody').replaceChildren(...kids);
  const pick = { room: '', day: '', subject: '', student: '' };
  let turn = 0;

  const phrases = {
    key: 'cornell:phrases:' + OWNER,
    get() { try { const v = JSON.parse(localStorage.getItem(this.key)); if (Array.isArray(v)) return v.filter(x => typeof x === 'string').slice(0, 20); } catch (e) {} return ['핵심 단서를 질문으로 잘 만들었어요.', '요약을 자기 말로 한 문장 더 써 보세요.']; },
    set(v) { try { localStorage.setItem(this.key, JSON.stringify(v.slice(0, 20))); } catch (e) {} },
  };

  function inkPicture(n) {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 1000 ${n.inkHeight}`); svg.setAttribute('class', 'inkview'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', '학생이 쓴 그림과 손글씨');
    for (const s of n.ink) {
      const path = document.createElementNS(ns, 'path');
      let d = `M${s[0]} ${s[1]}`;
      if (s.length === 3) d += 'h0.1';
      for (let i = 3; i < s.length; i += 3) d += `L${s[i]} ${s[i + 1]}`;
      path.setAttribute('d', d); path.setAttribute('stroke-width', String(1.6 + s[s.length - 1] * .3));
      svg.append(path);
    }
    return svg;
  }
  function paper(n) { // a page as the student sees it, but nothing can be changed
    const rows = n.rows.filter(r => r.cue.trim() || r.note.trim());
    const s = el('article', { className: 'sheet readonly' }, el('header', { className: 'head' }, el('h3', { className: 'rsubject', textContent: subjName(subj(n)) }),
      el('div', { className: 'meta' }, el('span', { textContent: n.unit || '단원명 없음' }), el('span', { textContent: dayText(n.date, LONG) }), ...(n.guide ? [el('span', { textContent: '안내말로 시작함' })] : []))),
      el('div', { className: 'cols' }, el('div', { textContent: '핵심 단서' }), el('div', { textContent: '필기' })));
    for (const r of rows) s.append(el('div', { className: 'row' }, el('div', { className: 'cue', textContent: r.cue }), el('div', { className: 'note', textContent: r.note })));
    if (!rows.length) s.append(el('div', { className: 'row' }, el('div', { className: 'cue' }), el('div', { className: 'note', textContent: '아직 필기가 없습니다.' })));
    s.append(el('section', { className: 'summary' }, el('h2', { textContent: '요약' }), p(n.summary.trim() || '아직 요약이 없습니다.', 'rtext')));
    if (n.inkText.trim()) s.append(el('section', { className: 'summary' }, el('h2', { textContent: 'S펜으로 쓴 글자' }), p(n.inkText, 'rtext')));
    if (n.ink.length) s.append(el('section', { className: 'summary' }, el('h2', { textContent: '그림·손글씨' }), inkPicture(n)));
    return s;
  }

  window.drawClassPage = async () => {
    const mine = ++turn, a = acct();
    if (!a) return body(panel(p('선생님 계정으로 로그인하면 쓸 수 있습니다.'), btn('우리 반으로 가기', () => go('#account'))));
    if (a.role !== 'teacher') return body(panel(p('선생님만 쓸 수 있는 화면입니다.')));
    if (!pick.day) pick.day = today();
    if (!$('classBody').children.length) body(panel(p('불러오는 중입니다.')));
    try {
      const rooms = await a.ok(a.api.from('classes').select('id, name').eq('teacher_id', a.user.id).order('created_at'));
      if (!rooms.some(r => r.id === pick.room)) pick.room = rooms.length ? rooms[0].id : '';
      if (!pick.room) { if (mine === turn) body(panel(p('먼저 반을 만들어 주세요.'), btn('우리 반으로 가기', () => go('#account'), 'primary'))); return; }
      const people = await a.ok(a.api.from('class_members').select('student_id, display_name, approved_at').eq('class_id', pick.room));
      const kids = people.filter(m => m.approved_at).sort((x, y) => x.display_name.localeCompare(y.display_name, 'ko', { numeric: true }));
      const ids = kids.map(k => k.student_id);
      const [heads, guides] = await Promise.all([
        ids.length ? a.ok(a.api.from('notes').select('owner_id, id, subject, guide_id, changed_at, rows:data->rows, summary:data->>summary').in('owner_id', ids).eq('day', pick.day).eq('deleted', false).limit(1000)) : [],
        a.ok(a.api.from('guides').select('id, subject').eq('class_id', pick.room).eq('day', pick.day).not('sent_at', 'is', null))]);
      const said = heads.length ? await a.ok(a.api.from('comments').select('id, owner_id, note_id, body, created_at, seen_at').in('owner_id', ids).in('note_id', heads.map(h => h.id)).order('created_at').limit(1000)) : [];
      if (mine !== turn) return;
      const subjects = [...new Set(heads.map(h => h.subject.trim()))].sort((x, y) => x.localeCompare(y, 'ko'));
      if (pick.subject && !subjects.includes(pick.subject)) pick.subject = '';
      const seen = heads.filter(h => !pick.subject || h.subject.trim() === pick.subject);
      const tools = toolbar(rooms, subjects);
      const kid = kids.find(k => k.student_id === pick.student);
      if (!kid) return body(...(pick.day === today() ? [lesson(kids, seen, guides, said)] : []), tools, roster(kids, seen, guides, said));
      const list = seen.filter(h => h.owner_id === kid.student_id);
      const [rows, stars] = await Promise.all([list.length ? a.ok(a.api.from('notes').select('id, data').eq('owner_id', kid.student_id).in('id', list.map(h => h.id)).limit(200)) : [],
        a.ok(a.api.rpc('featured_list'))]);
      if (mine !== turn) return;
      body(tools, ...onePerson(kids, kid, rows, said, stars.filter(f => f.class_id === pick.room && f.owner_id === kid.student_id)));
    } catch (e) { if (mine === turn) body(panel(p(a.explain(e), 'oops'), btn('다시 불러오기', window.drawClassPage))); }
  };
  function toolbar(rooms, subjects) {
    const room = el('select', { onchange: () => { pick.room = room.value; pick.student = ''; window.drawClassPage(); } }, ...rooms.map(r => el('option', { value: r.id, textContent: r.name })));
    room.value = pick.room;
    const day = el('input', { type: 'date', value: pick.day, onchange: () => { if (isDay(day.value)) { pick.day = day.value; window.drawClassPage(); } } });
    const subject = el('select', { onchange: () => { pick.subject = subject.value; window.drawClassPage(); } }, el('option', { value: '', textContent: '모든 과목' }), ...subjects.filter(Boolean).map(s => el('option', { value: s, textContent: s })));
    subject.value = pick.subject;
    return panel(el('div', { className: 'editor fields' }, el('label', { className: 'f' }, '반', room), el('label', { className: 'f' }, '날짜', day), el('label', { className: 'f' }, '과목', subject)), btn('새로 불러오기', window.drawClassPage));
  }
  /* ---- B: today's lesson, in the order it happens ---- */
  const progress = h => { // what a student has written, read from the list without loading pictures
    const rows = Array.isArray(h.rows) ? h.rows : h.data && Array.isArray(h.data.rows) ? h.data.rows : [];
    const summary = typeof h.summary === 'string' ? h.summary : h.data ? String(h.data.summary || '') : '';
    return [rows.some(r => r && String(r.note || '').trim()), rows.some(r => r && String(r.cue || '').trim()), !!summary.trim()];
  };
  function lesson(kids, heads, guides, said) {
    const by = id => heads.filter(h => h.owner_id === id).map(progress);
    const count = i => kids.filter(k => by(k.student_id).some(p => p[i])).length;
    const none = kids.filter(k => !by(k.student_id).length), talked = new Set(said.map(c => c.owner_id)).size;
    const bar = (label, n) => el('div', { className: 'meter' }, el('span', { textContent: label }), el('span', { className: 'track' }, el('span', { className: 'fillbar', style: `width:${kids.length ? Math.round(n / kids.length * 100) : 0}%` })), el('b', { textContent: `${n}/${kids.length}` }));
    const step = (no, title, done, ...kids2) => el('li', { className: done ? 'done' : '' }, el('h4', { textContent: `${done ? '✓' : no} ${title}` }), ...kids2);
    return panel(el('h3', { textContent: '오늘 수업' }), el('ol', { className: 'lesson' },
      step('1. ', '수업 전: 안내말 보내기', guides.length > 0, guides.length ? p(`안내말 ${guides.length}개를 보냈습니다.`, 'quiet') : btn('안내말 보내기', () => go('#guides/new'), 'primary')),
      step('2. ', '수업 중: 학생들이 쓰는 중', false, bar('노트 시작', kids.length - none.length), bar('1. 필기', count(0)), bar('2. 핵심 단서', count(1)), bar('3. 요약', count(2)),
        ...(none.length ? [p('아직 시작 안 함: ' + none.map(k => k.display_name).join(', '), 'quiet')] : []), p('30초마다 새로 불러옵니다.', 'quiet')),
      step('3. ', '수업 후: 코멘트 남기기', talked > 0, p(talked ? `${talked}명에게 코멘트를 남겼습니다.` : '아래 목록에서 학생을 눌러 코멘트를 남기세요.', 'quiet'))));
  }
  setInterval(() => { // keep today's numbers fresh while the teacher watches the class
    if (view.type === 'class' && !pick.student && pick.day === today() && !document.hidden && !(document.activeElement && document.activeElement.matches('textarea, input, select'))) window.drawClassPage();
  }, 30000);
  function roster(kids, heads, guides, said) {
    if (!kids.length) return panel(p('승인된 학생이 없습니다.', 'quiet'));
    const wrote = new Set(heads.map(h => h.owner_id)).size;
    return panel(el('h3', { textContent: dayText(pick.day, LONG) }), p(`학생 ${kids.length}명 가운데 ${wrote}명이 노트를 썼습니다.`),
      el('ul', { className: 'people wide' }, ...kids.map(k => {
        const mine = heads.filter(h => h.owner_id === k.student_id), talk = said.filter(c => c.owner_id === k.student_id && mine.some(h => h.id === c.note_id));
        const begun = guides.filter(g => mine.some(h => h.guide_id === g.id)).length;
        const marks = mine.map(h => { const q = progress(h); return `${subjName(h.subject.trim())} ${q.map((x, i) => (x ? '✓' : '·') + ['필기', '단서', '요약'][i]).join(' ')}`; });
        const info = [mine.length ? marks.join(' | ') : '아직 노트 없음', ...(guides.length ? [`안내말 ${begun}/${guides.length} 시작`] : []),
          ...(talk.length ? [`코멘트 ${talk.length}개${talk.every(c => c.seen_at) ? ', 모두 확인' : ''}`] : [])];
        const open = btn('노트 보기', () => { pick.student = k.student_id; window.drawClassPage(); scrollTo(0, 0); }, mine.length && !talk.length ? 'primary' : '');
        open.disabled = !mine.length;
        return el('li', {}, el('span', { className: 'ginfo' }, el('b', { textContent: k.display_name }), info.join(' / ')), open);
      })));
  }
  function onePerson(kids, kid, rows, said, stars) {
    const at = kids.indexOf(kid), move = (to, text) => { const b = btn(text, () => { pick.student = to ? to.student_id : ''; window.drawClassPage(); scrollTo(0, 0); }); b.disabled = !to; return b; };
    const list = rows.map(r => clean({ ...r.data, id: r.id })).filter(Boolean).sort(byCreated);
    return [panel(el('h3', { textContent: kid.display_name }), el('div', { className: 'buttons' }, btn('학생 목록', () => { pick.student = ''; window.drawClassPage(); }), move(kids[at - 1], '이전 학생'), move(kids[at + 1], '다음 학생'))),
      ...(list.length ? list.map(n => el('section', { className: 'panel' }, paper(n), talkBox(kid, n, said.filter(c => c.owner_id === kid.student_id && c.note_id === n.id), stars.find(f => f.note_id === n.id)))) : [panel(p('이 날 쓴 노트가 없습니다.', 'quiet'))])];
  }
  function talkBox(kid, n, list, star) {
    const a = acct(), box = el('div', { className: 'talk' }, el('h4', { textContent: '코멘트' }));
    const act = async (b, work, done) => {
      b.disabled = true;
      try { await work(); toast(done); await window.drawClassPage(); } catch (e) { toast(a.explain(e)); b.disabled = false; }
    };
    for (const c of list) {
      const li = el('div', { className: 'said' }, el('p', { textContent: c.body }), el('div', { className: 'buttons' }, el('span', { className: 'quiet', textContent: c.seen_at ? '학생이 확인함' : '아직 확인 전' }),
        btn('고치기', () => {
          const t = el('textarea', { value: c.body, maxLength: 1000 }), ok = btn('고친 내용 저장', () => { if (t.value.trim()) act(ok, () => a.ok(a.api.from('comments').update({ body: t.value.trim() }).eq('id', c.id)), '코멘트를 고쳤습니다'); }, 'primary');
          t.setAttribute('aria-label', '코멘트 고치기');
          li.replaceChildren(t, el('div', { className: 'buttons' }, ok, btn('그만두기', window.drawClassPage))); t.focus();
        }),
        a.confirmBtn('삭제', '정말 삭제', b => act(b, () => a.ok(a.api.from('comments').delete().eq('id', c.id)), '코멘트를 삭제했습니다'))));
      box.append(li);
    }
    const key = `cornell:talk:${OWNER}:${kid.student_id}:${n.id}`;
    const t = el('textarea', { maxLength: 1000, placeholder: `${kid.display_name} 학생에게 남길 코멘트`, oninput: () => { try { sessionStorage.setItem(key, t.value); } catch (e) {} } });
    t.setAttribute('aria-label', '새 코멘트');
    try { t.value = sessionStorage.getItem(key) || ''; } catch (e) {}
    const send = btn('코멘트 보내기', () => {
      const text = t.value.trim();
      if (!text) return toast('코멘트를 적어 주세요');
      act(send, async () => { await a.ok(a.api.from('comments').insert({ owner_id: kid.student_id, note_id: n.id, body: text })); try { sessionStorage.removeItem(key); } catch (e) {} }, '코멘트를 보냈습니다');
    }, 'primary');
    const quick = el('div', { className: 'buttons quick' });
    const drawQuick = () => quick.replaceChildren(...phrases.get().map(x => btn(x, () => { t.value = [t.value.trim(), x].filter(Boolean).join(' '); t.oninput(); t.focus(); })));
    drawQuick();
    const keep = btn('자주 쓰는 말에 추가', () => { const x = t.value.trim(); if (!x) return toast('먼저 코멘트를 적어 주세요'); phrases.set([...phrases.get().filter(y => y !== x), x]); drawQuick(); toast('자주 쓰는 말에 넣었습니다'); });
    const trim = btn('자주 쓰는 말 정리', () => {
      quick.replaceChildren(...phrases.get().map(x => btn('× ' + x, () => { phrases.set(phrases.get().filter(y => y !== x)); trim.onclick(); })), btn('정리 마치기', drawQuick, 'primary'));
    });
    box.append(quick, t, el('div', { className: 'buttons' }, send, keep, trim), starBox(kid, n, star, act));
    return box;
  }
  /* ---- praised notes: a copy of a good page shown to the whole class ---- */
  function starBox(kid, n, star, act) {
    const a = acct(), box = el('div', { className: 'starbox' });
    if (star) return box.append(p(`⭐ 칭찬 노트로 올라가 있습니다 (${star.display_name ? '이름 표시' : '이름 가림'}). ${star.praise ? '"' + star.praise + '"' : ''}`),
      a.confirmBtn('칭찬 노트에서 내리기', '정말 내리기', b => act(b, () => a.ok(a.api.rpc('unfeature', { p_id: star.id })), '칭찬 노트에서 내렸습니다'))), box;
    const open = btn('⭐ 칭찬 노트로 올리기', () => {
      const praise = el('textarea', { maxLength: 500, placeholder: '친구들에게 보여 줄 칭찬 한마디 (예: 핵심 단서를 질문으로 잘 만들었어요)' });
      praise.setAttribute('aria-label', '칭찬 한마디');
      const name = el('input', { type: 'checkbox' }), ink = el('input', { type: 'checkbox' });
      const go = btn('반 친구들에게 올리기', () => act(go, () => a.ok(a.api.rpc('feature_note', { p_class: pick.room, p_owner: kid.student_id, p_note: n.id,
        p_praise: praise.value.trim(), p_show_name: name.checked, p_with_ink: ink.checked })), '칭찬 노트로 올렸습니다'), 'primary');
      box.replaceChildren(el('h4', { textContent: '칭찬 노트로 올리기' }), praise,
        el('label', { className: 'tick' }, name, `이름 표시 (${kid.display_name})`), el('label', { className: 'tick' }, ink, '그림·손글씨도 함께 보여 주기'),
        p('올리는 순간의 내용이 복사되어 같은 반 친구들에게 보입니다. 학생이 원하면 직접 내릴 수 있습니다.', 'quiet'),
        el('div', { className: 'buttons' }, go, btn('그만두기', () => box.replaceChildren(open))));
      praise.focus();
    });
    box.append(open);
    return box;
  }

  window.paperView = paper;
  $('goClass').onclick = () => { pick.student = ''; go('#class'); };
  window.addEventListener('cornell-account', () => {
    $('goClass').hidden = !(acct() && acct().role === 'teacher');
    $('goClass').querySelector('.cue').textContent = '오늘 수업';
    $('goClass').querySelector('.note').textContent = '학생들이 어디까지 썼는지 보고 코멘트를 남깁니다.';
    if (view.type === 'class') window.drawClassPage();
  });
  if (view.type === 'class') window.drawClassPage();
})();
