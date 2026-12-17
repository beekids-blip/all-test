/* Bee Kids site shell: 登入守門 + header、麵包屑、本頁目錄、子頁卡片、footer。
 *
 * 新增頁面時，只需要：
 *   1. 複製根目錄的 _template.html 到對應資料夾並修改內容
 *   2. 在下方 NAV 加入一行  { t: '頁面名稱', p: '資料夾/檔名.html' }
 *      只有管理者看得到、進得去的頁面，加上  admin: true
 * p 是「相對於網站根目錄」的路徑，不論頁面在第幾層都一樣。
 *
 * 登入頁 login/login.html 的 <body> 要有 class="login"，這種頁面不會被守門，也不會顯示選單。
 */
(() => {
  const SUPABASE_URL = 'https://bttpfqjdeimuznphuknz.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_zYV5bbM0B6uXV6g7FBhUXw_b03Y4JpP'; // publishable key 可公開，安全靠資料庫的權限規則
  const SB_LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.0/dist/umd/supabase.js';
  const LINKS_CACHE_KEY = 'beelinks_v3';

  const ALL_NAV = [
    { t: '首頁', p: 'index.html' },
    {
      t: '義工',
      p: 'volunteers/index/index.html',
      c: [
        { t: '義工守則', p: 'volunteers/rules/rules.html' },
        { t: '義工成員', p: 'volunteers/members/members.html' },
        { t: '出席請假', p: 'volunteers/service/service.html' },
        {
          t: '義工月會',
          p: 'volunteers/monthmeet/monthly-meeting.html',
          c: [
            { t: '月會課程紀錄', p: 'volunteers/monthmeet/meeting-records.html', hide: true },
          ],
        },
        { t: '年度行事曆', p: 'volunteers/calendar/calendar.html' },
      ],
    },
    { t: '兒童', p: 'children/students.html' },
    { t: '活動', p: 'projects/finished.html' },
    { t: '我的帳號', p: 'account/account.html' },
    { t: '網站管理', p: 'ADM/ADM.html', admin: true },
  ];

  const ROOT = new URL('../', document.currentScript.src);
  const href = p => new URL(p, ROOT).href;
  const path = u => decodeURIComponent(u.endsWith('/') ? u + 'index.html' : u);
  const cur = path(location.pathname);
  const isCur = n => path(new URL(n.p, ROOT).pathname) === cur;
  const isLogin = document.body.classList.contains('login');

  // 先把畫面藏起來，確認登入身分後才顯示
  const hide = document.createElement('style');
  hide.textContent = 'body{visibility:hidden}';
  document.head.appendChild(hide);
  const reveal = () => hide.remove();

  // 其他頁面的程式會等這個 Promise，所以一開始就先建立
  let linksOk, linksFail;
  window.BeeLinksReady = new Promise((ok, fail) => { linksOk = ok; linksFail = fail; });
  window.BeeLinksReady.catch(() => {});

  const loadScript = src => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error('載入失敗：' + src));
    document.head.appendChild(s);
  });

  // ---------- 登入狀態 ----------
  // 登入狀態由 Supabase 存在瀏覽器並自動續期；每次開頁都會向資料庫確認這個人仍是有效成員。
  window.BeeAuthReady = (async () => {
    await loadScript(SB_LIB);
    const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    window.BeeSB = sb;
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return { sb, session: null, member: null };
    const { data: member, error } = await sb.from('members')
      .select('email,name,role,active')
      .eq('email', (session.user.email || '').toLowerCase())
      .maybeSingle();
    if (error) throw error;
    return { sb, session, member };
  })();

  const toLogin = reason => {
    const next = location.pathname + location.search + location.hash;
    location.replace(href('login/login.html') + '?next=' + encodeURIComponent(next) + (reason ? '&msg=' + reason : ''));
  };

  const fail = err => {
    console.error(err);
    document.body.insertAdjacentHTML('afterbegin',
      '<p style="margin:0;padding:12px 16px;background:#fff3cd;color:#5c4400;font:16px/1.5 sans-serif">' +
      '登入服務暫時無法使用，請檢查網路後重新整理。若持續發生，請聯絡負責人。</p>');
    reveal();
    linksFail(err);
  };

  window.BeeAuthReady.then(async a => {
    if (isLogin) return reveal(); // 登入頁自己處理登入
    if (!a.session) return toLogin();
    if (!a.member || !a.member.active) {
      await a.sb.auth.signOut();
      try { sessionStorage.removeItem(LINKS_CACHE_KEY); } catch (e) {}
      return toLogin('denied');
    }
    const isAdmin = a.member.role === 'admin';
    const adminPage = ALL_NAV.some(n => n.admin && isCur(n));
    if (adminPage && !isAdmin) return location.replace(href('index.html'));
    boot(a, isAdmin);
    reveal();
  }).catch(fail);

  // ---------- 網站外殼 ----------
  function boot(a, isAdmin) {
    const NAV = ALL_NAV.filter(n => !n.admin || isAdmin);
    const find = (list, trail = []) => {
      for (const n of list) {
        const t = [...trail, n];
        if (isCur(n)) return t;
        const r = n.c && find(n.c, t);
        if (r) return r;
      }
    };
    const trail = find(NAV) || [];
    const node = trail[trail.length - 1];
    const link = n => `<a href="${href(n.p)}"${isCur(n) ? ' aria-current="page"' : ''}>${n.t}</a>`;

    // Header
    const vis = n => (n.c || []).filter(x => !x.hide); // 只取沒隱藏的子頁
    const sub = n => vis(n).length
      ? `<li class="grp">${link(n)}<ul>${vis(n).map(sub).join('')}</ul></li>`
      : `<li>${link(n)}</li>`;
    const top = n => vis(n).length
      ? `<li class="has-sub${trail[0] === n ? ' on' : ''}">${link(n)}<ul class="sub">${vis(n).map(sub).join('')}</ul></li>`
      : `<li class="${trail[0] === n ? 'on' : ''}">${link(n)}</li>`;
    const who = (a.member.name || a.member.email).replace(/[<>&"]/g, '');

    document.body.insertAdjacentHTML(
      'afterbegin',
      `<a class="skip" href="#main">跳到主要內容</a>
       <header class="site-header"><div class="bar">
         <a class="brand" href="${href('index.html')}"><img src="${href('assets/img/純LOGO_透明.png')}" alt="Bee Kids">Bee Kids</a>
         <button class="menu-btn" aria-expanded="false" aria-controls="nav">選單</button>
         <nav id="nav" aria-label="主選單"><ul>${NAV.map(top).join('')}<li><a href="#" data-logout title="${who}">登出</a></li></ul></nav>
       </div></header>`
    );

    const btn = document.querySelector('.menu-btn');
    const nav = document.getElementById('nav');
    btn.addEventListener('click', () => {
      btn.setAttribute('aria-expanded', nav.classList.toggle('open'));
    });

    document.querySelector('[data-logout]').addEventListener('click', async e => {
      e.preventDefault();
      try { sessionStorage.removeItem(LINKS_CACHE_KEY); } catch (err) {}
      await a.sb.auth.signOut();
      location.replace(href('login/login.html'));
    });

    // Favicon
    document.head.insertAdjacentHTML('beforeend', `<link rel="icon" href="${href('assets/img/純LOGO_透明.png')}">`);

    const main = document.querySelector('main.page') || document.createElement('main');
    const article = main.querySelector('article') || document.createElement('article');

    // 連結集中管理（現在改由 Supabase 的 links 資料表讀取）
    loadScript(href('assets/link.js'))
      .then(() => window.BeeLinks.ready.then(() => linksOk(window.BeeLinks)))
      .catch(err => linksFail(err));

    // Breadcrumb
    if (trail.length > 1) {
      const crumbs = [NAV[0], ...trail.slice(0, -1)].map(link).join('<span>/</span>');
      article.insertAdjacentHTML('afterbegin', `<nav class="crumbs" aria-label="麵包屑">${crumbs}</nav>`);
    }

    // Child page cards: <div data-children></div> (current page) or data-children="root" (all sections)
    document.querySelectorAll('[data-children]').forEach(el => {
      const list = el.dataset.children === 'root'
        ? NAV.slice(1)
        : ((node && node.c) || []).filter(x => !x.hide);

      if (!list.length) return el.remove();

      if (el.classList.contains('btns')) { // 放在 hero 裡：用按鈕樣式
        const brk = +el.dataset.break || 0; // data-break="2"：第 2 顆後面換行
        el.innerHTML = list.map((n, i) =>
          `<a class="btn line" href="${href(n.p)}">${n.t}</a>` +
          (brk && i === brk - 1 ? '<span class="btns-br"></span>' : '')
        ).join('');
        return;
      }

      el.className = 'cards'; // 其他地方：卡片樣式
      el.innerHTML = list.map(n => `<a class="card" href="${href(n.p)}"><b>${n.t}</b></a>`).join('');
    });

    // In-page TOC
    let tocObserver;
    const renderTOC = () => {
      if (main.classList.contains('no-toc')) return;
      const old = main.querySelector('.toc');
      if (old) old.remove();
      if (tocObserver) tocObserver.disconnect();

      const hs = [...article.querySelectorAll('h2')];
      if (hs.length >= 3) {
        main.classList.remove('solo');
        hs.forEach((h, i) => {
          if (!h.id) h.id = 'sec-' + (i + 1);
        });
        main.insertAdjacentHTML(
          'beforeend',
          `<aside class="toc" aria-label="本頁目錄"><b>本頁內容</b>${hs.map(h =>
            `<a class="${h.tagName.toLowerCase()}" href="#${h.id}">${h.textContent}</a>`
          ).join('')}</aside>`
        );
        const links = [...main.querySelectorAll('.toc a')];
        tocObserver = new IntersectionObserver(
          es => es.forEach(e => {
            if (e.isIntersecting) {
              links.forEach(l => l.classList.toggle('on', l.hash === '#' + e.target.id));
            }
          }),
          { rootMargin: '-80px 0px -70% 0px' }
        );
        hs.forEach(h => tocObserver.observe(h));
      } else {
        main.classList.add('solo');
      }
    };

    if (!main.classList.contains('no-toc')) {
      renderTOC();
      document.addEventListener('records-rendered', renderTOC);
    }

    // Footer
    document.body.insertAdjacentHTML(
      'beforeend',
      `<footer class="site-footer"><div>
         <span>Bee Kids｜財團法人基督教台北真道教會</span>
         <a href="mailto:beekids@truth.org.tw">beekids@truth.org.tw</a>
       </div></footer>`
    );
  }
})();
