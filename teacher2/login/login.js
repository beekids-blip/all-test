document.addEventListener('DOMContentLoaded', async () => {
  const f = document.getElementById('f'), go = document.getElementById('go'), msg = document.getElementById('msg');
  const pw = document.getElementById('password'), showPw = document.getElementById('show-password');
  const q = new URLSearchParams(location.search);
  const show = t => { msg.textContent = t; };
  const base = new URL('../', location.href);
  const target = () => {
    const n = q.get('next');
    if (n) {
      try {
        const u = new URL(n, location.origin);
        if (u.href.startsWith(base.href) && !/\/login\/login\.html$/.test(u.pathname)) return u.href;
      } catch (e) {}
    }
    return new URL('index.html', base).href;
  };

  showPw.addEventListener('change', () => {
    pw.type = showPw.checked ? 'text' : 'password';
    showPw.setAttribute('aria-label', showPw.checked ? '隱藏密碼' : '顯示密碼');
  });

  if (q.get('msg') === 'denied') show('此帳號尚未開通或已停用，請聯絡負責人。');

  let A;
  try { A = await window.BeeAuthReady; }
  catch (e) { show('無法連線到登入服務，請檢查網路後重新整理。'); return; }

  if (A.session && A.member && A.member.active) return location.replace(target());

  f.addEventListener('submit', async e => {
    e.preventDefault();
    go.disabled = true; show('');
    const { data, error } = await A.sb.auth.signInWithPassword({
      email: document.getElementById('email').value.trim().toLowerCase(),
      password: pw.value,
    });
    if (error) { show('帳號或密碼不正確。'); go.disabled = false; return; }
    const { data: m } = await A.sb.from('members').select('active')
      .eq('email', (data.user.email || '').toLowerCase()).maybeSingle();
    if (!m || !m.active) {
      await A.sb.auth.signOut();
      show('此帳號尚未開通或已停用，請聯絡負責人。');
      go.disabled = false; return;
    }
    location.replace(target());
  });
});
