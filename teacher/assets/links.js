/* 連結集中管理：所有 Google 表單、試算表、文件、雲端資料夾的網址，都寫在同一份「連結設定」試算表。
 * 一般網址與網站資料 CSV 分別放在試算表的不同工作表，載入後合併供全站使用。
 * 頁面上原本寫的網址會留著當備用：讀不到設定時，連結仍然能用。
 *
 * 用法：
 *   <a data-link="義工資料表" href="原本的網址">義工資料表</a>        把這個連結的網址換成設定裡的「義工資料表」
 *   <iframe data-link="出席請假表單" src="原本的網址"></iframe>       表單嵌入也一樣（Google 表單會自動補上 ?embedded=true）
 *   <div data-link-list="義工"></div>                                  把「分類」是「義工」的連結全部列成清單
 *   <div data-link-table></div>                                        列出所有連結（連結管理頁用）
 * 程式裡要用網址時： const url = await BeeLinks.get('學生資料CSV', '備用網址');
 * 讀取網站資料 CSV 時： const url = await BeeLinks.getCsv('月會課程紀錄CSV');
 */
(() => {
  const LINKS_CSV = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vR3P6p5UnGEkOSwMfRDNtmxhiTmpQigTBUe-CEWVKWLJNXDntJLeEE2XA3xpdi-iX_tMZsrdCT0RtAM/pub?gid=0&single=true&output=csv';
  const DATA_CSV = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vR3P6p5UnGEkOSwMfRDNtmxhiTmpQigTBUe-CEWVKWLJNXDntJLeEE2XA3xpdi-iX_tMZsrdCT0RtAM/pub?gid=672365156&single=true&output=csv';
  const EDIT = 'https://docs.google.com/spreadsheets/d/1eD7yaWNksm8p9IAGDDFbngBXXmD7TNprQU_9L_AOvaA/edit?usp=sharing';
  const DATA_EDIT = 'https://docs.google.com/spreadsheets/d/1eD7yaWNksm8p9IAGDDFbngBXXmD7TNprQU_9L_AOvaA/edit?gid=672365156#gid=672365156';
  const TTL = 24 * 60 * 60 * 1000;                                                           // 快取 一天，換頁時不用重新讀取
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const safe = u => /^https?:\/\//i.test(u || '') ? u : '';                              // 只接受 http(s) 網址，擋掉 javascript: 之類

  function parse(t) {
    const rows = []; let r = [], f = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ',') { r.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; r.push(f); f = ''; rows.push(r); r = []; }
      else f += c;
    }
    if (f !== '' || r.length) { r.push(f); rows.push(r); }
    return rows;
  }
  function toList(rows) {                                                                // 依標題找欄位：代碼、名稱、網址、說明、分類
    const h = rows[0].map(x => x.trim()), c = n => h.indexOf(n);
    return rows.slice(1).map(r => ({
      code: (r[c('代碼')] || '').trim(), name: (r[c('名稱')] || '').trim(), url: safe((r[c('網址')] || '').trim()),
      note: (r[c('說明')] || '').trim(), group: (r[c('分類')] || '').trim(),
    })).filter(x => x.code && x.url);
  }

  let cache = null;
  try { const s = JSON.parse(sessionStorage.getItem('beelinks_v2') || 'null'); if (s && Date.now() - s.t < TTL) cache = s.list; } catch (e) {}
  const loadSource = (url, label) => fetch(url, { cache: 'no-store' })
    .then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
    .then(t => toList(parse(t)))
    .catch(err => {
      console.error(`${label}讀取失敗`, err);
      return [];
    });
  const ready = cache ? Promise.resolve(cache)
    : Promise.all([
        loadSource(LINKS_CSV, '一般連結設定'),
        loadSource(DATA_CSV, '資料 CSV 設定')
      ]).then(([links, data]) => {
        const merged = new Map(links.map(x => [x.code, x]));
        data.forEach(x => merged.set(x.code, x));
        const list = [...merged.values()];
        try { sessionStorage.setItem('beelinks_v2', JSON.stringify({ t: Date.now(), list })); } catch (e) {}
        return list;
      });

  window.BeeLinks = {
    ready,
    get: async (code, fallback = '') => ((await ready).find(x => x.code === code) || {}).url || fallback,
    getCsv: async code => {
      const key = String(code || '').trim();
      const entry = (await ready).find(x => x.code === key);
      if (!entry || !entry.url) throw new Error(`連結設定中找不到 CSV 代碼「${key}」`);
      return entry.url;
    }
  };

  const embed = u => /docs\.google\.com\/forms/.test(u) && !/embedded=true/.test(u) ? u.replace(/\?.*$/, '').replace(/#.*$/, '') + '?embedded=true' : u;
  const external = u => { try { return new URL(u).origin !== location.origin; } catch (e) { return false; } };

  document.querySelectorAll('[data-link-edit]').forEach(a => { a.href = EDIT; });
  document.querySelectorAll('[data-csv-edit]').forEach(a => { a.href = DATA_EDIT; });
  document.querySelectorAll('[data-link-refresh]').forEach(button => {
    button.addEventListener('click', () => {
      try { sessionStorage.removeItem('beelinks_v2'); } catch (e) {}
      button.disabled = true;
      button.textContent = '更新中…';
      location.reload();
    });
  });

  ready.then(list => {
    if (!list.length) return;
    const by = new Map(list.map(x => [x.code, x]));

    // 1. 補上一般連結 (<a data-link="...">) 與嵌入表單 (<iframe data-link="...">) 的替換邏輯
    document.querySelectorAll('[data-link]').forEach(el => {
      const code = (el.dataset.link || '').trim();
      const item = by.get(code);
      if (!item || !item.url) return;

      if (el.tagName === 'IFRAME') {
        el.src = embed(item.url);
      } else {
        el.setAttribute('href', item.url);
        if (external(item.url)) {
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener');
        }
      }
    });

    // 2. 原本的清單與表格渲染
    document.querySelectorAll('[data-link-list]').forEach(el => {
      const g = el.dataset.linkList, items = list.filter(x => !g || x.group === g);
      el.innerHTML = items.length ? `<ul class="links">${items.map(x =>
        `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name || x.code)}${x.note ? `<small>${esc(x.note)}</small>` : ''}</a></li>`).join('')}</ul>` : '';
    });
    document.querySelectorAll('[data-link-table]').forEach(el => {
      const groups = [...new Set(list.map(x => x.group || '未分類'))];
      el.innerHTML = `<div class="lk-grid">${groups.map(g => `<section class="lk-card"><h3>${esc(g)}</h3><div class="lk-wrap"><table class="lk-table"><colgroup><col class="lk-col-code"><col class="lk-col-page"></colgroup><thead><tr><th>代碼</th><th>使用頁面</th></tr></thead><tbody>${
        list.filter(x => (x.group || '未分類') === g).map(x => `<tr><td><code>${esc(x.code)}</code></td><td>${esc(x.note) || '—'}</td></tr>`).join('')
      }</tbody></table></div></section>`).join('')}</div>`;
    });
  });
})();
