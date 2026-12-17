/* 連結集中管理：所有 Google 表單、試算表、文件、雲端資料夾的網址，都存在 Supabase 的 links 資料表。
 * 只有登入的有效成員讀得到；管理者可以編輯。
 * 頁面上原本寫的網址會留著當備用：讀不到設定時，連結仍然能用。
 *
 * 用法：
 *   <a data-link="義工資料表" href="原本的網址">義工資料表</a>        把這個連結的網址換成設定裡的「義工資料表」
 *   <iframe data-link="出席請假表單" src="原本的網址"></iframe>       表單嵌入也一樣（Google 表單會自動補上 ?embedded=true）
 *   <div data-link-list="義工"></div>                                  把「分類」是「義工」的連結全部列成清單
 *   <div data-link-table></div>                                        列出所有連結（連結管理頁用）
 * 程式裡要用網址時： const url = await BeeLinks.get('學生資料CSV', '備用網址');
 * 讀取網站資料 CSV 時： const url = await BeeLinks.getCsv('月會課程紀錄CSV');
 *
 * 本檔由 site.js 在確認登入後才載入，並使用 site.js 建立好的 window.BeeSB。
 */
(() => {
  const SB_URL = 'https://bttpfqjdeimuznphuknz.supabase.co';
  const SB_KEY = 'sb_publishable_zYV5bbM0B6uXV6g7FBhUXw_b03Y4JpP';                   // publishable key 可公開
  const EDIT = 'https://supabase.com/dashboard/project/bttpfqjdeimuznphuknz/editor';  // 管理者在這裡編輯 links 資料表
  const CACHE_KEY = 'beelinks_v3';
  const TTL = 60 * 60 * 1000;                                                    // 快取一天，換頁時不用重新讀取
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const safe = u => /^https?:\/\//i.test(u || '') ? u : '';                           // 只接受 http(s) 網址，擋掉 javascript: 之類

  let cache = null;
  try { const s = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null'); if (s && Date.now() - s.t < TTL) cache = s.list; } catch (e) {}

  const load = () => window.BeeSB.from('links').select('*').eq('kind', 'link').order('group').order('code')
    .then(({ data, error }) => {
      if (error) throw error;
      const list = (data || []).map(r => ({
        code: (r.code || '').trim(), name: (r.name || '').trim(), url: safe((r.url || '').trim()),
        note: (r.note || '').trim(), group: (r.group || '').trim(),
      })).filter(x => x.code && x.url);
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), list })); } catch (e) {}
      return list;
    })
    .catch(err => { console.error('連結設定讀取失敗', err); return []; });

  const ready = cache ? Promise.resolve(cache) : load();

  window.BeeLinks = {
    ready,
    get: async (code, fallback = '') => ((await ready).find(x => x.code === code) || {}).url || fallback,
    // CSV 網址不在瀏覽器裡：向後端函式 csv 出示登入身分，通過檢查才由伺服器代為讀取，
    // 回傳「暫時網址」(blob:)，原本頁面 fetch(url) 的寫法完全不用改。
    getCsv: code => {
      const key = String(code || '').trim();
      if (!csvJobs.has(key)) csvJobs.set(key, fetchCsv(key).catch(err => { csvJobs.delete(key); throw err; }));
      return csvJobs.get(key);
    }
  };
  const csvJobs = new Map();
  async function fetchCsv(key) {
    if (!key) throw new Error('缺少 CSV 代碼');
    const { data: { session } } = await window.BeeSB.auth.getSession();
    if (!session) throw new Error('尚未登入');
    const res = await fetch(`${SB_URL}/functions/v1/csv`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}`, apikey: SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: key }),
    });
    if (!res.ok) throw new Error(`讀取 CSV「${key}」失敗（${res.status}）`);
    const url = URL.createObjectURL(await res.blob());
    setTimeout(() => { URL.revokeObjectURL(url); csvJobs.delete(key); }, 60 * 1000);
    return url;
  }

  const embed = u => /docs\.google\.com\/forms/.test(u) && !/embedded=true/.test(u) ? u.replace(/\?.*$/, '').replace(/#.*$/, '') + '?embedded=true' : u;
  const external = u => { try { return new URL(u).origin !== location.origin; } catch (e) { return false; } };

  document.querySelectorAll('[data-link-edit], [data-csv-edit]').forEach(a => { a.href = EDIT; });
  document.querySelectorAll('[data-link-refresh]').forEach(button => {
    button.addEventListener('click', () => {
      try { sessionStorage.removeItem(CACHE_KEY); } catch (e) {}
      button.disabled = true;
      button.textContent = '更新中…';
      location.reload();
    });
  });

  ready.then(list => {
    if (!list.length) return;
    const by = new Map(list.map(x => [x.code, x]));

    // 1. 一般連結 (<a data-link="...">) 與嵌入表單 (<iframe data-link="...">)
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

    // 2. 清單與表格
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
