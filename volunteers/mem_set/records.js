/* 月會課程紀錄：只從 Google 試算表 CSV 載入資料，不保留頁面內的備援清單。 */
(() => {
  const box = document.querySelector('[data-records]');
  if (!box) return;

  const WD = '日一二三四五六';
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const url = s => /^https?:\/\//i.test(s || '') ? s.trim() : '';
  const yt = u => {
    const m = u.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|live\/|shorts\/))([\w-]{11})/);
    return m ? m[1] : '';
  };

  box.innerHTML = '<p class="callout">正在載入試算表課程資料…</p>';

  const parseCSV = text => {
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else quoted = false;
        } else field += c;
      } else if (c === '"') {
        quoted = true;
      } else if (c === ',') {
        row.push(field); field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some(v => v.trim())) rows.push(row);
        row = [];
      } else field += c;
    }
    if (field !== '' || row.length) {
      row.push(field);
      if (row.some(v => v.trim())) rows.push(row);
    }
    return rows;
  };

  const render = rows => {
    const rec = rows.map(r => {
      const m = (r.date || '').match(/^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})$/);
      if (!m || !r.title) return null;
      const d = new Date(+m[1], +m[2] - 1, +m[3]);
      return {
        d, y: +m[1], title: r.title, time: r.time || '', teacher: r.teacher || '',
        video: url(r.video), doc: url(r.doc), slides: url(r.slides),
        date: `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}（${WD[d.getDay()]}）`
      };
    }).filter(Boolean).sort((a, b) => b.d - a.d);

    if (!rec.length) {
      box.innerHTML = '<p class="callout">試算表目前沒有可顯示的課程資料。</p>';
      return;
    }

    const card = r => {
      const id = r.video && yt(r.video);
      const btn = (href, t) => `<a class="btn solid" href="${esc(href)}" target="_blank" rel="noopener">${t}</a>`;
      const btns = (id ? '<button type="button" class="btn vid" data-yt="' + id + '" aria-expanded="false">▶ 觀看影片</button>' : '')
        + (r.video && !id ? btn(r.video, '觀看影片') : '')
        + (r.doc ? btn(r.doc, '課程講義') : '')
        + (r.slides ? btn(r.slides, '課程簡報') : '');
      return `<section class="rec"><div class="rec-info"><h3>${esc(r.title)}</h3>`
        + `<p class="rec-meta"><span>授課時間：${esc(r.date + r.time)}</span>${r.teacher ? `<span>授課老師：${esc(r.teacher)}</span>` : ''}</p></div>`
        + `${btns ? `<div class="rec-btns">${btns}</div>` : ''}`
        + `${id ? `<div class="rec-media" hidden data-title="${esc(r.title)}"></div>` : ''}</section>`;
    };

    const years = [...new Set(rec.map(r => r.y))];
    box.innerHTML = years.map(y => `<h2>${y} 年</h2>${rec.filter(r => r.y === y).map(card).join('')}`).join('');
    document.dispatchEvent(new Event('records-rendered'));
  };

  box.addEventListener('click', e => {
    const b = e.target.closest('[data-yt]');
    if (!b) return;
    const m = b.closest('.rec').querySelector('.rec-media');
    if (m.hidden) {
      m.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${b.dataset.yt}?autoplay=1" title="${m.dataset.title}" allow="autoplay; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
      m.hidden = false;
    } else {
      m.hidden = true;
      m.innerHTML = '';
    }
    b.setAttribute('aria-expanded', String(!m.hidden));
    b.textContent = m.hidden ? '▶ 觀看影片' : '收合影片';
  });

  const csvCode = (box.dataset.csv || '').trim();
  const linksReady = window.BeeLinksReady
    ? Promise.resolve(window.BeeLinksReady)
    : new Promise(resolve => document.addEventListener('DOMContentLoaded', () => resolve(window.BeeLinksReady), { once: true }));
  linksReady
    .then(links => links.getCsv(csvCode))
    .then(csvUrl => fetch(csvUrl, { cache: 'no-store' }))
    .then(res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    })
    .then(text => {
      const rows = parseCSV(text.replace(/^\uFEFF/, ''));
      if (!rows.length) throw new Error('試算表是空的');

      const head = rows[0].map(v => v.trim());
      const headText = head.join(' ');
      if (!/日期|date/i.test(headText) || !/課程|名稱|title|name/i.test(headText)) {
        throw new Error('試算表欄位標題不符合課程格式');
      }
      const find = (patterns, fallback) => {
        const i = head.findIndex(v => patterns.some(p => p.test(v)));
        return i >= 0 ? i : fallback;
      };
      const iDate = find([/日期/, /^date$/i], 0);
      const iTime = find([/時間/, /^time$/i], 1);
      const iTitle = find([/課程名稱/, /課程/, /名稱/, /^title$/i, /^name$/i], 2);
      const iTeacher = find([/老師/, /講師/, /^teacher$/i], 3);
      const iVideo = find([/影片/, /video/i], 4);
      const iDoc = find([/講義/, /doc/i], 5);
      const iSlides = find([/簡報/, /slide/i], 6);
      const dataRows = rows.slice(1);

      const data = dataRows.map(r => ({
        date: (r[iDate] || '').trim(),
        time: (r[iTime] || '').trim(),
        title: (r[iTitle] || '').trim(),
        teacher: (r[iTeacher] || '').trim(),
        video: (r[iVideo] || '').trim(),
        doc: (r[iDoc] || '').trim(),
        slides: (r[iSlides] || '').trim()
      }));
      render(data);
    })
    .catch(err => {
      console.error('Google 試算表課程資料載入失敗：', err);
      box.innerHTML = '<p class="callout">課程資料載入失敗：請確認連結設定中有此 CSV 代碼，且試算表已發布為 CSV。</p>';
    });
})();
