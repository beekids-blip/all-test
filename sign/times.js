/**
 * times.js
 * 對應原試算表「04.出席時間總表」分頁：
 * - 左側凍結 5 欄：編號、姓名、年級、平均簽到、平均簽退
 * - 右側展開 9 月～8 月各週日，顯示「09:12~12:01」、「09:03~補」或「09:15~未退」
 */

let rawHistoryData = null;
let currentExportRows = [];

document.addEventListener("DOMContentLoaded", () => {
  bindSharedSettingsModal(() => loadAndRenderTimes(true));

  document.getElementById("refreshBtn").addEventListener("click", () => loadAndRenderTimes(true));
  document.getElementById("downloadXlsxBtn").addEventListener("click", downloadTimesXlsx);
  document.getElementById("gradeFilter").addEventListener("change", renderTimesTable);
  document.getElementById("recordFilter").addEventListener("change", renderTimesTable);
  document.getElementById("searchInput").addEventListener("input", renderTimesTable);

  loadAndRenderTimes(false);
});

async function loadAndRenderTimes(forceRefresh = false) {
  setStatusBadge(
    "同步中...",
    "px-3 py-1 rounded-full text-xs font-semibold bg-stone-200 text-stone-700"
  );

  try {
    rawHistoryData = await fetchHistoryData(forceRefresh);
    populateGradeOptions(rawHistoryData.students || {});
    renderTimesTable();

    setStatusBadge(
      `✅ 已同步（${rawHistoryData.mode || "正式版"}）`,
      "px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800"
    );
  } catch (err) {
    setStatusBadge(
      "⚠️ 連線失敗",
      "px-3 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800"
    );
    document.getElementById("timesTbody").innerHTML =
      `<tr><td class="py-16 text-rose-600 font-semibold text-sm">${err.message}</td></tr>`;
  }
}

function populateGradeOptions(studentsMap) {
  const select = document.getElementById("gradeFilter");
  const currentVal = select.value;
  const gradeSet = new Set();
  Object.values(studentsMap).filter(isValidStudentRecord).forEach(s => {
    if (s.grade && s.grade !== "全年級") gradeSet.add(s.grade);
  });

  const sortedGrades = sortGradesList([...gradeSet]);
  select.innerHTML = `
    <option value="all">全部年級</option>
    <option value="toddler">幼兒部（幼幼～幼大）</option>
    <option value="elementary">小學部（一年級～六年級）</option>
    ${sortedGrades.map(g => `<option value="${g}">${g}</option>`).join("")}
  `;
  if ([...select.options].some(o => o.value === currentVal)) {
    select.value = currentVal;
  }
}

function timeToMinutes(hhmm) {
  const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function minutesToTime(totalMins) {
  if (!Number.isFinite(totalMins)) return "-";
  const rounded = Math.round(totalMins);
  const h = String(Math.floor(rounded / 60)).padStart(2, "0");
  const m = String(rounded % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function renderTimesTable() {
  if (!rawHistoryData) return;

  const studentsMap = rawHistoryData.students || {};
  const logs = rawHistoryData.logs || [];
  const { academicYear, sundays } = getAcademicSundays(rawHistoryData.targetAttendDate);
  setText("academicTitle", `${academicYear} 學年度出席時間總表`);

  // 1. 依「學生編號 + 出席日期」彙整當日最早簽到與最晚簽退
  // structure: { studentId: { attendDate: { inTime: "09:12", outTime: "11:45" } } }
  const timeMatrix = {};
  const heldWeeksSet = new Set();

  logs.forEach(log => {
    const id = String(log.id).trim();
    const d = String(log.attendDate).trim();
    const t = String(log.time || "").trim();
    if (!id || !d) return;

    heldWeeksSet.add(d);
    if (!timeMatrix[id]) timeMatrix[id] = {};
    if (!timeMatrix[id][d]) timeMatrix[id][d] = { inTime: "", outTime: "" };

    if (log.type === "簽到") {
      // 取最早一筆簽到時間
      if (!timeMatrix[id][d].inTime || (t !== "補" && timeMatrix[id][d].inTime === "補")) {
        timeMatrix[id][d].inTime = t || "補";
      }
    } else if (log.type === "簽退") {
      // 取最晚一筆簽退時間
      timeMatrix[id][d].outTime = t || "補";
    }
  });

  // 2. 建立凍結表頭（編號、姓名、年級、平均簽到、平均簽退 + 9月~8月各週日）
  const monthGroups = [];
  sundays.forEach(s => {
    const last = monthGroups[monthGroups.length - 1];
    if (last && last.month === s.monthLabel) last.span++;
    else monthGroups.push({ month: s.monthLabel, span: 1 });
  });

  const stickyLeftCols = [
    "left-0 w-[56px] min-w-[56px]",
    "left-[56px] w-[96px] min-w-[96px]",
    "left-[152px] w-[72px] min-w-[72px]",
    "left-[224px] w-[72px] min-w-[72px]",
    "left-[296px] w-[72px] min-w-[72px] border-r-2 border-stone-300"
  ];

  document.getElementById("timesThead").innerHTML = `
    <tr class="bg-stone-200 text-stone-700 font-bold border-b border-stone-300">
      <th rowspan="2" class="sticky ${stickyLeftCols[0]} z-30 bg-stone-200 px-2 py-2">編號</th>
      <th rowspan="2" class="sticky ${stickyLeftCols[1]} z-30 bg-stone-200 px-2 py-2 text-left">姓名</th>
      <th rowspan="2" class="sticky ${stickyLeftCols[2]} z-30 bg-stone-200 px-2 py-2">年級</th>
      <th rowspan="2" class="sticky ${stickyLeftCols[3]} z-30 bg-stone-200 px-2 py-2 text-emerald-800">平均簽到</th>
      <th rowspan="2" class="sticky ${stickyLeftCols[4]} z-30 bg-stone-200 px-2 py-2 text-sky-800">平均簽退</th>
      ${monthGroups.map(g => `<th colspan="${g.span}" class="px-2 py-1.5 border-l border-stone-300 bg-stone-200">${g.month}</th>`).join("")}
    </tr>
    <tr class="bg-stone-100 text-stone-600 font-semibold border-b border-stone-300">
      ${sundays.map(s => {
        const isHeld = heldWeeksSet.has(s.full);
        return `<th class="px-2.5 py-1 border-l border-stone-200 min-w-[88px] ${isHeld ? "bg-emerald-50/70 text-emerald-900" : ""}">${s.shortLabel}</th>`;
      }).join("")}
    </tr>
  `;

  // 3. 計算每位學生的平均簽到／平均簽退時間並篩選
  const gradeFilter = document.getElementById("gradeFilter").value;
  const recordFilter = document.getElementById("recordFilter").value;
  const keyword = document.getElementById("searchInput").value.trim().toLowerCase();

  const rows = Object.values(studentsMap)
    .filter(isValidStudentRecord)
    .map(st => {
      const dateMap = timeMatrix[st.id] || {};
      const inMins = [];
      const outMins = [];
      let hasAnyRecord = false;
      let hasMissingOrManualOut = false;

      Object.values(dateMap).forEach(rec => {
        if (rec.inTime || rec.outTime) hasAnyRecord = true;
        const im = timeToMinutes(rec.inTime);
        const om = timeToMinutes(rec.outTime);
        if (im !== null) inMins.push(im);
        if (om !== null) outMins.push(om);
        if (rec.inTime && (!rec.outTime || rec.outTime === "補")) {
          hasMissingOrManualOut = true;
        }
      });

      const avgIn = inMins.length > 0 ? minutesToTime(inMins.reduce((a, b) => a + b, 0) / inMins.length) : "-";
      const avgOut = outMins.length > 0 ? minutesToTime(outMins.reduce((a, b) => a + b, 0) / outMins.length) : "-";

      return { ...st, dateMap, avgIn, avgOut, hasAnyRecord, hasMissingOrManualOut };
    })
    .filter(st => {
      if (gradeFilter === "toddler" && !(st.grade && st.grade.startsWith("幼"))) return false;
      if (gradeFilter === "elementary" && !["一年級", "二年級", "三年級", "四年級", "五年級", "六年級"].includes(st.grade)) return false;
      if (gradeFilter !== "all" && gradeFilter !== "toddler" && gradeFilter !== "elementary" && st.grade !== gradeFilter) return false;

      if (recordFilter === "active" && !st.hasAnyRecord) return false;
      if (recordFilter === "missingOut" && !st.hasMissingOrManualOut) return false;

      if (keyword && !String(st.id).toLowerCase().includes(keyword) && !st.name.toLowerCase().includes(keyword)) return false;
      return true;
    })
    .sort((a, b) => {
      const ga = GRADE_ORDER.indexOf(a.grade);
      const gb = GRADE_ORDER.indexOf(b.grade);
      if (ga !== gb) return (ga === -1 ? 999 : ga) - (gb === -1 ? 999 : gb);
      return Number(a.id) - Number(b.id);
    });

  setText("filteredCount", rows.length);
  currentExportRows = [
    ["編號", "姓名", "年級", "平均簽到", "平均簽退", ...sundays.map(s => s.full)],
    ...rows.map(st => [
      st.id,
      st.name,
      st.grade || "",
      st.avgIn,
      st.avgOut,
      ...sundays.map(s => {
        const rec = st.dateMap[s.full];
        if (!rec) return "";
        return [rec.inTime, rec.outTime].filter(Boolean).join("~") || "";
      })
    ])
  ];

  if (rows.length === 0) {
    document.getElementById("timesTbody").innerHTML =
      `<tr><td colspan="${5 + sundays.length}" class="py-12 text-stone-400 text-sm">沒有符合篩選條件的紀錄</td></tr>`;
    return;
  }

  document.getElementById("timesTbody").innerHTML = rows.map(st => {
    return `
      <tr class="hover:bg-stone-50 group">
        <td class="sticky ${stickyLeftCols[0]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 font-mono text-stone-400">${st.id}</td>
        <td class="sticky ${stickyLeftCols[1]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 text-left font-semibold text-stone-800">${st.name}</td>
        <td class="sticky ${stickyLeftCols[2]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 text-stone-600">${st.grade || "-"}</td>
        <td class="sticky ${stickyLeftCols[3]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 font-mono font-bold text-emerald-700">${st.avgIn}</td>
        <td class="sticky ${stickyLeftCols[4]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 font-mono font-bold text-sky-700">${st.avgOut}</td>
        ${sundays.map(s => {
          const rec = st.dateMap[s.full];
          if (!rec || (!rec.inTime && !rec.outTime)) {
            return `<td class="px-2 py-2 border-l border-stone-100"></td>`;
          }
          const leftPart = rec.inTime || "?";
          const rightPart = rec.outTime || "未退";
          const isNormal = rec.inTime && rec.outTime && rec.inTime !== "補" && rec.outTime !== "補";
          const cellStyle = isNormal
            ? "bg-emerald-50/70 text-stone-700"
            : "bg-amber-50 text-amber-900 font-medium";
          return `<td class="px-2 py-2 border-l border-stone-100 font-mono text-[11px] ${cellStyle}">${leftPart}~${rightPart}</td>`;
        }).join("")}
      </tr>
    `;
  }).join("");
}

function downloadTimesXlsx() {
  if (typeof XLSX === "undefined") {
    alert("XLSX 下載元件尚未載入，請重新整理頁面後再試。");
    return;
  }
  if (currentExportRows.length <= 1) {
    alert("目前沒有可下載的篩選結果。");
    return;
  }

  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet(currentExportRows);
  worksheet["!cols"] = [
    { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 12 },
    ...Array.from({ length: currentExportRows[0].length - 5 }, () => ({ wch: 16 }))
  ];

  XLSX.utils.book_append_sheet(workbook, worksheet, "出席時間總表");
  const targetDate = String(rawHistoryData?.targetAttendDate || "").replace(/[\/\-]/g, "");
  XLSX.writeFile(workbook, `出席時間總表_${targetDate || "學年度"}.xlsx`);
}
