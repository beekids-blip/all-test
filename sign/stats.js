/**
 * stats.js
 * 對應原試算表「03.出席統計」分頁：
 * - 上方凍結列顯示「全體總出席」、「幼兒總出席」、「小學總出席」各週人數
 * - 左側凍結 5 欄顯示：編號、姓名、年級、出席次數、出席率（%）
 * - 右側展開 9 月～8 月所有主日日期，有出席顯示「1」與綠底標記
 */

let rawHistoryData = null;
let currentExportRows = [];

document.addEventListener("DOMContentLoaded", () => {
  bindSharedSettingsModal(() => loadAndRenderStats(true));

  document.getElementById("refreshBtn").addEventListener("click", () => loadAndRenderStats(true));
  document.getElementById("downloadXlsxBtn").addEventListener("click", downloadStatsXlsx);
  document.getElementById("gradeFilter").addEventListener("change", renderStatsTable);
  document.getElementById("attendanceFilter").addEventListener("change", renderStatsTable);
  document.getElementById("searchInput").addEventListener("input", renderStatsTable);

  loadAndRenderStats(false);
});

async function loadAndRenderStats(forceRefresh = false) {
  setStatusBadge(
    "同步中...",
    "px-3 py-1 rounded-full text-xs font-semibold bg-stone-200 text-stone-700"
  );

  try {
    rawHistoryData = await fetchHistoryData(forceRefresh);
    populateGradeOptions(rawHistoryData.students || {});
    renderStatsTable();

    setStatusBadge(
      `✅ 已同步（${rawHistoryData.mode || "正式版"}）`,
      "px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800"
    );
  } catch (err) {
    setStatusBadge(
      "⚠️ 連線失敗",
      "px-3 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800"
    );
    document.getElementById("statsTbody").innerHTML =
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

function renderStatsTable() {
  if (!rawHistoryData) return;

  const studentsMap = rawHistoryData.students || {};
  const logs = rawHistoryData.logs || [];
  const { academicYear, sundays } = getAcademicSundays(rawHistoryData.targetAttendDate);
  setText("academicTitle", `${academicYear} 學年度出席統計`);

  // 1. 整理每位學生在每個主日的「簽到」紀錄（同一日多次刷卡只計 1 次）
  const attendByStudentDate = {}; // { studentId: Set(attendDate) }
  const heldWeeksSet = new Set();

  logs.forEach(log => {
    if (log.type !== "簽到") return;
    const id = String(log.id).trim();
    const d = String(log.attendDate).trim();
    if (!id || !d) return;

    if (!attendByStudentDate[id]) attendByStudentDate[id] = new Set();
    attendByStudentDate[id].add(d);
    heldWeeksSet.add(d);
  });

  // 計算截至目前為止已進行的聚會週數（取有紀錄的週日數，至少 1 週避免除以 0）
  const totalHeldWeeks = Math.max(heldWeeksSet.size, 1);
  setText("heldWeeksCount", heldWeeksSet.size);

  // 2. 計算頂部三列部別彙總（全體總出席 / 幼兒總出席 / 小學總出席）
  const allStudents = Object.values(studentsMap).filter(isValidStudentRecord);
  const weeklyTotal = {};
  const weeklyToddler = {};
  const weeklyElem = {};

  sundays.forEach(s => {
    weeklyTotal[s.full] = 0;
    weeklyToddler[s.full] = 0;
    weeklyElem[s.full] = 0;
  });

  let sumAllAttend = 0;
  let sumToddlerAttend = 0;
  let sumElemAttend = 0;

  allStudents.forEach(st => {
    const attendedDates = attendByStudentDate[st.id] || new Set();
    const isToddler = st.grade && st.grade.startsWith("幼");
    const isElem = ["一年級", "二年級", "三年級", "四年級", "五年級", "六年級"].includes(st.grade);

    attendedDates.forEach(d => {
      if (weeklyTotal[d] !== undefined) {
        weeklyTotal[d]++;
        sumAllAttend++;
        if (isToddler) {
          weeklyToddler[d]++;
          sumToddlerAttend++;
        } else if (isElem) {
          weeklyElem[d]++;
          sumElemAttend++;
        }
      }
    });
  });

  // 3. 建立表頭與三列彙總（凍結左側 5 欄 + 上方表頭）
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
    "left-[224px] w-[64px] min-w-[64px]",
    "left-[288px] w-[68px] min-w-[68px] border-r-2 border-stone-300"
  ];

  const renderSummaryRow = (label, badgeText, totalCount, weeklyMap, rowBg) => {
    const avgWeekly = heldWeeksSet.size > 0 ? (totalCount / heldWeeksSet.size).toFixed(1) : "0.0";
    return `
      <tr class="${rowBg} font-bold text-stone-800 border-b border-stone-200">
        <td class="sticky ${stickyLeftCols[0]} z-30 ${rowBg} px-2 py-1.5 text-stone-400 font-mono">彙總</td>
        <td class="sticky ${stickyLeftCols[1]} z-30 ${rowBg} px-2 py-1.5 text-left">${label}</td>
        <td class="sticky ${stickyLeftCols[2]} z-30 ${rowBg} px-2 py-1.5">${badgeText}</td>
        <td class="sticky ${stickyLeftCols[3]} z-30 ${rowBg} px-2 py-1.5 text-emerald-800">${totalCount}</td>
        <td class="sticky ${stickyLeftCols[4]} z-30 ${rowBg} px-2 py-1.5 text-stone-600" title="平均每週出席人數"> ${avgWeekly}</td>
        ${sundays.map(s => {
          const val = weeklyMap[s.full] || 0;
          return `<td class="px-2 py-1.5 border-l border-stone-200/70 ${val > 0 ? "text-emerald-900" : "text-stone-300"}">${val > 0 ? val : ""}</td>`;
        }).join("")}
      </tr>
    `;
  };

  document.getElementById("statsThead").innerHTML = `
    <tr class="bg-stone-200 text-stone-700 font-bold border-b border-stone-300">
      <th rowspan="2" class="sticky ${stickyLeftCols[0]} z-30 bg-stone-200 px-2 py-2">編號</th>
      <th rowspan="2" class="sticky ${stickyLeftCols[1]} z-30 bg-stone-200 px-2 py-2 text-left">姓名</th>
      <th rowspan="2" class="sticky ${stickyLeftCols[2]} z-30 bg-stone-200 px-2 py-2">年級</th>
      <th rowspan="2" class="sticky ${stickyLeftCols[3]} z-30 bg-stone-200 px-2 py-2">出席數</th>
      <th rowspan="2" class="sticky ${stickyLeftCols[4]} z-30 bg-stone-200 px-2 py-2">出席率</th>
      ${monthGroups.map(g => `<th colspan="${g.span}" class="px-2 py-1.5 border-l border-stone-300 bg-stone-200">${g.month}</th>`).join("")}
    </tr>
    <tr class="bg-stone-100 text-stone-600 font-semibold border-b border-stone-300">
      ${sundays.map(s => {
        const isHeld = heldWeeksSet.has(s.full);
        return `<th class="px-2 py-1 border-l border-stone-200 min-w-[44px] ${isHeld ? "bg-emerald-50/70 text-emerald-900" : ""}">${s.shortLabel.split("/")[1]}</th>`;
      }).join("")}
    </tr>
    ${renderSummaryRow("全體總出席", "全牧區", sumAllAttend, weeklyTotal, "bg-emerald-50")}
    ${renderSummaryRow("幼兒總出席", "幼兒部", sumToddlerAttend, weeklyToddler, "bg-amber-50/70")}
    ${renderSummaryRow("小學總出席", "小學部", sumElemAttend, weeklyElem, "bg-sky-50/70")}
  `;

  // 4. 篩選並排序學生明細列
  const gradeFilter = document.getElementById("gradeFilter").value;
  const attFilter = document.getElementById("attendanceFilter").value;
  const keyword = document.getElementById("searchInput").value.trim().toLowerCase();

  const filteredStudents = allStudents
    .map(st => {
      const attendedDates = attendByStudentDate[st.id] || new Set();
      const count = attendedDates.size;
      const rate = heldWeeksSet.size > 0 ? Math.round((count / totalHeldWeeks) * 100) : 0;
      return { ...st, attendedDates, count, rate };
    })
    .filter(st => {
      if (gradeFilter === "toddler" && !(st.grade && st.grade.startsWith("幼"))) return false;
      if (gradeFilter === "elementary" && !["一年級", "二年級", "三年級", "四年級", "五年級", "六年級"].includes(st.grade)) return false;
      if (gradeFilter !== "all" && gradeFilter !== "toddler" && gradeFilter !== "elementary" && st.grade !== gradeFilter) return false;

      if (attFilter === "active" && st.count === 0) return false;
      if (attFilter === "low" && (st.count === 0 || st.rate >= 30)) return false;
      if (attFilter === "zero" && st.count > 0) return false;

      if (keyword && !String(st.id).toLowerCase().includes(keyword) && !st.name.toLowerCase().includes(keyword)) return false;
      return true;
    })
    .sort((a, b) => {
      const ga = GRADE_ORDER.indexOf(a.grade);
      const gb = GRADE_ORDER.indexOf(b.grade);
      if (ga !== gb) return (ga === -1 ? 999 : ga) - (gb === -1 ? 999 : gb);
      return Number(a.id) - Number(b.id);
    });

  setText("filteredStudentCount", filteredStudents.length);
  const summaryExportRows = [
    {
      label: "全體總出席",
      badge: "全牧區",
      total: sumAllAttend,
      weeklyMap: weeklyTotal
    },
    {
      label: "幼兒總出席",
      badge: "幼兒部",
      total: sumToddlerAttend,
      weeklyMap: weeklyToddler
    },
    {
      label: "小學總出席",
      badge: "小學部",
      total: sumElemAttend,
      weeklyMap: weeklyElem
    }
  ].map(row => {
    const avgWeekly = heldWeeksSet.size > 0
      ? (row.total / heldWeeksSet.size).toFixed(1)
      : "0.0";
    return [
      "彙總",
      row.label,
      row.badge,
      row.total,
      avgWeekly,
      ...sundays.map(s => row.weeklyMap[s.full] || "")
    ];
  });

  currentExportRows = [
    ["編號", "姓名", "年級", "出席數", "出席率", ...sundays.map(s => s.full)],
    ...summaryExportRows,
    ...filteredStudents.map(st => [
      st.id,
      st.name,
      st.grade || "",
      st.count,
      `${st.rate}%`,
      ...sundays.map(s => st.attendedDates.has(s.full) ? 1 : "")
    ])
  ];

  if (filteredStudents.length === 0) {
    document.getElementById("statsTbody").innerHTML =
      `<tr><td colspan="${5 + sundays.length}" class="py-12 text-stone-400 text-sm">沒有符合篩選條件的學生資料</td></tr>`;
    return;
  }

  document.getElementById("statsTbody").innerHTML = filteredStudents.map(st => {
    const rateColor = st.rate >= 70
      ? "text-emerald-700 font-bold"
      : (st.rate >= 30 ? "text-stone-700" : "text-rose-600 font-semibold");

    return `
      <tr class="hover:bg-stone-50 group">
        <td class="sticky ${stickyLeftCols[0]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 font-mono text-stone-400">${st.id}</td>
        <td class="sticky ${stickyLeftCols[1]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 text-left font-semibold text-stone-800">${st.name}</td>
        <td class="sticky ${stickyLeftCols[2]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 text-stone-600">${st.grade || "-"}</td>
        <td class="sticky ${stickyLeftCols[3]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 font-bold text-stone-900">${st.count}</td>
        <td class="sticky ${stickyLeftCols[4]} z-10 bg-white group-hover:bg-stone-50 px-2 py-2 ${rateColor}">${st.rate}%</td>
        ${sundays.map(s => {
          const hasAttend = st.attendedDates.has(s.full);
          return hasAttend
            ? `<td class="px-2 py-2 border-l border-stone-100 bg-emerald-100/80 text-emerald-800 font-bold">1</td>`
            : `<td class="px-2 py-2 border-l border-stone-100 text-stone-200"></td>`;
        }).join("")}
      </tr>
    `;
  }).join("");
}

function downloadStatsXlsx() {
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
    { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 10 },
    ...Array.from({ length: currentExportRows[0].length - 5 }, () => ({ wch: 12 }))
  ];

  XLSX.utils.book_append_sheet(workbook, worksheet, "出席統計");
  const targetDate = String(rawHistoryData?.targetAttendDate || "").replace(/[\/\-]/g, "");
  XLSX.writeFile(workbook, `出席統計_${targetDate || "學年度"}.xlsx`);
}
