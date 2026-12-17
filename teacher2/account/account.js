document.addEventListener('DOMContentLoaded', async () => {
  const MIN_PW = 8;
  const $ = id => document.getElementById(id);
  const msg = $('msg'), go = $('go');
  const say = (t, ok) => { msg.textContent = t; msg.className = ok ? 'ok' : ''; };
  $('rule').textContent = `至少 ${MIN_PW} 碼，建議用好記的句子，例如 beekids-sunday-honey`;

  let A;
  try { A = await window.BeeAuthReady; } catch (e) { say('無法連線，請稍後再試。'); return; }
  if (!A.session || !A.member) return;

  $('i-name').textContent = A.member.name || '—';
  $('i-email').textContent = A.session.user.email;
  $('i-role').textContent = A.member.role === 'admin' ? '管理者' : '成員';

  $('f').addEventListener('submit', async e => {
    e.preventDefault();
    const cur = $('cur').value, next = $('new').value, again = $('again').value;
    if (next.length < MIN_PW) return say(`新密碼至少需要 ${MIN_PW} 碼。`);
    if (next !== again) return say('兩次輸入的新密碼不一樣。');
    if (next === cur) return say('新密碼不能和目前的密碼相同。');
    go.disabled = true; say('');
    const { error: e1 } = await A.sb.auth.signInWithPassword({ email: A.session.user.email, password: cur });
    if (e1) { say('目前的密碼不正確。'); go.disabled = false; return; }
    const { error: e2 } = await A.sb.auth.updateUser({ password: next });
    go.disabled = false;
    if (e2) {
      say(/different|same/i.test(e2.message) ? '新密碼不能和舊密碼相同。' : '更新失敗：' + e2.message);
      return;
    }
    $('f').reset();
    say('密碼已更新，下次登入請使用新密碼。', true);
  });
});
