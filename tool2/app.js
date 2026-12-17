    (() => {
      'use strict';

      const SUPABASE_URL = 'https://xufitptbzaurbuiychrk.supabase.co';
      const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_S8ojWWt2SnF0G51d8tgDIQ_B2urp_nf';
      const SUPABASE_STATE_TABLE = 'app_state';
      const SUPABASE_STATE_ID = 'beekids-main';
      const CACHE_KEY = 'beekids-team-review-cloud-cache-v2';
      const MODE_KEY = 'beekids-active-mode';
      const CHANNEL_NAME = 'beekids-reflection-sync-v2';
      const ROSTER_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1WvCLjVa3CiS7BvIvRuQgxz-j9K5YnzwU0_mOMvon4hM/gviz/tq?tqx=out:csv&gid=1051434966';

      // 廣播頻道與自訂事件，確保同一分頁或跨分頁狀態即時雙向同步
      const channel = ('BroadcastChannel' in window) ? new BroadcastChannel(CHANNEL_NAME) : null;
      const emitter = new EventTarget();

      const $ = (id) => document.getElementById(id);

      let activeMode = sessionStorage.getItem(MODE_KEY) || 'member';
      let memberFilter = 'all';
      let reportFilter = 'all';
      let hostFilter = 'all';
      let memberQuery = '';
      let hostQuery = '';
      let pendingConfirmAction = null;

      function uid() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
          return window.crypto.randomUUID();
        }
        return `id-${Date.now()}-${Math.random().toString(16).slice(2, 9)}`;
      }

      function dateISO(d = new Date()) {
        const dt = new Date(d);
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, '0');
        const day = String(dt.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      }

      function nextSundayISO() {
        const now = new Date();
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const diff = (7 - d.getDay()) % 7;
        d.setDate(d.getDate() + diff);
        return dateISO(d);
      }

      function formatPrettyDate(iso) {
        if (!iso) return '未設定日期';
        const parts = String(iso).split('-');
        if (parts.length !== 3) return iso;
        const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        if (Number.isNaN(dt.getTime())) return iso;
        return new Intl.DateTimeFormat('zh-TW', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          weekday: 'short'
        }).format(dt);
      }

      function formatTimeShort(isoStr) {
        const dt = new Date(isoStr);
        if (Number.isNaN(dt.getTime())) return '';
        return new Intl.DateTimeFormat('zh-TW', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }).format(dt);
      }

      function sundayTitle(iso) {
        const [y, m, d] = String(iso).split('-').map(Number);
        return `${y} 年 ${m} 月 ${d} 日｜本週檢討`;
      }

      function normalizeDB(raw) {
        const fallback = { members: [], weeks: [], currentWeekId: null };
        if (!raw || typeof raw !== 'object') return fallback;

        const members = Array.isArray(raw.members)
          ? raw.members
              .filter((m) => m && typeof m.name === 'string' && m.name.trim())
              .map((m) => ({
                id: m.id || uid(),
                name: m.name.trim(),
                category: String(m.category || '未分類').trim() || '未分類',
                active: m.active !== false,
                manual: m.manual === true || (m.manual !== false && m.category === '未分類')
              }))
          : [];

        const weeks = Array.isArray(raw.weeks)
          ? raw.weeks
              .filter((w) => w && typeof w === 'object')
              .map((w) => {
                const isPub = w.visibility === 'visible' || w.phase === 'discussion' || w.phase === 'published';
                const pIds = Array.isArray(w.participantIds)
                  ? w.participantIds
                      .map((pid) => members.find((m) => m.id === pid || m.name === pid)?.id || pid)
                      .filter(Boolean)
                  : members.filter((m) => m.active).map((m) => m.id);

                const feedbacks = Array.isArray(w.feedbacks)
                  ? w.feedbacks.map((f) => {
                      const matchedMember = members.find((m) => m.id === f.authorId || m.name === f.author);
                      return {
                        id: f.id || uid(),
                        authorId: f.authorId || matchedMember?.id || '',
                        author: f.author || matchedMember?.name || '未具名同工',
                        category: f.category || matchedMember?.category || '',
                        kind: f.kind === '檢討' ? '檢討' : '讚美',
                        content: String(f.content || '').trim(),
                        createdAt: f.createdAt || new Date().toISOString()
                      };
                    })
                  : [];

                return {
                  id: w.id || uid(),
                  name: String(w.name || '未命名檢討').trim(),
                  date: w.date || dateISO(),
                  type: w.type === 'weekly' ? 'weekly' : 'extra',
                  visibility: isPub ? 'visible' : 'hidden',
                  participantIds: [...new Set(pIds)],
                  createdAt: w.createdAt || new Date().toISOString(),
                  feedbacks
                };
              })
          : [];

        let currentWeekId = raw.currentWeekId || null;
        if (!weeks.some((w) => w.id === currentWeekId)) {
          currentWeekId = weeks[0]?.id || null;
        }

        return { members, weeks, currentWeekId };
      }

      function saveLocalCache() {
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(db));
        } catch (err) {
          console.error('寫入本機快取失敗：', err);
          showToast('儲存空間受限，請留意匯出 JSON 備份');
        }
      }

      function loadLocalCache() {
        try {
          const rawStr = localStorage.getItem(CACHE_KEY);
          if (!rawStr) return { members: [], weeks: [], currentWeekId: null };
          return normalizeDB(JSON.parse(rawStr));
        } catch (err) {
          console.error('讀取本機快取失敗：', err);
          return { members: [], weeks: [], currentWeekId: null };
        }
      }

      let db = loadLocalCache();

      function updateSyncBadge(text) {
        const el = $('syncStatusText');
        if (el) el.textContent = text;
      }

      function notifyLocalTabs(reason = 'update') {
        saveLocalCache();
        const payload = { reason, updatedAt: Date.now(), source: uid() };
        if (channel) {
          try {
            channel.postMessage(payload);
          } catch (e) {
            // 忽略不支援的廣播例外
          }
        }
        emitter.dispatchEvent(new CustomEvent('db:sync', { detail: payload }));
      }

      async function postCloudAction(payload) {
        saveLocalCache();
        try {
          const res = await fetch(`${SUPABASE_URL}/rest/v1/${SUPABASE_STATE_TABLE}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
              'apikey': SUPABASE_PUBLISHABLE_KEY,
              'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
              'Prefer': 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify({
              id: SUPABASE_STATE_ID,
              data: db,
              updated_at: new Date().toISOString()
            })
          });
          if (!res.ok) {
            const errorText = await res.text();
            throw new Error(errorText || `Supabase 寫入失敗（HTTP ${res.status}）`);
          }
          notifyLocalTabs(payload.action || 'cloudSync');
          updateSyncBadge('已同步至 Supabase');
          return { ok: true };
        } catch (err) {
          console.error('雲端寫入失敗：', err);
          notifyLocalTabs('localFallback');
          updateSyncBadge('雲端連線失敗，已暫存本機');
          showToast(`雲端儲存失敗：${err.message}`);
          return { ok: false, error: err.message };
        }
      }

      async function reloadFromCloud(showNotice = false) {
        if (showNotice) showToast('正在從雲端重新載入資料…');
        updateSyncBadge('正在載入雲端歷史資料…');
        try {
          const url = new URL(`${SUPABASE_URL}/rest/v1/${SUPABASE_STATE_TABLE}`);
          url.searchParams.set('select', 'data');
          url.searchParams.set('id', `eq.${SUPABASE_STATE_ID}`);
          url.searchParams.set('limit', '1');
          const res = await fetch(url.toString(), {
            cache: 'no-store',
            headers: {
              'Accept': 'application/json',
              'apikey': SUPABASE_PUBLISHABLE_KEY,
              'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`
            }
          });
          if (!res.ok) {
            const errorText = await res.text();
            throw new Error(errorText || `Supabase 讀取失敗（HTTP ${res.status}）`);
          }
          const rows = await res.json();
          if (!Array.isArray(rows)) {
            throw new Error('Supabase 回傳資料格式錯誤');
          }
          if (rows.length === 0) {
            saveLocalCache();
            const initialized = await postCloudAction({ action: 'initialize' });
            if (initialized.ok) {
              updateSyncBadge('已建立 Supabase 初始資料');
            }
            return;
          }
          if (!rows[0].data) {
            throw new Error('Supabase 初始資料格式錯誤');
          }
          const prevWeekId = db.currentWeekId;
          db = normalizeDB(rows[0].data);
          if (prevWeekId && db.weeks.some((w) => w.id === prevWeekId)) {
            db.currentWeekId = prevWeekId;
          }
          saveLocalCache();
          renderAll();
          updateSyncBadge('已載入 Supabase 最新資料');
        } catch (err) {
          console.error('從雲端載入失敗：', err);
          renderAll();
          updateSyncBadge('雲端載入失敗，顯示本機快取');
          showToast('無法連線雲端資料庫，先顯示本機快取');
        }
      }

      function getCurrentWeek() {
        if (!db.weeks.length) return null;
        return db.weeks.find((w) => w.id === db.currentWeekId) || db.weeks[0];
      }

      function getParticipants(week) {
        if (!week) return [];
        const idSet = new Set(Array.isArray(week.participantIds) ? week.participantIds : []);
        return db.members.filter((m) => m.active && idSet.has(m.id));
      }

      function isWeekVisible(week) {
        return Boolean(week && week.visibility === 'visible');
      }

      function canFillFeedback(week, participants, category, authorId) {
        return Boolean(week && participants.length && category && authorId);
      }

      function getFeedbackRequirementMessage(week, participants, category, authorId) {
        if (!week) return '目前不能送出：尚未建立週次。';
        if (!participants.length) return '目前不能送出：本週尚未勾選參與人員。';
        if (!category && !authorId) return '目前不能送出：請先選擇部門與姓名。';
        if (!category) return '目前不能送出：請先選擇部門。';
        if (!authorId) return '目前不能送出：請先選擇姓名。';
        return '已完成必要資料，可以送出回饋。';
      }

      function showToast(msg) {
        const toast = $('toast');
        if (!toast) return;
        toast.textContent = msg;
        toast.classList.add('show');
        clearTimeout(showToast._timer);
        showToast._timer = setTimeout(() => {
          toast.classList.remove('show');
        }, 2500);
      }

      function openConfirm(title, message, onAccept) {
        $('confirmTitle').textContent = title;
        $('confirmMessage').textContent = message;
        pendingConfirmAction = onAccept;
        const dlg = $('confirmDialog');
        if (typeof dlg.showModal === 'function') {
          dlg.showModal();
        }
      }

      // 週次管理
      async function addWeek(name, dateStr, type = 'extra') {
        const activeIds = db.members.filter((m) => m.active).map((m) => m.id);
        const nowIso = new Date().toISOString();
        const newWeek = {
          id: uid(),
          name: name.trim(),
          date: dateStr || dateISO(),
          type,
          visibility: 'hidden',
          participantIds: activeIds,
          createdAt: nowIso,
          feedbacks: []
        };
        db.weeks.unshift(newWeek);
        db.currentWeekId = newWeek.id;
        renderAll();
        await postCloudAction({ action: 'upsertWeek', week: newWeek });
      }

      function setCurrentWeek(weekId) {
        if (!db.weeks.some((w) => w.id === weekId)) return;
        db.currentWeekId = weekId;
        notifyLocalTabs('selectWeek');
        renderAll();
      }

      async function setWeekVisibility(visibility) {
        const week = getCurrentWeek();
        if (!week) return;
        week.visibility = visibility === 'visible' ? 'visible' : 'hidden';
        renderAll();
        await postCloudAction({ action: 'upsertWeek', week });
        showToast(week.visibility === 'visible' ? '已公開本週回饋（團員頁即時顯示）' : '已隱藏本週回饋（團員頁即時隱藏）');
      }

      // 成員名單同步與管理
      function parseCSV(text) {
        const rows = [];
        let row = [];
        let cell = '';
        let quoted = false;
        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          if (quoted) {
            if (ch === '"' && text[i + 1] === '"') {
              cell += '"';
              i++;
            } else if (ch === '"') {
              quoted = false;
            } else {
              cell += ch;
            }
          } else if (ch === '"') {
            quoted = true;
          } else if (ch === ',') {
            row.push(cell);
            cell = '';
          } else if (ch === '\r' || ch === '\n') {
            row.push(cell);
            if (row.some((value) => String(value).trim() !== '')) rows.push(row);
            row = [];
            cell = '';
            if (ch === '\r' && text[i + 1] === '\n') i++;
          } else {
            cell += ch;
          }
        }
        if (cell.length || row.length) {
          row.push(cell.replace(/$/, ''));
          rows.push(row);
        }
        return rows.filter((r) => r.some((v) => String(v).trim() !== ''));
      }

      function normName(name) {
        return String(name || '').replace(/[\s　]+/g, '').toLowerCase();
      }

      async function applyRosterNames(entries, sourceLabel) {
        const seen = new Set();
        const cleaned = entries
          .map((entry) => ({
            name: String(entry?.name || '').trim(),
            category: String(entry?.category || '').trim() || '未分類'
          }))
          .filter((entry) => {
            const key = normName(entry.name);
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        if (!cleaned.length) {
          throw new Error('沒有可用的成員姓名。');
        }

        const existingMap = new Map(db.members.map((m) => [normName(m.name), m]));
        const syncedActive = cleaned.map(({ name, category }) => {
          const found = existingMap.get(normName(name));
          return found
            ? { ...found, name, category, active: true, manual: false }
            : { id: uid(), name, category, active: true, manual: false };
        });

        const activeIds = new Set(syncedActive.map((m) => m.id));
        const inactiveOnes = db.members
          .filter((m) => !activeIds.has(m.id))
          .map((m) => ({ ...m, active: false }));

        db.members = [...syncedActive, ...inactiveOnes];

        const curWeek = getCurrentWeek();
        if (curWeek) {
          const set = new Set(curWeek.participantIds || []);
          syncedActive.forEach((m) => set.add(m.id));
          curWeek.participantIds = [...set];
        }

        renderAll();
        await postCloudAction({ action: 'saveMembers', members: db.members });
        if (curWeek) {
          await postCloudAction({ action: 'upsertWeek', week: curWeek });
        }
        showToast(`${sourceLabel}：已更新 ${syncedActive.length} 位服事人員`);
        return syncedActive.length;
      }

      async function importRosterFromCSV(csvText) {
        const rows = parseCSV(csvText);
        if (rows.length < 2) {
          throw new Error('CSV 內容不足，找不到資料列。');
        }
        const headers = rows[0].map((h) => String(h).replace(/^\uFEFF/, '').trim());
        const nameIdx = headers.findIndex((h) => /(姓名|名字|人員|成員|同工|服事者)/.test(h));
        const categoryIdx = headers.findIndex((h) => /(部門|分類|組別)/.test(h));
        const statusIdx = headers.findIndex((h) => /(參與與否|服事狀態|服事情況|狀態|服事情形)/.test(h));

        if (nameIdx < 0 || categoryIdx < 0 || statusIdx < 0) {
          throw new Error(`找不到姓名、部門或狀態欄位（目前欄位：${headers.join('、')}）`);
        }

        const isParticipationColumn = /參與與否/.test(headers[statusIdx]);
        const entries = [];
        rows.slice(1).forEach((r) => {
          const name = String(r[nameIdx] || '').trim();
          const category = String(r[categoryIdx] || '').trim() || '未分類';
          const status = String(r[statusIdx] || '').trim().toLowerCase();
          const isActive = isParticipationColumn
            ? /^(true|1|是|有|參與|yes|y)$/.test(status)
            : status === '';
          if (name && category !== '信息' && isActive) {
            entries.push({ name, category });
          }
        });

        if (!entries.length) {
          throw new Error('目前沒有符合「狀態為空白」且非信息部門的成員。');
        }

        const syncedCount = await applyRosterNames(entries, 'Google 試算表同步完成');
        $('rosterSyncStatus').textContent = `已同步 ${syncedCount} 位服事人員（依部門分類）`;
      }

      async function syncGoogleRoster() {
        const statusEl = $('rosterSyncStatus');
        const button = $('syncRosterBtn');
        button.disabled = true;
        statusEl.textContent = '正在同步 Google 試算表服事名單…';
        try {
          const res = await fetch(ROSTER_SHEET_URL, { cache: 'no-store' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const csvText = await res.text();
          await importRosterFromCSV(csvText);
        } catch (err) {
          console.warn('Google CSV 同步失敗：', err);
          statusEl.textContent = '無法連線 Google 試算表，可手動新增成員。';
          showToast('試算表連線失敗，已保留目前名單並提供手動備援');
        } finally {
          button.disabled = false;
        }
      }

      async function addManualMember(name) {
        const trimmed = String(name || '').trim();
        if (!trimmed) return;
        const existing = db.members.find((m) => normName(m.name) === normName(trimmed));
        let targetMember;
        if (existing) {
          existing.active = true;
          existing.name = trimmed;
          targetMember = existing;
        } else {
          targetMember = { id: uid(), name: trimmed, category: '未分類', active: true, manual: true };
          db.members.push(targetMember);
        }

        const week = getCurrentWeek();
        if (week) {
          const ids = new Set(week.participantIds || []);
          ids.add(targetMember.id);
          week.participantIds = [...ids];
        }

        renderAll();
        await postCloudAction({ action: 'saveMembers', members: db.members });
        if (week) {
          await postCloudAction({ action: 'upsertWeek', week });
        }
        showToast(`已加入成員「${trimmed}」並勾選本週參與`);
      }

      function getManualMembers() {
        return db.members.filter((m) => m.manual === true);
      }

      function openManualMemberDeleteDialog() {
        const manualMembers = getManualMembers();
        const list = $('manualMemberDeleteList');
        list.innerHTML = manualMembers.length
          ? manualMembers.map((m) => `
              <label class="manual-delete-check">
                <input type="checkbox" value="${escapeHTML(m.id)}">
                <span>${escapeHTML(m.name)}</span>
              </label>
            `).join('')
          : '<div class="text-xs text-[#7B8B82]">目前沒有手動加入的成員。</div>';
        $('confirmDeleteManualBtn').disabled = !manualMembers.length;
        $('deleteManualMembersDialog').showModal();
      }

      async function deleteManualMembers(selectedIds) {
        const selected = new Set(selectedIds);
        if (!selected.size) return;
        db.members = db.members.filter((m) => !selected.has(m.id));
        db.weeks.forEach((week) => {
          week.participantIds = (week.participantIds || []).filter((id) => !selected.has(id));
        });
        renderAll();
        await postCloudAction({ action: 'deleteManualMembers', memberIds: [...selected] });
        showToast(`已刪除 ${selected.size} 位手動加入成員`);
      }

      // 匯出 XLSX 與 JSON 備份/還原
      function exportWeekXLSX(week) {
        if (!week) {
          showToast('目前沒有可匯出的週次');
          return;
        }
        if (typeof window.XLSX === 'undefined') {
          showToast('XLSX 匯出工具載入失敗，請重新整理頁面');
          return;
        }

        const headers = ['部門', '姓名', '檢討類型', '內容'];
        const sorted = (week.feedbacks || [])
          .slice()
          .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        const rows = [
          headers,
          ...sorted.map((f) => {
            const member = db.members.find((m) => m.id === f.authorId || m.name === f.author);
            return [
              f.category || member?.category || '',
              f.author || member?.name || '',
              f.kind || '',
              f.content || ''
            ];
          })
        ];

        const worksheet = window.XLSX.utils.aoa_to_sheet(rows);
        worksheet['!cols'] = [
          { wch: 16 },
          { wch: 16 },
          { wch: 14 },
          { wch: 60 }
        ];
        const workbook = window.XLSX.utils.book_new();
        window.XLSX.utils.book_append_sheet(workbook, worksheet, '檢討內容');
        const filename = `BeeKids_檢討_${week.date}_${week.name.replace(/[\/:*?"<>|]/g, '_')}.xlsx`;
        window.XLSX.writeFile(workbook, filename);
        showToast(`已下載「${week.name}」XLSX`);
      }

      function exportAllXLSX() {
        if (typeof window.XLSX === 'undefined') {
          showToast('XLSX 匯出工具載入失敗，請重新整理頁面');
          return;
        }

        const headers = ['檢討活動', '部門', '姓名', '檢討類型', '內容'];
        const rows = [headers];

        db.weeks
          .slice()
          .sort((a, b) => new Date(a.date) - new Date(b.date))
          .forEach((week) => {
            (week.feedbacks || [])
              .slice()
              .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
              .forEach((feedback) => {
                const member = db.members.find((m) =>
                  m.id === feedback.authorId || m.name === feedback.author
                );
                rows.push([
                  week.name,
                  feedback.category || member?.category || '',
                  feedback.author || member?.name || '',
                  feedback.kind || '',
                  feedback.content || ''
                ]);
              });
          });

        const worksheet = window.XLSX.utils.aoa_to_sheet(rows);
        worksheet['!cols'] = [
          { wch: 24 },
          { wch: 16 },
          { wch: 16 },
          { wch: 14 },
          { wch: 60 }
        ];
        const workbook = window.XLSX.utils.book_new();
        window.XLSX.utils.book_append_sheet(workbook, worksheet, '檢討內容');
        window.XLSX.writeFile(workbook, `BeeKids_完整檢討_${dateISO()}.xlsx`);
        showToast('已匯出完整檢討試算表');
      }

      function importFullJSON(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const parsed = JSON.parse(String(reader.result || '{}'));
            const candidate = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
            const normalized = normalizeDB(candidate);
            if (!normalized.weeks.length && !normalized.members.length) {
              throw new Error('備份檔內沒有有效的週次或成員資料');
            }
            db = normalized;
            renderAll();
            await postCloudAction({ action: 'importFull', data: db });
            showToast('已成功還原 JSON 備份並同步至雲端');
          } catch (err) {
            console.error('匯入 JSON 失敗：', err);
            showToast(`匯入失敗：${err.message}`);
          }
        };
        reader.readAsText(file, 'utf-8');
      }

      // 渲染畫面
      function renderMode() {
        const isHost = activeMode === 'host';
        const isHistory = activeMode === 'history';
        const isReport = activeMode === 'report';
        sessionStorage.setItem(MODE_KEY, activeMode);

        $('tabMember').classList.toggle('active', activeMode === 'member');
        $('tabHost').classList.toggle('active', isHost);
        $('tabHistory').classList.toggle('active', isHistory);
        $('tabReport')?.classList.toggle('active', isReport);

        $('memberView').style.display = activeMode === 'member' ? 'block' : 'none';
        $('hostView').style.display = isHost ? 'block' : 'none';
        $('historyView').style.display = isHistory ? 'block' : 'none';
        $('reportView').style.display = isReport ? 'block' : 'none';
        $('currentWeekBadge').style.display = activeMode === 'member' ? 'flex' : 'none';
        $('welcomeSection').style.display = isReport ? 'none' : 'flex';

        $('roleKicker').textContent = isHost
          ? 'HOST MANAGEMENT'
          : isHistory ? 'HISTORY & BACKUP' : isReport ? 'REPORT MODE' : 'MEMBER SPACE';
        $('pageHeading').textContent = isHost
          ? '設定'
          : isHistory ? '歷史週次' : isReport ? '報告模式' : '回饋與檢討';
        $('pageSubtitle').textContent = isHost
          ? '管理目前週次、公開狀態、參與人員與回饋。'
          : isHistory
            ? '切換歷史週次，或匯出、匯入完整備份資料。'
            : isReport
              ? '一起閱讀本週回饋，整理成長與肯定。'
              : '看見彼此的付出，也一起整理可以成長的地方。';
      }

      function renderWeekHeader() {
        const week = getCurrentWeek();

        $('headerWeekLabel').textContent = week ? week.name : '尚未建立週次';

        const optionsHtml = db.weeks.length
          ? db.weeks.map((w) => `<option value="${w.id}" ${w.id === week?.id ? 'selected' : ''}>${w.name}</option>`).join('')
          : '<option value="">尚未建立週次</option>';

        $('weekSelect').innerHTML = optionsHtml;
        $('weekSelect').disabled = !db.weeks.length;
      }

      function filterFeedbacks(list, kindFilter, query) {
        const q = String(query || '').trim().toLowerCase();
        return (list || [])
          .slice()
          .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
          .filter((item) => {
            if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
            if (!q) return true;
            const hay = `${item.author || ''} ${item.kind || ''} ${item.content || ''}`.toLowerCase();
            return hay.includes(q);
          });
      }

      function buildResponseCardsHTML(items) {
        return items
          .map((f) => {
            const isReview = f.kind === '檢討';
            const tagClass = isReview ? 'tag-review' : 'tag-praise';
            const symbol = isReview ? '↗' : '✿';
            return `
              <article class="response-card ${isReview ? 'review' : ''}">
                <div class="response-top">
                  <span class="response-author">${escapeHTML(f.author)}</span>
                  <span class="${tagClass}">${symbol} ${escapeHTML(f.kind)}</span>
                  <time class="response-time" datetime="${escapeHTML(f.createdAt)}">${escapeHTML(formatTimeShort(f.createdAt))}</time>
                </div>
                <p class="response-body">${escapeHTML(f.content)}</p>
              </article>
            `;
          })
          .join('');
      }

      async function deleteWeekById(targetId) {
        db.weeks = db.weeks.filter((w) => w.id !== targetId);
        db.currentWeekId = db.weeks[0]?.id || null;
        renderAll();
        const result = await postCloudAction({ action: 'deleteWeek', weekId: targetId });
        if (result.ok) {
          showToast('已刪除該週次與雲端紀錄');
        }
      }

      function escapeHTML(str) {
        return String(str ?? '').replace(/[&<>"']/g, (ch) => ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;'
        }[ch]));
      }

      function renderMemberSection() {
        const week = getCurrentWeek();
        const ps = getParticipants(week);
        const categorySelect = $('categorySelect');
        const authorSelect = $('authorSelect');
        const prevCategory = categorySelect.value;
        const prevAuthor = authorSelect.value;
        const categories = [...new Set(ps.map((m) => m.category))];

        categorySelect.innerHTML = '<option value="">請選擇分類</option>' +
          categories.map((category) => `<option value="${escapeHTML(category)}">${escapeHTML(category)}</option>`).join('');
        categorySelect.value = categories.includes(prevCategory) ? prevCategory : (categories[0] || '');

        const categoryMembers = ps.filter((m) => m.category === categorySelect.value);
        authorSelect.innerHTML = '<option value="">請選擇姓名</option>' +
          categoryMembers.map((m) => `<option value="${escapeHTML(m.id)}">${escapeHTML(m.name)}</option>`).join('');
        authorSelect.value = categoryMembers.some((m) => m.id === prevAuthor) ? prevAuthor : '';

        const hasParticipants = Boolean(week && ps.length);
        const canSubmit = canFillFeedback(
          week,
          ps,
          categorySelect.value,
          authorSelect.value
        );
        categorySelect.disabled = !hasParticipants;
        authorSelect.disabled = !hasParticipants || !categorySelect.value;
        $('feedbackText').disabled = false;
        $('feedbackRequirementNotice').textContent = getFeedbackRequirementMessage(
          week,
          ps,
          categorySelect.value,
          authorSelect.value
        );
        $('feedbackForm').querySelectorAll('input[type="radio"], button[type="submit"]').forEach((el) => {
          el.disabled = !canSubmit;
        });

        if (!week) {
          $('submitFeedbackBtn').textContent = '目前沒有可填寫的週次';
        } else if (!ps.length) {
          $('submitFeedbackBtn').textContent = '本週尚未勾選參與人員';
        } else {
          $('submitFeedbackBtn').textContent = '送出回饋';
        }

        const visible = isWeekVisible(week);
        const allItems = week?.feedbacks || [];

        if (!visible) {
          $('memberCountBadge').textContent = '隱藏中';
          $('memberCountBadge').className = 'badge badge-hidden';
          $('memberFilterBar').style.display = 'none';
          $('memberEmptyState').style.display = 'block';
          $('memberEmptyState').innerHTML = `
            <span class="empty-icon">☘</span>
            <b>回饋內容目前隱藏</b>
            <p>主持人公開後，所有團員即可在這裡查看與篩選本週回饋。</p>
          `;
          $('memberResponseList').innerHTML = '';
          return;
        }

        const filtered = filterFeedbacks(allItems, memberFilter, memberQuery);
        $('memberCountBadge').textContent = `${filtered.length} / ${allItems.length} 則`;
        $('memberCountBadge').className = 'badge badge-visible';
        $('memberFilterBar').style.display = 'flex';

        if (!filtered.length) {
          $('memberEmptyState').style.display = 'block';
          $('memberEmptyState').innerHTML = allItems.length
            ? `<span class="empty-icon">🔍</span><b>找不到符合條件的回饋</b><p>請調整篩選類型或搜尋關鍵字。</p>`
            : `<span class="empty-icon">✿</span><b>目前還沒有回饋</b><p>送出第一則讚美或檢討，一起開始這週的整理吧！</p>`;
          $('memberResponseList').innerHTML = '';
        } else {
          $('memberEmptyState').style.display = 'none';
          $('memberResponseList').innerHTML = buildResponseCardsHTML(filtered);
        }
      }

      function renderHostSection() {
        if (activeMode !== 'host') return;
        const week = getCurrentWeek();
        const ps = getParticipants(week);
        const feedbacks = week?.feedbacks || [];
        const visible = isWeekVisible(week);

        $('visibilitySelect').disabled = !week;
        $('visibilitySelect').value = visible ? 'visible' : 'hidden';
        $('exportXlsxBtn').disabled = !week;
        $('renameWeekBtn').disabled = !week;
        $('deleteWeekBtn').disabled = !week;

        const submittedIds = new Set(feedbacks.map((f) => f.authorId).filter(Boolean));
        const submittedNames = new Set(feedbacks.map((f) => f.author).filter(Boolean));
        const doneCount = ps.filter((m) => submittedIds.has(m.id) || submittedNames.has(m.name)).length;
        const pct = ps.length ? Math.round((doneCount / ps.length) * 100) : 0;

        $('progressText').textContent = `${doneCount} / ${ps.length} 人已填寫（${pct}%）`;
        $('progressBar').style.width = `${pct}%`;

        const pendingNames = ps
          .filter((m) => !submittedIds.has(m.id) && !submittedNames.has(m.name))
          .map((m) => m.name);

        $('rosterList').innerHTML = !ps.length
          ? '<div class="text-xs text-[#7B8B82]">本週尚未勾選參與人員</div>'
          : pendingNames.length
          ? `<div class="pending-list">${pendingNames.map(escapeHTML).join('、')}</div>`
          : '<div class="pending-list complete">全部已填寫</div>';

        // 參與人員勾選清單
        const activeMembers = db.members.filter((m) => m.active);
        const selectedSet = new Set(week?.participantIds || []);
        if (!activeMembers.length) {
          $('participantList').innerHTML = '<div class="text-xs text-[#7B8B82] col-span-full">目前沒有啟用中的成員，請同步試算表或手動加入。</div>';
        } else {
          const categories = [...new Set(activeMembers.map((m) => m.category))];
          $('participantList').innerHTML = categories
            .map((category) => {
              const members = activeMembers.filter((m) => m.category === category);
              const hasManualMembers = category === '未分類' && members.some((m) => m.manual === true);
              return `
                <section class="participant-category">
                  <div class="participant-category-head">
                    <h3 class="participant-category-title">${escapeHTML(category)}</h3>
                    <div class="participant-category-actions">
                      ${hasManualMembers ? '<button type="button" class="btn btn-sm btn-danger-soft manual-delete-trigger" data-open-manual-delete>刪除手動加入成員</button>' : ''}
                      ${!hasManualMembers ? `<label class="participant-select-all">
                        <input type="checkbox" data-select-category="${escapeHTML(category)}" ${members.every((m) => selectedSet.has(m.id)) ? 'checked' : ''} ${!week ? 'disabled' : ''}>
                        <span>全選</span>
                      </label>` : ''}
                    </div>
                  </div>
                  <div class="participant-category-members">
                    ${members.map((m) => {
                      const checked = selectedSet.has(m.id);
                      return `
                        <label class="participant-check">
                          <input type="checkbox" data-participant-id="${escapeHTML(m.id)}" ${checked ? 'checked' : ''} ${!week ? 'disabled' : ''}>
                          <span>${escapeHTML(m.name)}</span>
                        </label>
                      `;
                    }).join('')}
                  </div>
                </section>
              `;
            })
            .join('');
        }

        // 主持人回饋列表
        const filteredHost = filterFeedbacks(feedbacks, hostFilter, hostQuery);
        $('hostCountBadge').textContent = `${filteredHost.length} / ${feedbacks.length} 則`;
        if (!filteredHost.length) {
          $('hostEmptyState').style.display = 'block';
          $('hostEmptyState').innerHTML = feedbacks.length
            ? `<span class="empty-icon">🔍</span><b>沒有符合篩選條件的回饋</b><p>可切換類型或清除搜尋文字。</p>`
            : `<span class="empty-icon">☘</span><b>目前尚無回饋</b><p>團員送出回饋後，內容會即時顯示在這裡。</p>`;
          $('hostResponseList').innerHTML = '';
        } else {
          $('hostEmptyState').style.display = 'none';
          $('hostResponseList').innerHTML = buildResponseCardsHTML(filteredHost);
        }
      }

      function renderHistorySection() {
        const week = getCurrentWeek();
        if (!db.weeks.length) {
          $('historyList').innerHTML = '<div class="text-xs text-[#7B8B82]">尚無歷史週次，點擊「設定」頁的「新增本週檢討」開始使用。</div>';
        } else {
          $('historyList').innerHTML = db.weeks
            .map((w) => {
              const isCurrent = w.id === week?.id;
              const wVis = isWeekVisible(w);
              return `
                <div class="history-item ${isCurrent ? 'current' : ''}">
                  <div class="history-info">
                    <div class="history-name-wrap">
                      <strong class="text-sm text-[#1E4D3B]">${escapeHTML(w.name)}</strong>
                      <span class="badge ${wVis ? 'badge-visible' : 'badge-hidden'}">${wVis ? '公開中' : '隱藏中'}</span>
                    </div>
                    <span class="history-meta text-xs text-[#5A6B62]">
                      ${escapeHTML(formatPrettyDate(w.date))} · ${(w.feedbacks || []).length} 則回饋
                    </span>
                  </div>
                  <div class="history-actions">
                    <button type="button" class="btn btn-sm btn-outline ${isCurrent ? 'current-week-btn' : ''}" data-select-week="${escapeHTML(w.id)}">
                      ${isCurrent ? '目前週次' : '切換查看'}
                    </button>
                    <button type="button" class="btn btn-sm btn-outline" data-download-week="${escapeHTML(w.id)}">
                      下載 XLSX
                    </button>
                    <button type="button" class="btn btn-sm btn-danger-soft" data-delete-week="${escapeHTML(w.id)}">
                      刪除
                    </button>
                  </div>
                </div>
              `;
            })
            .join('');
        }
      }

      function renderAll() {
        renderMode();
        renderWeekHeader();
        renderMemberSection();
        renderHostSection();
        renderHistorySection();
        renderReportSection();
      }

      function renderReportSection() {
        const week = getCurrentWeek();
        const allItems = week?.feedbacks || [];
        const visible = isWeekVisible(week);

        if (!visible) {
          $('reportFilterBar').style.display = 'none';
          $('reportEmptyState').style.display = 'block';
          $('reportEmptyState').innerHTML = `
            <span class="empty-icon">☘</span>
            <b>回饋內容目前隱藏</b>
            <p>主持人公開後，報告模式即可一起閱讀本週回饋。</p>
          `;
          $('reportResponseList').innerHTML = '';
          return;
        }

        $('reportFilterBar').style.display = 'flex';
        const filtered = filterFeedbacks(allItems, reportFilter, '');
        if (!filtered.length) {
          $('reportEmptyState').style.display = 'block';
          $('reportEmptyState').innerHTML = allItems.length
            ? '<span class="empty-icon">🔍</span><b>目前沒有此類型的回饋</b>'
            : '<span class="empty-icon">✿</span><b>目前還沒有回饋</b>';
          $('reportResponseList').innerHTML = '';
        } else {
          $('reportEmptyState').style.display = 'none';
          $('reportResponseList').innerHTML = buildResponseCardsHTML(filtered);
        }
      }

      // 事件綁定
      function bindEvents() {
        $('tabMember').addEventListener('click', () => {
          activeMode = 'member';
          renderAll();
        });

        $('tabHost').addEventListener('click', () => {
          activeMode = 'host';
          renderAll();
        });

        $('tabHistory').addEventListener('click', () => {
          activeMode = 'history';
          renderAll();
        });

        $('enterReportBtn').addEventListener('click', () => {
          activeMode = 'report';
          renderAll();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });

        $('brandHomeBtn').addEventListener('click', () => {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });

        $('weekSelect').addEventListener('change', (e) => {
          if (e.target.value) setCurrentWeek(e.target.value);
        });

        $('newWeeklyBtn').addEventListener('click', async () => {
          const sun = nextSundayISO();
          const existed = db.weeks.find((w) => w.date === sun && w.type === 'weekly');
          if (existed) {
            setCurrentWeek(existed.id);
            showToast('本週週日檢討已存在，已切換至該週');
            return;
          }
          await addWeek(sundayTitle(sun), sun, 'weekly');
          showToast('已建立本週檢討並存至雲端');
        });

        // 額外檢討 Dialog
        $('newExtraBtn').addEventListener('click', () => {
          $('extraWeekName').value = '';
          $('extraWeekDate').value = dateISO();
          $('extraWeekDialog').showModal();
          $('extraWeekName').focus();
        });

        $('closeExtraDialogBtn').addEventListener('click', () => $('extraWeekDialog').close());
        $('cancelExtraDialogBtn').addEventListener('click', () => $('extraWeekDialog').close());

        $('extraWeekForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = $('extraWeekName').value.trim();
          const dateVal = $('extraWeekDate').value;
          if (!name || !dateVal) return;
          $('extraWeekDialog').close();
          await addWeek(name, dateVal, 'extra');
          showToast(`已新增額外檢討「${name}」並存至雲端`);
        });

        // 公開狀態切換
        $('visibilitySelect').addEventListener('change', (e) => {
          setWeekVisibility(e.target.value);
        });

        // 重新命名週次 Dialog
        $('renameWeekBtn').addEventListener('click', () => {
          const week = getCurrentWeek();
          if (!week) return;
          $('renameWeekInput').value = week.name;
          $('renameWeekDialog').showModal();
          $('renameWeekInput').focus();
        });

        $('closeRenameDialogBtn').addEventListener('click', () => $('renameWeekDialog').close());
        $('cancelRenameDialogBtn').addEventListener('click', () => $('renameWeekDialog').close());

        $('renameWeekForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          const week = getCurrentWeek();
          const nextName = $('renameWeekInput').value.trim();
          if (!week || !nextName) return;
          week.name = nextName;
          $('renameWeekDialog').close();
          renderAll();
          await postCloudAction({ action: 'upsertWeek', week });
          showToast('已更新週次名稱並存至雲端');
        });

        // 刪除目前週次
        $('deleteWeekBtn').addEventListener('click', () => {
          const week = getCurrentWeek();
          if (!week) return;
          openConfirm(
            '刪除檢討週次',
            `確定要刪除「${week.name}」及該週的 ${(week.feedbacks || []).length} 則回饋嗎？此動作會同步刪除雲端紀錄且無法復原。`,
            async () => {
              await deleteWeekById(week.id);
            }
          );
        });

        // 參與人員勾選連動
        $('participantList').addEventListener('change', async (e) => {
          const selectAll = e.target.closest('input[data-select-category]');
          if (selectAll) {
            const week = getCurrentWeek();
            if (!week) return;
            const category = selectAll.dataset.selectCategory;
            const ids = db.members
              .filter((m) => m.active && m.category === category)
              .map((m) => m.id);
            const selected = new Set(week.participantIds || []);
            ids.forEach((id) => {
              if (selectAll.checked) selected.add(id);
              else selected.delete(id);
            });
            week.participantIds = [...selected];
            renderAll();
            await postCloudAction({ action: 'upsertWeek', week });
            return;
          }

          const checkbox = e.target.closest('input[data-participant-id]');
          if (!checkbox) return;
          const week = getCurrentWeek();
          if (!week) return;
          const id = checkbox.dataset.participantId;
          const set = new Set(week.participantIds || []);
          if (checkbox.checked) {
            set.add(id);
          } else {
            set.delete(id);
          }
          week.participantIds = [...set];
          renderAll();
          await postCloudAction({ action: 'upsertWeek', week });
        });

        // 手動新增成員
        $('addMemberBtn').addEventListener('click', () => {
          const input = $('manualMemberInput');
          if (!input.value.trim()) {
            input.focus();
            return;
          }
          addManualMember(input.value);
          input.value = '';
        });

        $('manualMemberInput').addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            $('addMemberBtn').click();
          }
        });

        $('syncRosterBtn').addEventListener('click', () => {
          syncGoogleRoster();
        });

        $('participantList').addEventListener('click', (e) => {
          if (e.target.closest('[data-open-manual-delete]')) {
            openManualMemberDeleteDialog();
          }
        });
        $('closeDeleteManualDialogBtn').addEventListener('click', () => $('deleteManualMembersDialog').close());
        $('cancelDeleteManualDialogBtn').addEventListener('click', () => $('deleteManualMembersDialog').close());
        $('deleteManualMembersForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          const selectedIds = [...$('manualMemberDeleteList').querySelectorAll('input:checked')]
            .map((input) => input.value);
          if (!selectedIds.length) {
            showToast('請先勾選要刪除的成員');
            return;
          }
          $('deleteManualMembersDialog').close();
          await deleteManualMembers(selectedIds);
        });

        // 團員表單送出
        $('feedbackText').addEventListener('input', (e) => {
          $('charCount').textContent = `${e.target.value.length} / 2000`;
        });

        $('feedbackForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          const week = getCurrentWeek();
          const ps = getParticipants(week);
          const authorId = $('authorSelect').value;
          const member = ps.find((m) => m.id === authorId);
          const kindInput = document.querySelector('input[name="kind"]:checked');
          const kind = kindInput?.value === '檢討' ? '檢討' : '讚美';
          const content = $('feedbackText').value.trim();

          if (!week) {
            showToast('目前沒有可填寫的週次');
            return;
          }
          if (!member) {
            showToast('請先選擇你的姓名');
            return;
          }
          if (!content) {
            showToast('請輸入回饋內容');
            return;
          }

          const newFeedback = {
            id: uid(),
            weekId: week.id,
            weekName: week.name,
            authorId: member.id,
            author: member.name,
            category: member.category || '',
            kind,
            content,
            createdAt: new Date().toISOString()
          };

          week.feedbacks = week.feedbacks || [];
          week.feedbacks.push(newFeedback);
          $('feedbackText').value = '';
          $('charCount').textContent = '0 / 2000';
          $('formNotice').textContent = `已為「${member.name}」送出${kind}回饋，並同步至 Supabase。`;
          $('formNotice').classList.add('show');
          renderAll();
          $('authorSelect').value = member.id;

          await postCloudAction({ action: 'addFeedback', feedback: newFeedback });
          showToast('回饋已成功送出並儲存至雲端');
        });

        $('categorySelect').addEventListener('change', () => {
          renderMemberSection();
        });

        $('authorSelect').addEventListener('change', () => {
          renderMemberSection();
        });

        // 團員與主持人篩選/搜尋
        document.querySelectorAll('[data-member-filter]').forEach((btn) => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('[data-member-filter]').forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
            memberFilter = btn.dataset.memberFilter;
            renderMemberSection();
          });

          document.querySelectorAll('[data-report-filter]').forEach((btn) => {
            btn.addEventListener('click', () => {
              document.querySelectorAll('[data-report-filter]').forEach((b) => b.classList.remove('active'));
              btn.classList.add('active');
              reportFilter = btn.dataset.reportFilter;
              renderReportSection();
            });
          });
        });

        $('memberSearchInput').addEventListener('input', (e) => {
          memberQuery = e.target.value;
          renderMemberSection();
        });

        $('hostFilterTabs').addEventListener('click', (e) => {
          const btn = e.target.closest('[data-host-filter]');
          if (!btn || !$('hostFilterTabs').contains(btn)) return;

          $('hostFilterTabs').querySelectorAll('[data-host-filter]').forEach((tab) => {
            const selected = tab === btn;
            tab.classList.toggle('active', selected);
            tab.setAttribute('aria-selected', String(selected));
          });

          hostFilter = btn.getAttribute('data-host-filter') || 'all';
          renderHostSection();
        });

        $('hostSearchInput').addEventListener('input', (e) => {
          hostQuery = e.target.value;
          renderHostSection();
        });

        // 歷史週次操作
        $('historyList').addEventListener('click', (e) => {
          const selectBtn = e.target.closest('[data-select-week]');
          if (selectBtn) {
            setCurrentWeek(selectBtn.dataset.selectWeek);
            window.scrollTo({ top: 0, behavior: 'smooth' });
            showToast('已切換檢討週次');
            return;
          }
          const dlBtn = e.target.closest('[data-download-week]');
          if (dlBtn) {
            const target = db.weeks.find((w) => w.id === dlBtn.dataset.downloadWeek);
            exportWeekXLSX(target);
            return;
          }
          const deleteBtn = e.target.closest('[data-delete-week]');
          if (deleteBtn) {
            const target = db.weeks.find((w) => w.id === deleteBtn.dataset.deleteWeek);
            if (!target) return;
            openConfirm(
              '刪除檢討週次',
              `確定要刪除「${target.name}」及該週的 ${(target.feedbacks || []).length} 則回饋嗎？此動作會同步刪除雲端紀錄且無法復原。`,
              async () => {
                await deleteWeekById(target.id);
              }
            );
          }
        });

        // 匯出 / 匯入 / 重設
        $('exportXlsxBtn').addEventListener('click', () => exportWeekXLSX(getCurrentWeek()));
        $('exportAllXlsxBtn').addEventListener('click', exportAllXLSX);
        $('importJsonInput').addEventListener('change', (e) => {
          const file = e.target.files?.[0];
          if (file) importFullJSON(file);
          e.target.value = '';
        });

        // 確認視窗綁定
        $('closeConfirmDialogBtn').addEventListener('click', () => $('confirmDialog').close());
        $('cancelConfirmBtn').addEventListener('click', () => {
          pendingConfirmAction = null;
          $('confirmDialog').close();
        });
        $('acceptConfirmBtn').addEventListener('click', async () => {
          const action = pendingConfirmAction;
          pendingConfirmAction = null;
          $('confirmDialog').close();
          if (typeof action === 'function') {
            try {
              await action();
            } catch (err) {
              console.error('確認操作執行失敗：', err);
              showToast(`操作失敗：${err.message}`);
            }
          }
        });

        // 跨分頁即時同步監聽
        if (channel) {
          channel.addEventListener('message', (event) => {
            if (!event?.data) return;
            db = loadLocalCache();
            renderAll();
            updateSyncBadge('已收到其他分頁更新');
          });
        }

        window.addEventListener('storage', (event) => {
          if (event.key === CACHE_KEY) {
            db = loadLocalCache();
            renderAll();
            updateSyncBadge('本機快取已更新');
          }
        });

        emitter.addEventListener('db:sync', () => {
          renderWeekHeader();
          renderMemberSection();
          renderHostSection();
          renderHistorySection();
        });
      }

      // 初始化啟動：每次開啟網頁都從雲端重新載入最新與歷史資料
      window.addEventListener('DOMContentLoaded', () => {
        bindEvents();
        renderAll();
        reloadFromCloud(false);
      });
    })();
