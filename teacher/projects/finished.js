/* 活動紀錄：讀取相簿清單，依年份分組渲染卡片，支援 Hashtag 篩選與「封面圖編號」對應 EDM 圖片。
 * 無編號、找不到對應圖片或圖片載入失敗時，統一顯示 Bee Kids Logo。
 */
(async () => {
  const EDM_MAP_URL = 'https://script.google.com/macros/s/AKfycbzoyroo40vfAyTMhaNPPHpUT1Lq_EVXpTMv8N7crTx6IgBtc7XKgZ6dqNpSzdeDtTwM/exec';
  const CACHE_KEY = 'beekids_edm_cover_map_v1';
  const CACHE_TTL = 10 * 60 * 1000;

  const DEFAULT_COVER = new URL('../assets/img/BeeKids_白底.jpg', location.href).href;

  const box = document.querySelector('[data-albums]');
  if (!box) return;

  const WD = '日一二三四五六';
  const pad = n => String(n).padStart(2, '0');
  const key = t => String(t || '').toLowerCase();
  const esc = s => String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const isUrl = s => /^https?:\/\//i.test(s || '');
  const isImgPath = s => /^(https?:\/\/|\.{0,2}\/|[\w-])/.test(s || '') && /\.(jpe?g|png|webp|gif|avif)(\?.*)?$/i.test(s);

  function parseCsv(text) {
    const rows = [];
    let row = [], val = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i], next = text[i + 1];
      if (quoted) {
        if (c === '"' && next === '"') { val += '"'; i++; }
        else if (c === '"') quoted = false;
        else val += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(val); val = ''; }
      else if (c === '\r' && next === '\n') { row.push(val); rows.push(row); row = []; val = ''; i++; }
      else if (c === '\n' || c === '\r') { row.push(val); rows.push(row); row = []; val = ''; }
      else val += c;
    }
    if (val || row.length) { row.push(val); rows.push(row); }
    return rows.filter(r => r.some(cell => cell.trim() !== ''));
  }

  async function getCoverMap() {
    try {
      const c = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      if (c && Date.now() - c.t < CACHE_TTL && c.map) return c.map;
    } catch {}
    try {
      const res = await fetch(EDM_MAP_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      const map = await res.json() || {};
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), map })); } catch {}
      return map;
    } catch (err) {
      console.warn('EDM 對照表讀取失敗，改用預設 Logo：', err);
      return {};
    }
  }

  function resolveCover(raw, map) {
    const v = String(raw || '').trim();
    if (!v) return DEFAULT_COVER;
    if (isImgPath(v)) return v;
    const num = /^\d+$/.test(v) ? String(Number(v)) : '';
    return map?.[v] || (num && map?.[num]) || DEFAULT_COVER;
  }

  function parseDate(raw) {
    const m = String(raw || '').trim().match(/^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})(?:\s*[-–~]\s*(?:(\d{1,2})[\/.\-])?(\d{1,2}))?$/);
    if (!m) return null;
    const y = +m[1], mo = +m[2], d1 = +m[3], em = m[4] ? +m[4] : mo, d2 = m[5] ? +m[5] : d1;
    const d = new Date(y, mo - 1, d1);
    const label = `${y}/${pad(mo)}/${pad(d1)}` + ((em !== mo || d2 !== d1) ? `–${em !== mo ? pad(em) + '/' : ''}${pad(d2)}` : `（${WD[d.getDay()]}）`);
    return { d, y, label };
  }

  function extractTags(parts) {
    const seen = new Set();
    return parts.filter(x => x.startsWith('#'))
      .flatMap(x => x.split(/[\s,，、]+/))
      .map(t => t.replace(/^#+/, '').trim())
      .filter(t => t && !seen.has(key(t)) && seen.add(key(t)));
  }

  const coverMap = await getCoverMap();

  async function loadRawItems() {
    let csvUrl = '';
    try {
      const links = await window.BeeLinksReady;
      csvUrl = await links.getCsv(box.dataset.csv);
    } catch (err) {
      console.warn('CSV 連結設定讀取失敗，改用 #albums 備援：', err);
    }
    if (csvUrl) {
      try {
        const res = await fetch(csvUrl, { cache: 'no-store' });
        if (!res.ok) throw new Error(res.status);
        const rows = parseCsv(await res.text());
        if (rows.length) {
          const h = rows[0].map(x => x.trim());
          const hasHead = h.some(x => /日期|活動|名稱|相簿|網址|封面|簡介|標籤|date|title|url|link|tag/i.test(x));
          const col = (pats, fb) => {
            if (!hasHead) return fb;
            const idx = h.findIndex(x => pats.some(p => p.test(x)));
            return idx >= 0 ? idx : fb;
          };
          const iDate = col([/日期/, /^date$/i], 0);
          const iTitle = col([/活動/, /名稱/, /標題/, /title/i, /name/i], 1);
          const iLink = col([/相簿/, /網址/, /連結/, /url/i, /link/i], 2);
          const iCover = col([/封面/, /圖片/, /cover/i, /image/i], 3);
          const iNote = col([/簡介/, /說明/, /備註/, /note/i, /desc/i], 4);
          const iTags = col([/標籤/, /分類/, /tag/i], 5);

          return (hasHead ? rows.slice(1) : rows).map(r => ({
            date: r[iDate], title: r[iTitle], link: r[iLink],
            cover: r[iCover], note: r[iNote], extraTags: [r[iTags]]
          }));
        }
      } catch (err) {
        console.warn('CSV 讀取失敗，改用 #albums 備援：', err);
      }
    }

    const fallbackEl = document.getElementById('albums');
    if (!fallbackEl) return [];
    return fallbackEl.textContent.split('\n')
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('#'))
      .map(l => {
        const f = l.split('|').map(x => x.trim());
        const plain = f.slice(3).filter(x => !x.startsWith('#'));
        return {
          date: f[0], title: f[1], link: f[2],
          cover: plain[0], note: plain[1], extraTags: f.slice(3)
        };
      });
  }

  const rawItems = await loadRawItems();
  const al = rawItems.map(item => {
    const dt = parseDate(item.date);
    const title = String(item.title || '').trim();
    if (!dt || !title) return null;
    const rawTags = [...(item.extraTags || []), item.note].filter(Boolean);
    const note = String(item.note || '').trim().startsWith('#') ? '' : String(item.note || '').trim();
    return {
      ...dt,
      date: dt.label,
      title,
      link: isUrl(item.link) ? item.link.trim() : '',
      cover: resolveCover(item.cover, coverMap),
      note,
      tags: extractTags(rawTags)
    };
  }).filter(Boolean).sort((a, b) => b.d - a.d);

  const stat = new Map();
  al.forEach(a => a.tags.forEach(t => {
    const s = stat.get(key(t)) || { label: t, n: 0 };
    s.n++;
    stat.set(key(t), s);
  }));
  const tagList = [...stat.entries()].sort((a, b) => b[1].n - a[1].n);

  const card = a => `<article class="al-card" data-tags="${esc(a.tags.map(key).join('|'))}">
    ${a.link ? `<a class="al-cover" href="${esc(a.link)}" target="_blank" rel="noopener" aria-label="開啟「${esc(a.title)}」相簿">` : '<div class="al-cover">'}
      <img src="${esc(a.cover)}" alt="${esc(a.title)}" loading="lazy" onerror="this.onerror=null;this.src='${esc(DEFAULT_COVER)}';">
    ${a.link ? '</a>' : '</div>'}
    <div class="al-body">
      <p class="al-date">${esc(a.date)}</p>
      <h3>${esc(a.title)}</h3>
      ${a.note ? `<p class="al-note">${esc(a.note)}</p>` : ''}
      ${a.tags.length ? `<ul class="al-tags">${a.tags.map(t => `<li><button type="button" class="al-tag" data-tag="${esc(key(t))}">#${esc(t)}</button></li>`).join('')}</ul>` : ''}
      ${a.link ? `<a class="btn solid" href="${esc(a.link)}" target="_blank" rel="noopener">活動相簿</a>` : '<span class="al-soon"></span>'}
    </div>
  </article>`;

  const years = [...new Set(al.map(a => a.y))];
  const bar = tagList.length ? `<div class="al-filter" role="group" aria-label="依分類篩選">
    <button type="button" data-tag="" aria-pressed="true">全部<small>${al.length}</small></button>
    ${tagList.map(([k, s]) => `<button type="button" data-tag="${esc(k)}" aria-pressed="false">#${esc(s.label)}<small>${s.n}</small></button>`).join('')}
  </div>` : '';

  box.innerHTML = years.length
    ? bar + years.map(y => `<section class="al-year"><h2>${y} 年</h2><div class="al-grid">${al.filter(a => a.y === y).map(card).join('')}</div></section>`).join('')
    : '<p class="callout">目前還沒有活動紀錄。</p>';

  let cur = '';
  const apply = k => {
    cur = k;
    box.querySelectorAll('.al-filter button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tag === k)));
    box.querySelectorAll('.al-card').forEach(c => { c.hidden = !!k && !c.dataset.tags.split('|').includes(k); });
    box.querySelectorAll('.al-year').forEach(s => { s.hidden = ![...s.querySelectorAll('.al-card')].some(c => !c.hidden); });
    const label = k && stat.get(k) ? stat.get(k).label : '';
    history.replaceState(null, '', label ? '#' + encodeURIComponent(label) : location.pathname + location.search);
  };

  box.addEventListener('click', e => {
    const b = e.target.closest('[data-tag]');
    if (!b) return;
    const k = b.dataset.tag;
    apply(k === cur ? '' : k);
    if (b.classList.contains('al-tag')) box.querySelector('.al-filter')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  const h = decodeURIComponent(location.hash.slice(1)).toLowerCase();
  if (h && stat.has(h)) apply(h);
})();
