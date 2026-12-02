'use strict';
// Google sign-in, classes and invitations. Uses $, el, go, toast, flush, view and OWNER from index.html.
(() => {
  const conf = window.CORNELL_CONFIG || {};
  if (!conf.supabaseUrl || !conf.supabaseKey) {
    window.drawAccount = () => $('accountBody').replaceChildren(panel(el('p', { textContent: '아직 로그인 설정이 되어 있지 않습니다.' })));
    if (view.type === 'account') window.drawAccount();
    return;
  }
  const LIBS = {
    supabase: ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js', 'sha384-0w2KAL2YHP6wKOkUDzkCDGgVvfmHnj02DHeQ6XcHOgTfFsGyonKOpShMH1x6nk9o'],
    qrcode: ['https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js', 'sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k'],
  };
  const SAY = {
    bad_invite: '초대가 만료되었거나 올바르지 않습니다. 선생님께 새 QR을 받아 주세요.',
    bad_name: '이름은 1자에서 20자까지 쓸 수 있습니다.',
    teacher_cannot_join: '선생님 계정으로는 학생으로 참여할 수 없습니다.',
    google_required: '구글 계정으로 로그인해야 합니다.',
    not_allowed: '선생님 권한이 없습니다.',
  };
  const home = () => location.origin + location.pathname;
  let api = null, user = null, role = '', offline = false, drawn = 0;

  function panel(...kids) { return el('section', { className: 'panel' }, ...kids); }
  const p = (textContent, className) => el('p', { textContent, className: className || '' });
  const btn = (textContent, onclick, className) => el('button', { type: 'button', textContent, onclick, className: className || '' });
  const load = name => window[name] ? Promise.resolve() : new Promise((ok, no) => {
    const [src, integrity] = LIBS[name];
    document.head.append(el('script', { src, integrity, crossOrigin: 'anonymous', onload: () => ok(), onerror: () => no(new Error('load')) }));
  });
  const keep = {
    get: k => { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } },
    set: (k, v) => { try { if (v) sessionStorage.setItem(k, v); else sessionStorage.removeItem(k); } catch (e) {} },
  };
  function explain(e) {
    const m = String(e && e.message || '');
    const key = Object.keys(SAY).find(k => m.includes(k));
    return key ? SAY[key] : e && e.code === '23505' ? '이미 초대한 주소입니다.' : e && e.code === '23514' ? '입력한 내용을 확인해 주세요.' : '처리하지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.';
  }
  async function ok(request) { const { data, error } = await request; if (error) throw error; return data; }
  async function act(button, work, done) { // run one action at a time and show what happened
    if (button) button.disabled = true;
    try { await work(); if (done) toast(done); await drawAccount(); }
    catch (e) { toast(explain(e)); }
    if (button) button.disabled = false;
  }

  /* ---- sign in and out ---- */
  async function own(id) { // switch to that account's notes
    if (id === OWNER) return false;
    await flush(true);
    try {
      if (id) localStorage.setItem('cornell:owner', id); else localStorage.removeItem('cornell:owner');
      if ((localStorage.getItem('cornell:owner') || '') !== id) return false;
    } catch (e) { return false; }
    const code = keep.get('cornell:join');
    history.replaceState(null, '', home() + (id && code ? '#join/' + code : '#account')); // also drops the one-time ?code=
    location.reload();
    return true;
  }
  async function signIn() {
    if (!api) return toast(offline ? '인터넷에 연결되지 않았습니다.' : '준비 중입니다. 잠시 뒤 다시 눌러 주세요.');
    if (view.join) keep.set('cornell:join', view.join);
    try { await ok(api.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: home(), queryParams: { prompt: 'select_account' } } })); }
    catch (e) { toast('구글 로그인을 시작하지 못했습니다.'); }
  }
  async function signOut() {
    keep.set('cornell:join', '');
    try { await api.auth.signOut({ scope: 'local' }); } catch (e) {}
    await own('');
  }

  /* ---- pages ---- */
  async function drawAccount() {
    const turn = ++drawn, body = $('accountBody');
    $('signOut').hidden = !user && !OWNER;
    $('who').textContent = user ? `${user.user_metadata && user.user_metadata.name || user.email}, ${role === 'teacher' ? '선생님' : '학생'}` : OWNER ? '로그인 상태를 확인하지 못했습니다' : '로그인하지 않음';
    if (!api) return body.replaceChildren(panel(p(offline ? '인터넷에 연결되지 않아 반 정보를 볼 수 없습니다. 노트는 계속 쓸 수 있습니다.' : '불러오는 중입니다.')));
    if (!user) return body.replaceChildren(signInPanel());
    let parts;
    try { parts = role === 'teacher' ? await teacherPanels() : await studentPanels(); }
    catch (e) { parts = [panel(p(explain(e), 'oops'), btn('다시 불러오기', drawAccount))]; }
    if (turn === drawn) body.replaceChildren(...parts); // ignore an answer that a newer drawing has overtaken
  }
  function signInPanel() {
    return panel(
      el('h3', { textContent: view.join ? '초대받은 반에 참여하기' : '구글 계정으로 로그인' }),
      p(view.join ? '구글 계정으로 로그인하면 반 참여 화면이 나옵니다.' : '선생님은 반을 만들고, 학생은 초대받은 반에 참여할 수 있습니다.'),
      btn('구글로 로그인', signIn, 'primary'),
      el('h4', { textContent: '로그인하면 저장되는 정보' }),
      p('구글 계정의 이메일, 이름, 프로필 사진 주소와 반에서 쓰는 이름이 저장됩니다. 선생님 승인 뒤에는 쓴 노트도 저장됩니다. 만 14세 미만 학생은 보호자 동의를 받은 뒤에 로그인하세요.', 'quiet'),
      el('p', { className: 'quiet' }, el('a', { href: 'privacy.html', textContent: '개인정보 처리방침 보기' })),
      p('공용 태블릿에서는 사용이 끝나면 꼭 로그아웃하세요.', 'quiet'));
  }
  function nameForm(label, join) {
    const name = el('input', { placeholder: '번호와 이름 (예: 3번 김하늘)', maxLength: 20, required: true });
    name.setAttribute('aria-label', '반에서 쓸 이름');
    const send = el('button', { className: 'primary', textContent: label });
    return el('form', { onsubmit: e => { e.preventDefault(); act(send, () => join(name.value.trim()), '참여를 신청했습니다'); } }, name, send);
  }
  async function studentPanels() {
    const parts = [];
    if (view.join) {
      const code = view.join, room = await ok(api.rpc('peek_invite', { p_code: code }));
      parts.push(room ? panel(el('h3', { textContent: room }), p('선생님이 알아볼 수 있게 번호와 이름을 적어 주세요.'),
        nameForm('반에 참여하기', async name => {
          await ok(api.rpc('join_by_code', { p_code: code, p_name: name }));
          keep.set('cornell:join', ''); history.replaceState(null, '', '#account'); syncHash();
        })) : panel(p(SAY.bad_invite, 'oops')));
      if (!room) keep.set('cornell:join', '');
    }
    const [mine, rooms, invites] = await Promise.all([
      ok(api.from('class_members').select('class_id, display_name, approved_at').eq('student_id', user.id)),
      ok(api.from('classes').select('id, name')), ok(api.rpc('my_email_invites'))]);
    for (const i of invites) parts.push(panel(el('h3', { textContent: i.class_name }), p('선생님이 이 반에 초대했습니다.'),
      nameForm('반에 참여하기', name => ok(api.rpc('join_by_email', { p_class: i.class_id, p_name: name })))));
    if (mine.length) parts.push(panel(el('h3', { textContent: '내 반' }), el('ul', { className: 'people' }, ...mine.map(m => {
      const room = rooms.find(c => c.id === m.class_id);
      return el('li', {}, el('span', { textContent: `${room ? room.name : '반'}, ${m.display_name}` }),
        el('span', { className: 'quiet', textContent: m.approved_at ? '참여 중' : '선생님 승인을 기다리는 중' }));
    })), p('반을 잘못 골랐거나 나가야 하면 선생님께 말씀드리세요.', 'quiet')));
    if (!parts.length) parts.push(panel(el('h3', { textContent: '아직 참여한 반이 없습니다' }), p('선생님이 보여 주는 QR을 태블릿 카메라로 찍으면 참여할 수 있습니다.'), btn('초대 다시 확인', drawAccount)));
    return parts;
  }
  function confirmBtn(first, second, run) { // two presses, so a stray tap removes nobody
    const b = btn(first, () => {
      if (b.textContent === second) return run(b);
      b.textContent = second;
      setTimeout(() => { b.textContent = first; }, 4000);
    });
    return b;
  }
  async function teacherPanels() {
    const [rooms, invites, mails, members] = await Promise.all([
      ok(api.from('classes').select('id, name').eq('teacher_id', user.id).order('created_at')),
      ok(api.from('class_invites').select('class_id, code, expires_at')),
      ok(api.from('class_email_invites').select('class_id, email').order('email')),
      ok(api.from('class_members').select('class_id, student_id, display_name, approved_at').order('display_name'))]);
    try { await load('qrcode'); } catch (e) {}
    const name = el('input', { placeholder: '반 이름 (예: 5학년 2반)', maxLength: 40, required: true });
    name.setAttribute('aria-label', '새 반 이름');
    const make = el('button', { className: 'primary', textContent: '반 만들기' });
    const parts = [];
    if (view.join) parts.push(panel(p(SAY.teacher_cannot_join, 'oops')));
    for (const c of rooms) parts.push(roomPanel(c, invites.find(i => i.class_id === c.id), mails.filter(m => m.class_id === c.id), members.filter(m => m.class_id === c.id)));
    parts.push(panel(el('h3', { textContent: rooms.length ? '새 반' : '첫 반을 만들어 보세요' }),
      el('form', { onsubmit: e => { e.preventDefault(); act(make, () => ok(api.rpc('create_class', { p_name: name.value.trim() })), '반을 만들었습니다'); } }, name, make)));
    return parts;
  }
  function roomPanel(c, invite, mails, members) {
    const waiting = members.filter(m => !m.approved_at), joined = members.filter(m => m.approved_at);
    const remove = (m, label) => confirmBtn(label, '정말 ' + label, b => act(b, () => ok(api.from('class_members').delete().eq('class_id', c.id).eq('student_id', m.student_id)), `${m.display_name} 학생을 뺐습니다`));
    const box = panel(el('h3', { textContent: c.name }));

    if (waiting.length) box.append(el('h4', { textContent: `승인을 기다리는 학생 ${waiting.length}명` }),
      p('만 14세 미만은 보호자 동의서를 확인한 뒤 승인하세요.', 'quiet'),
      el('ul', { className: 'people' }, ...waiting.map(m => {
        const approve = btn('승인', () => act(approve, () => ok(api.rpc('approve_member', { p_class: c.id, p_student: m.student_id })), `${m.display_name} 학생을 승인했습니다`), 'primary');
        approve.disabled = true;
        const check = el('input', { type: 'checkbox', onchange: () => { approve.disabled = !check.checked; } });
        return el('li', {}, el('span', { textContent: m.display_name }), el('label', {}, check, '보호자 동의 확인'), approve, remove(m, '거절'));
      })));
    const erase = list => async () => { // accounts go, with their notes and comments; see delete_students in the SQL
      const r = await ok(api.rpc('delete_students', { p_class: c.id, p_students: list ? list.map(m => m.student_id) : null }));
      toast(`학생 계정 ${r.deleted}개를 삭제했습니다` + (r.kept ? `. ${r.kept}명은 다른 선생님 반에도 있어 이 반에서만 뺐습니다` : ''));
    };
    box.append(el('h4', { textContent: `학생 ${joined.length}명` }), joined.length
      ? el('ul', { className: 'people' }, ...joined.map(m => el('li', {}, el('span', { textContent: m.display_name }), remove(m, '내보내기'),
        confirmBtn('계정 삭제', '노트까지 정말 삭제', b => act(b, erase([m]))))))
      : p('아직 승인된 학생이 없습니다.', 'quiet'));

    box.append(el('h4', { textContent: 'QR 초대' }));
    const renew = btn(invite ? '새 QR로 바꾸기' : 'QR 만들기', () => act(renew, () => ok(api.rpc('new_invite', { p_class: c.id })), '새 QR을 만들었습니다. 이전 QR은 쓸 수 없습니다'));
    if (invite) {
      const link = home() + '#join/' + invite.code, over = new Date(invite.expires_at) <= new Date();
      const side = el('div', {}, p(over ? '이 QR은 기한이 지났습니다.' : `${new Date(invite.expires_at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}까지 쓸 수 있습니다.`, over ? 'oops' : ''),
        el('code', { textContent: link }), el('div', { className: 'buttons' },
          btn('링크 복사', async () => { try { await navigator.clipboard.writeText(link); toast('링크를 복사했습니다'); } catch (e) { toast('복사하지 못했습니다. 주소를 길게 눌러 복사해 주세요'); } }),
          renew, btn('초대 중지', e => act(e.target, () => ok(api.rpc('stop_invite', { p_class: c.id })), 'QR 초대를 중지했습니다'))));
      box.append(el('div', { className: 'invite' }, ...(over || !window.qrcode ? [] : [qrImage(link, c.name)]), side));
    } else box.append(renew);

    const mail = el('input', { type: 'email', placeholder: '학생 구글 이메일', required: true, maxLength: 254 });
    mail.setAttribute('aria-label', '초대할 학생 이메일');
    const add = el('button', { textContent: '이메일로 초대' });
    box.append(el('h4', { textContent: '직접 초대' }),
      p('학생이 이 이메일로 로그인하면 초대가 보입니다. 메일은 자동으로 발송되지 않습니다.', 'quiet'),
      el('form', { onsubmit: e => { e.preventDefault(); act(add, () => ok(api.from('class_email_invites').insert({ class_id: c.id, email: mail.value.trim().toLowerCase() })), '초대 목록에 넣었습니다'); } }, mail, add));
    if (mails.length) box.append(el('ul', { className: 'people' }, ...mails.map(m => el('li', {}, el('span', { textContent: m.email }),
      btn('초대 취소', e => act(e.target, () => ok(api.from('class_email_invites').delete().eq('class_id', c.id).eq('email', m.email)), '초대를 취소했습니다'))))));
    const typed = (title, lines, label, work, done) => { // a step that cannot be undone asks for the class name first
      const name = el('input', { placeholder: c.name, maxLength: 40 });
      name.setAttribute('aria-label', '확인을 위한 반 이름');
      const go = el('button', { textContent: label, className: 'danger' });
      go.disabled = true;
      name.oninput = () => { go.disabled = name.value.trim() !== c.name.trim(); };
      return el('details', { className: 'finish' }, el('summary', { textContent: title }), ...lines.map(x => p(x)),
        p('계속하려면 반 이름을 그대로 적어 주세요.', 'quiet'),
        el('form', { onsubmit: e => { e.preventDefault(); if (!go.disabled) act(go, work, done); } }, name, go));
    };
    if (members.length) box.append(typed('학생 계정 모두 삭제', [
      `이 반 학생 ${members.length}명(승인 대기 포함)의 구글 로그인 계정과 서버에 저장된 노트, 코멘트를 모두 지웁니다. 되돌릴 수 없습니다.`,
      '다른 선생님 반에도 있는 학생은 계정을 지우지 않고 이 반에서만 뺍니다. 학생 기기에만 있던 노트와 선생님이 보낸 안내말은 남습니다.',
      '처리방침의 보관 기간이 끝났을 때나 학년을 마칠 때 쓰세요. 학년 마치기보다 먼저 해야 합니다.'], '계정 모두 삭제', erase(null)));
    if (members.length || mails.length || invite) box.append(typed('학년 마치기', [
      `학생 ${members.length}명을 모두 내보내고 초대를 끝냅니다. 되돌릴 수 없습니다. 학생 계정과 노트는 지우지 않습니다.`], '학년 마치기',
      () => ok(api.rpc('finish_class', { p_class: c.id })), '학년을 마쳤습니다'));
    return box;
  }
  function qrImage(text, name) {
    const q = window.qrcode(0, 'M');
    q.addData(text); q.make();
    const n = q.getModuleCount(), ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    svg.setAttribute('viewBox', `0 0 ${n + 8} ${n + 8}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', name + ' 참여 QR');
    svg.setAttribute('shape-rendering', 'crispEdges');
    path.setAttribute('d', d); svg.append(path);
    return svg;
  }

  /* ---- start ---- */
  const syncHash = () => { routed = location.hash; view = parse(routed); };
  function drawMenu() {
    $('welcome').hidden = !!(user || OWNER); // only before anyone has signed in on this browser
    $('goAccount').hidden = false;
    $('goAccount').querySelector('.note').textContent = user ? (role === 'teacher' ? '반과 학생을 관리합니다.' : '내 반을 확인합니다.') : OWNER ? '반 정보를 확인합니다.' : '구글 계정으로 로그인하고 반에 참여합니다.';
  }
  window.drawAccount = drawAccount;
  $('goAccount').onclick = () => go('#account');
  $('signOut').onclick = signOut;
  $('welcomeTeacher').onclick = $('welcomeStudent').onclick = signIn;
  $('welcomeTry').onclick = () => $('goNew').click();
  (async () => {
    drawMenu();
    const failed = /[?&#]error(_description)?=/.test(location.search + location.hash);
    const back = /[?&]code=/.test(location.search);
    try {
      await load('supabase');
      const client = window.supabase.createClient(conf.supabaseUrl, conf.supabaseKey, { auth: { flowType: 'pkce', storageKey: 'cornell-auth' } });
      const { data, error } = await client.auth.getSession();
      user = data && data.session ? data.session.user : null;
      if (!user && OWNER && (error || !navigator.onLine)) throw error || new Error('offline'); // keep showing this account's notes
      if (await own(user ? user.id : '')) return;
      if (user) role = await ok(client.rpc('my_role'));
      api = client;
      client.auth.onAuthStateChange((event, session) => { // signed out or switched in another tab
        const id = session && session.user ? session.user.id : '';
        if ((event === 'SIGNED_OUT' || event === 'SIGNED_IN') && id !== OWNER) setTimeout(() => own(id), 0);
      });
    } catch (e) { offline = true; }
    if (api && user) window.Account = { api, user, role, ok, explain, confirmBtn };
    window.dispatchEvent(new Event('cornell-account'));
    if (failed || back) history.replaceState(null, '', home() + '#account'), render('#account');
    if (failed) toast('로그인을 마치지 못했습니다. 다시 시도해 주세요.');
    drawMenu();
    const code = keep.get('cornell:join');
    if (user && code && view.join !== code) go('#join/' + code); else if (view.type === 'account') drawAccount();
  })();
})();
