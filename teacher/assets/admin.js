/* 網站管理頁：管理者在網站上直接編輯「連結」「資料來源(CSV)」「成員與帳號」。
 * 資料庫的權限規則（RLS）本來就只允許管理者修改，這支程式只是提供介面。
 * 建立帳號、重設密碼、刪除帳號需要後端函式 admin-users。
 */
(() => {
  const SB_URL = 'https://bttpfqjdeimuznphuknz.supabase.co';
  const SB_KEY = 'sb_publishable_zYV5bbM0B6uXV6g7FBhUXw_b03Y4JpP';
  const LINKS_CACHE_KEY = 'beelinks_v3';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  let sb, me;

  // ---------- 小工具 ----------
  const toast = (msg, bad) => {
    const el = $('#toast');
    el.textContent = msg;
    el.className = (bad ? 'bad ' : '') + 'show';
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.className = ''; }, bad ? 7000 : 3500);
  };

  async function callFn(name, body) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('登入已過期，請重新整理頁面後再登入');
    const res = await fetch(`${SB_URL}/functions/v1/${name}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}`, apikey: SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(text || `錯誤 ${res.status}`);
    return text;
  }

  const genPw = () => {
    const a = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return [...crypto.getRandomValues(new Uint8Array(12))].map(x => a[x % a.length]).join('');
  };

  // 資料表操作：確認真的有改到資料（權限不足時資料庫不會報錯，只是 0 筆）
  async function mutate(q) {
    const { data, error } = await q.select();
    if (error) throw new Error(error.code === '23505' ? '這個代碼已經存在' : error.message);
    if (!data || !data.length) throw new Error('沒有任何資料被修改，請確認你的管理者權限');
    return data;
  }

  // ---------- 對話框 ----------
  const dlg = $('#dlg'), form = $('#dlg-form');

  const fieldHTML = f => {
    const common = `name="${f.k}"${f.required ? ' required' : ''}`;
    const input = f.type === 'select'
      ? `<select ${common}>${f.options.map(o => `<option value="${esc(o.v)}"${o.v === f.value ? ' selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`
      : `<input ${common} type="${f.type === 'password' ? 'text' : (f.type || 'text')}" value="${esc(f.value)}"${f.readonly ? ' readonly' : ''}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''} autocomplete="off">`;
    return `<label>${esc(f.l)}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}${input}</label>`
      + (f.type === 'password' ? `<button type="button" class="btn line sm" data-gen="${f.k}">產生密碼</button>` : '');
  };

  function openForm({ title, fields, submit = '儲存', onSubmit, onDelete, deleteLabel = '刪除' }) {
    const delBtnHtml = onDelete
      ? `<button type="button" class="dlg-del" data-dlg-del>${esc(deleteLabel)}</button>`
      : '';

    form.innerHTML = `<h2>${esc(title)}</h2>${fields.map(fieldHTML).join('')}<p class="err" role="alert"></p>`
      + `<div class="row">${delBtnHtml}<button type="button" class="btn line" data-close>取消</button><button type="submit" class="btn solid">${esc(submit)}</button></div>`;

    const errEl = form.querySelector('.err');
    const submitBtn = form.querySelector('[type=submit]');
    const delBtn = form.querySelector('[data-dlg-del]');

    if (delBtn && onDelete) {
      delBtn.onclick = async () => {
        delBtn.disabled = true;
        if (submitBtn) submitBtn.disabled = true;
        errEl.textContent = '';
        try {
          await onDelete();
          dlg.close();
        } catch (ex) {
          errEl.textContent = ex.message || String(ex);
          delBtn.disabled = false;
          if (submitBtn) submitBtn.disabled = false;
        }
      };
    }

    form.onsubmit = async e => {
      e.preventDefault();
      const vals = {};
      fields.forEach(f => {
        const v = form.elements[f.k].value;
        vals[f.k] = f.type === 'password' ? v : v.trim();
      });
      if (submitBtn) submitBtn.disabled = true;
      if (delBtn) delBtn.disabled = true;
      errEl.textContent = '';
      try {
        const r = await onSubmit(vals);
        if (r && r.done) {
          form.innerHTML = r.done + '<div class="row"><button type="button" class="btn solid" data-close>完成</button></div>';
        } else dlg.close();
      } catch (ex) {
        errEl.textContent = ex.message || String(ex);
        if (submitBtn) submitBtn.disabled = false;
        if (delBtn) delBtn.disabled = false;
      }
    };
    dlg.showModal();
    const first = form.querySelector('input:not([readonly]),select');
    if (first) first.focus();
  }

  form.addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-close')) dlg.close();
    if (t.dataset.gen) form.elements[t.dataset.gen].value = genPw();
    if (t.dataset.copy) {
      navigator.clipboard.writeText(form.querySelector('pre').textContent)
        .then(() => toast('已複製'), () => toast('無法自動複製，請手動選取文字', true));
    }
  });

  // ---------- 連結、資料來源（共用的表格編輯器）----------
  function makeTable(cfg) {
    const panel = $('#p-' + cfg.id);
    panel.innerHTML = `<div class="adm-bar"><p>${cfg.intro}</p><button type="button" class="btn solid" data-add>＋ 新增</button></div>
      <div class="adm-wrap"><table class="adm-table"><thead><tr>${cfg.cols.map(c =>
        `<th class="${[c.url ? 'url' : '', c.nowrap ? 'nowrap' : ''].filter(Boolean).join(' ')}">${c.l}</th>`
      ).join('')}<th>操作</th></tr></thead><tbody></tbody></table></div>`;
    const tb = $('tbody', panel), span = cfg.cols.length + 1;
    let rows = [];

    const draw = () => {
      tb.innerHTML = rows.length ? rows.map((r, i) => `<tr>${cfg.cols.map(c => {
        const cls = [c.url ? 'url' : '', c.nowrap ? 'nowrap' : ''].filter(Boolean).join(' ');
        const titleAttr = c.url ? ` title="${esc(r[c.k])}"` : '';
        return `<td${cls ? ` class="${cls}"` : ''}${titleAttr}>${esc(r[c.k]) || '—'}</td>`;
      }).join('')}
        <td class="act"><button type="button" class="lnk" data-edit="${i}">編輯</button>${cfg.test ? `<button type="button" class="lnk" data-test="${i}">測試</button>` : ''}</td></tr>`).join('')
        : `<tr><td colspan="${span}" class="empty">還沒有資料，按右上角「新增」。</td></tr>`;
    };

    const load = async () => {
      tb.innerHTML = `<tr><td colspan="${span}" class="empty">載入中…</td></tr>`;
      let q = sb.from(cfg.table).select('*');
      cfg.order.forEach(c => { q = q.order(c); });
      const { data, error } = await q;
      if (error) { tb.innerHTML = `<tr><td colspan="${span}" class="empty">讀取失敗：${esc(error.message)}</td></tr>`; return; }
      rows = data; draw();
    };

    const afterChange = async msg => {
      if (cfg.clearCache) { try { sessionStorage.removeItem(LINKS_CACHE_KEY); } catch (e) {} }
      toast(msg); await load();
    };

    const edit = row => openForm({
      title: (row ? '編輯' : '新增') + cfg.name,
      fields: cfg.cols.map(c => ({
        k: c.k, l: c.l, type: c.url ? 'url' : 'text', value: row ? (row[c.k] || '') : '',
        readonly: !!(row && c.key), required: !!(c.key || c.req),
        hint: c.key && row ? '代碼無法修改；若要換代碼，請新增一筆再刪除舊的' : c.hint,
      })),
      onDelete: row ? async () => {
        if (!confirm(`確定要刪除「${row.code}」嗎？\n使用這個代碼的頁面會失去對應的${cfg.name}。`)) {
          throw new Error('已取消刪除');
        }
        await mutate(sb.from(cfg.table).delete().eq('code', row.code));
        await afterChange('已刪除');
      } : null,
      onSubmit: async v => {
        if (/\s/.test(v.code.replace(/ /g, ''))) throw new Error('代碼不能有換行或定位字元');
        if (!cfg.urlOk.test(v.url)) throw new Error(cfg.urlMsg);
        const payload = {};
        cfg.cols.forEach(c => { payload[c.k] = v[c.k] || null; });
        if (row) {
          delete payload.code;
          await mutate(sb.from(cfg.table).update({ ...payload, updated_at: new Date().toISOString() }).eq('code', row.code));
        } else {
          await mutate(sb.from(cfg.table).insert({ ...payload, ...(cfg.extra || {}) }));
        }
        await afterChange('已儲存');
      },
    });

    panel.addEventListener('click', async e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-add')) return edit(null);
      const row = rows[+(b.dataset.edit ?? b.dataset.test)];
      if (!row) return;
      if (b.dataset.edit !== undefined) return edit(row);
      if (b.dataset.test !== undefined) {
        b.disabled = true;
        try {
          const text = await callFn('csv', { code: row.code });
          const n = text.split(/\r?\n/).filter(x => x.trim()).length;
          toast(`「${row.code}」讀取成功，共 ${n} 列（含標題列）`);
        } catch (ex) { toast(`「${row.code}」讀取失敗：${ex.message}。請確認網址是「發布到網路」的 CSV 網址`, true); }
        b.disabled = false;
      }
    });
    return { load };
  }

  const linksPanel = makeTable({
    id: 'links', table: 'links', name: '連結', order: ['group', 'code'], clearCache: true, extra: { kind: 'link' },
    intro: '點擊「編輯」即可修改網址或刪除；改完立即生效，其他人最多一天內會看到更新。',
    cols: [
      { k: 'code', l: '代碼', key: true, nowrap: true, hint: 'html程式用來找到這個連結，例如「義工資料表」' },
      { k: 'name', l: '名稱', nowrap: true },
      { k: 'url', l: '網址', url: true, req: true },
      { k: 'note', l: '說明' },
      { k: 'group', l: '分類' },
    ],
    urlOk: /^https?:\/\/\S+$/i, urlMsg: '網址必須以 https:// 開頭，且不能有空格',
  });

  const csvPanel = makeTable({
    id: 'csv', table: 'csv_sources', name: '資料來源', order: ['code'], test: true,
    intro: '各頁面讀取的Google試算表，點擊「編輯」即可修改網址或刪除。',
    cols: [
      { k: 'code', l: '代碼', key: true, nowrap: true, hint: '例如「義工成員CSV」，需與html設定一致' },
      { k: 'url', l: 'CSV 網址', },
      { k: 'note', l: '說明' },
    ],
    urlOk: /^https:\/\/docs\.google\.com\/\S+$/i, urlMsg: '必須是 https://docs.google.com/ 開頭的網址',
  });

  // ---------- 成員與帳號 ----------
  const membersPanel = (() => {
    const panel = $('#p-members');
    panel.innerHTML = `<div class="adm-bar"><p>新增成員會同時建立登入帳號。成員離隊時按「停用」，對方下次開啟網站就會被登出；之後想恢復可再按「啟用」。系統只保存加密後的密碼，管理者也看不到；忘記密碼時請按「重設密碼」設定新的，再私下交給成員，成員登入後可自行修改。</p><button type="button" class="btn solid" data-add>＋ 新增成員</button></div>
      <div class="adm-wrap"><table class="adm-table"><thead><tr><th class="nowrap">姓名</th><th class="nowrap">帳號（Email）</th><th>角色</th><th>狀態</th><th>操作</th></tr></thead><tbody></tbody></table></div>`;
    const tb = $('tbody', panel);
    let rows = [];
    const roleOpts = [{ v: 'member', l: '成員（可讀取資料）' }, { v: 'admin', l: '管理者（可修改網站設定與成員）' }];

    const draw = () => {
      tb.innerHTML = rows.map((r, i) => {
        const self = r.email === me.email;
        const acts = self
          ? `<button type="button" class="lnk" data-edit="${i}">編輯</button><button type="button" class="lnk" data-pw="${i}">重設密碼</button>`
          : `<button type="button" class="lnk" data-edit="${i}">編輯</button><button type="button" class="lnk" data-act="${i}">${r.active ? '停用' : '啟用'}</button>`
            + `<button type="button" class="lnk" data-role="${i}">${r.role === 'admin' ? '改為成員' : '設為管理者'}</button>`
            + `<button type="button" class="lnk" data-pw="${i}">重設密碼</button>`;
        return `<tr><td class="nowrap">${esc(r.name) || '—'}${self ? '（你）' : ''}</td><td class="nowrap">${esc(r.email)}</td>
          <td><span class="badge${r.role === 'admin' ? ' admin' : ''}">${r.role === 'admin' ? '管理者' : '成員'}</span></td>
          <td><span class="badge${r.active ? '' : ' off'}">${r.active ? '服事中' : '已停用'}</span></td><td class="act">${acts}</td></tr>`;
      }).join('') || '<tr><td colspan="5" class="empty">還沒有成員。</td></tr>';
    };

    const load = async () => {
      tb.innerHTML = '<tr><td colspan="5" class="empty">載入中…</td></tr>';
      const { data, error } = await sb.from('members').select('*').order('role').order('created_at');
      if (error) { tb.innerHTML = `<tr><td colspan="5" class="empty">讀取失敗：${esc(error.message)}</td></tr>`; return; }
      rows = data; draw();
    };

    const creds = (email, pw, title) => ({
      done: `<h2>${title}</h2><p>請用私人管道把以下資料交給成員，並請他登入後保管好：</p>
        <pre>網址：${esc(new URL('login.html', location.href).href)}\n帳號：${esc(email)}\n密碼：${esc(pw)}</pre>
        <div class="row" style="margin-top:.6rem"><button type="button" class="btn line" data-copy>複製</button></div>`,
    });
    const pwField = { k: 'password', l: '密碼', type: 'password', required: true, hint: '可按下方「產生密碼」自動產生' };

    const add = () => openForm({
      title: '新增成員', submit: '建立帳號',
      fields: [
        { k: 'name', l: '姓名', required: true },
        { k: 'email', l: '帳號（Email）', type: 'email', required: true, hint: '登入用。' },
        { k: 'role', l: '角色', type: 'select', options: roleOpts, value: 'member' },
        { ...pwField, value: genPw() },
      ],
      onSubmit: async v => {
        v.email = v.email.toLowerCase();
        await callFn('admin-users', { action: 'create', ...v });
        await load();
        return creds(v.email, v.password, '帳號已建立');
      },
    });

    const resetPw = r => openForm({
      title: `重設密碼：${r.name || r.email}`, submit: '設定新密碼',
      fields: [{ ...pwField, value: genPw() }],
      onSubmit: async v => {
        await callFn('admin-users', { action: 'set_password', email: r.email, password: v.password });
        return creds(r.email, v.password, '密碼已更新');
      },
    });

    const editMember = r => {
      const self = r.email === me.email;
      openForm({
        title: `編輯成員：${r.name || r.email}`,
        fields: [
          { k: 'name', l: '姓名', value: r.name || '', required: true },
          { k: 'email', l: '帳號（Email）', type: 'email', value: r.email, required: true, readonly: self,
            hint: self ? '不能修改自己的 Email，以免被登出' : '修改後，對方要改用新的 Email 登入（密碼不變）' },
        ],
        onDelete: self ? null : async () => {
          if (!confirm(`確定要永久刪除「${r.name || r.email}」的帳號嗎？\n這無法復原；若只是暫時離隊，建議改用「停用」。`)) {
            throw new Error('已取消刪除');
          }
          await callFn('admin-users', { action: 'delete', email: r.email });
          toast('已刪除');
          await load();
        },
        deleteLabel: '刪除帳號',
        onSubmit: async v => {
          await callFn('admin-users', { action: 'update', email: r.email, new_email: v.email.toLowerCase(), name: v.name });
          toast('已更新'); await load();
        },
      });
    };

    const patch = async (r, p, msg) => {
      try { await mutate(sb.from('members').update(p).eq('email', r.email)); toast(msg); await load(); }
      catch (ex) { toast('操作失敗：' + ex.message, true); }
    };

    panel.addEventListener('click', async e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-add')) return add();
      const idx = b.dataset.act ?? b.dataset.role ?? b.dataset.pw ?? b.dataset.edit;
      const r = rows[+idx];
      if (!r) return;
      if (b.dataset.edit !== undefined) return editMember(r);
      if (b.dataset.pw !== undefined) return resetPw(r);
      if (b.dataset.act !== undefined) {
        if (r.active && !confirm(`確定停用「${r.name || r.email}」？對方下次開啟網站會被登出。`)) return;
        return patch(r, { active: !r.active }, r.active ? '已停用' : '已啟用');
      }
      if (b.dataset.role !== undefined) {
        const to = r.role === 'admin' ? 'member' : 'admin';
        if (to === 'admin' && !confirm(`確定將「${r.name || r.email}」設為管理者？他將可以修改網站設定、新增與停用成員。`)) return;
        return patch(r, { role: to }, '角色已更新');
      }
    });
    return { load };
  })();

  // ---------- 分頁 ----------
  const loaders = { links: linksPanel.load, csv: csvPanel.load, members: membersPanel.load };
  const loaded = {};
  const show = name => {
    document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    document.querySelectorAll('[role=tabpanel]').forEach(p => { p.hidden = p.id !== 'p-' + name; });
    if (!loaded[name]) { loaded[name] = true; loaders[name](); }
  };
  document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => show(b.dataset.tab)));

  window.BeeAuthReady.then(a => {
    if (!a.session || !a.member || !a.member.active || a.member.role !== 'admin') return; // site.js 會處理導向
    sb = a.sb; me = a.member;
    show('links');
  }).catch(() => {});
})();
```[cite: 3]

---

### 補充細節
* **使用者按下確認視窗「取消」時**：在 `onDelete` 中若使用者於 `confirm()` 按取消，會拋出 `'已取消刪除'` 讓對話框停留在編輯畫面、不會誤關窗；你也可以在 `errEl` 顯示提示或直接 `return false` 讓 `openForm` 判斷不關閉，視你的操作手感調整即可[cite: 3]。
* **部署位置**：請將 `ADM.html` 更新到你的管理頁面（如 `ADM.html` 或 `links.html`），並將這份 `admin.js` 存成 `assets/admin.js`[cite: 1]。
