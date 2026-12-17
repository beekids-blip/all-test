/* 兒童相關：學生名單、人數統計、出席平均
 * 資料來源：「學生出席表CSV」
 */
document.addEventListener('DOMContentLoaded', () => {
  // ====== 設定區 ======
  const STUDENT_CSV = '學生出席表CSV';

  // 特殊主日：自動讀取年度行事曆，活動名稱符合下面關鍵字、且落在主日的，就算特殊主日
  const CALENDAR_PAGE = '../volunteers/calendar/calendar.html';
  const SPECIAL_RE = /bee\s*day|營會|出遊|特別/i;   // 想多算哪種活動，就在這裡加關鍵字，用 | 隔開
  // 另外手動補充（選填），格式「月/日」，例：const SPECIAL = ['12/20'];
  const SPECIAL = [];

  const KINDER = ['幼幼', '幼小', '幼中', '幼大'];
  const ELEM = ['一年級', '二年級', '三年級', '四年級', '五年級', '六年級'];
  // ====================

  let allStudentsData = [];

  const gradeSelect = document.getElementById('gradeSelect');
  const gradeTitle = document.getElementById('currentGradeTitle');
  const statusText = document.getElementById('studentStatus');
  const listContainer = document.getElementById('studentList');
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

  // 解析 CSV（支援引號與儲存格內換行）
  function parseRows(t) {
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

  // ---------- 學生名單 ----------
  // 依「姓名」和「年級」欄讀取學生，其他出席欄位不影響名單。
  const GRADES = [...KINDER, ...ELEM, '低出席'];
  function parseStudents(rows) {
    const head = (rows[0] || []).map(h => h.replace(/^\uFEFF/, '').trim());
    const nameCol = head.indexOf('姓名'), gradeCol = head.indexOf('年級');
    if (nameCol < 0 || gradeCol < 0) throw new Error('試算表缺少「姓名」或「年級」欄');
    return rows.slice(1).reduce((out, row) => {
      const name = (row[nameCol] || '').trim(), grade = (row[gradeCol] || '').trim();
      if (name && GRADES.includes(grade)) out.push({ name, grade });
      return out;
    }, []);
  }

  async function loadData() {
    try {
      const [links, cal] = await Promise.all([window.BeeLinksReady, loadCalendarSpecial()]);
      const csvUrl = await links.getCsv(STUDENT_CSV);
      const res = await fetch(csvUrl, { cache: 'no-store' });
      if (!res.ok) throw new Error('無法存取試算表');
      const rows = parseRows(await res.text());
      allStudentsData = parseStudents(rows);
      calculateStats(allStudentsData);
      calculateAttendance(rows, cal);
      if (gradeSelect && gradeSelect.value) gradeSelect.dispatchEvent(new Event('change'));
    } catch (err) {
      if (statusText) {
        statusText.style.display = 'block';
        statusText.textContent = '資料載入失敗，請確認試算表已開啟發佈權限。';
      }
      console.error('學生出席表載入失敗', err);
    }
  }

  if (gradeSelect) {
    gradeSelect.addEventListener('change', e => {
      const g = e.target.value;
      listContainer.innerHTML = '';
      if (!g) {
        gradeTitle.textContent = '請選擇年級';
        statusText.style.display = 'block';
        statusText.textContent = '請從上方下拉選單選擇年級查看名單。';
        return;
      }
      gradeTitle.textContent = g;
      if (!allStudentsData.length) {
        statusText.style.display = 'block';
        statusText.textContent = '資料載入中，請稍後...';
        return;
      }
      const students = allStudentsData.filter(s => s.grade === g);
      if (!students.length) {
        statusText.style.display = 'block';
        statusText.textContent = '此年級暫無學生資料。';
      } else {
        statusText.style.display = 'none';
        listContainer.textContent = students.map(s => s.name).join('、');
      }
    });
  }

  // ---------- 人數統計 ----------
  function calculateStats(data) {
    const e = data.filter(s => ELEM.includes(s.grade)).length;
    const k = data.filter(s => KINDER.includes(s.grade)).length;
    setText('statElementary', e);
    setText('statKindergarten', k);
    setText('statTotal', e + k);

    // 各年級人數：年級橫向排列；總數放在標題旁的小字（取代原本的「各年級人數」）
    const fill = (id, grades) => {
      const el = document.getElementById(id);
      if (!el) return;
      const n = g => data.filter(s => s.grade === g).length;
      el.removeAttribute('style');
      Object.assign(el.style, { listStyle: 'none', padding: '0', margin: '0', display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(7em, 1fr))', gap: '.2rem 1rem', lineHeight: '1.8' });
      el.innerHTML = grades.map(g => `<li style="margin:0">${g}：${n(g)}人</li>`).join('');
      const small = el.closest('.stat-card') && el.closest('.stat-card').querySelector('h3 small');
      if (small) small.textContent = `共 ${grades.reduce((sum, g) => sum + n(g), 0)}人`;
    };
    fill('gradeKinder', KINDER);
    fill('gradeElem', ELEM);
  }

  // ---------- 從年度行事曆找出特殊主日 ----------
  async function loadCalendarSpecial() {
    const out = new Set();
    try {
      const res = await fetch(CALENDAR_PAGE);
      if (!res.ok) throw new Error(res.status);
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const src = doc.getElementById('events'), box = doc.querySelector('[data-calendar]');
      if (!src) return out;
      const Y = +(box && box.dataset.year) || new Date().getFullYear();
      src.textContent.split('\n').map(l => l.trim()).filter(l => l && l[0] !== '#').forEach(l => {
        const m = l.match(/^(\d{1,2})\/(\d{1,2})(?:\s*[-–~]\s*(?:(\d{1,2})\/)?(\d{1,2}))?\s*\|\s*(.+)$/);
        if (!m || !SPECIAL_RE.test(m[5])) return;
        const mo = +m[1], d1 = +m[2], em = m[3] ? +m[3] : mo, d2 = m[4] ? +m[4] : d1;
        for (const d = new Date(Y, mo - 1, d1), end = new Date(Y, em - 1, d2); d <= end; d.setDate(d.getDate() + 1))
          if (d.getDay() === 0) out.add(`${Y}|${d.getMonth() + 1}/${d.getDate()}`);   // 活動期間內的主日
      });
    } catch (err) { console.warn('行事曆讀取失敗，只使用手動設定的特殊主日', err); }
    return out;
  }

  // ---------- 出席平均 ----------
  // 版面：第 1 列＝月份標題、第 2 列＝日期、第 3 列＝當天總人數；
  //       另有姓名欄為「幼兒總出席」「小學總出席」的列。第 6 欄（索引 5）起是各主日。
  function calculateAttendance(rows, cal) {
    const FIRST = 5;
    const head = (rows[0] || []).map(h => h.trim()), days = rows[1] || [];
    const rowOf = label => rows.find(r => (r[1] || '').trim() === label);
    const tRow = rows[2], kRow = rowOf('幼兒總出席'), eRow = rowOf('小學總出席');
    const gradeCol = head.indexOf('年級');
    const num = (r, c) => { const v = parseFloat(((r && r[c]) || '').replace(/,/g, '')); return isNaN(v) ? 0 : v; };
    const present = value => /^(?:1|true|yes|y|✓|✔|√|出席)$/i.test((value || '').trim());
    const countGrade = (grades, col) => rows.slice(3).reduce((count, row) =>
      count + (grades.includes((row[gradeCol] || '').trim()) && present(row[col]) ? 1 : 0), 0);

    const normal = [], special = [];
    let month = '';
    for (let c = FIRST; c < head.length; c++) {
      if ((head[c] || '').trim()) month = head[c].replace(/\D/g, '');   // 月份只寫在每月第一欄
      const d = (days[c] || '').trim();
      if (!month || !d) continue;
      const t = num(tRow, c);
      const k = kRow ? num(kRow, c) : gradeCol >= 0 ? countGrade(KINDER, c) : 0;
      const e = eRow ? num(eRow, c) : gradeCol >= 0 ? countGrade(ELEM, c) : 0;
      if (!(t > 0 || k + e > 0)) continue;                              // 還沒到的主日（0 或空白）不算
      const key = `${month}/${d}`;
      const cy = new Date().getFullYear();                              // 日期落在主日的那一年，才比對行事曆（避免對到別年同月日）
      const isSpecial = SPECIAL.includes(key) ||
        [cy - 1, cy, cy + 1].some(y => new Date(y, month - 1, +d).getDay() === 0 && cal.has(`${y}|${key}`));
      (isSpecial ? special : normal).push({ t, k, e });
    }

    const avg = (list, f) => list.length ? Math.round(list.reduce((s, x) => s + f(x), 0) / list.length) : '--';
    setText('avgNormalElementary', avg(normal, x => x.e));
    setText('avgNormalKindergarten', avg(normal, x => x.k));
    setText('avgNormalTotal', avg(normal, x => x.t));
    setText('avgSpecialElementary', avg(special, x => x.e));
    setText('avgSpecialKindergarten', avg(special, x => x.k));
    setText('avgSpecialTotal', avg(special, x => x.t));
  }

  loadData();
});
