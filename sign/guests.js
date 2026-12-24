/**
 * guests.js
 * 新朋友名冊與出席紀錄分頁：
 * - 顯示欄位：姓名、身分、年級、生日月日、介紹人、出席次數、過去出席日期
 * - 自動合併「04.新朋友資料表」的歷史日期與「B.出席時間表」的即時簽到紀錄，確保次數與日期永遠最新
 */

let rawHistoryData = null;
let currentExportRows = [];

document.addEventListener("DOMContentLoaded", () => {
  bindSharedSettingsModal(() => loadAndRenderGuests(true));

  document.getElementById("refreshBtn").addEventListener("click", () => loadAndRenderGuests(true));
  document.getElementById("downloadXlsxBtn").addEventListener("click", downloadGuestsXlsx);
  document.getElementById("identityFilter").addEventListener("change", renderGuestsTable);
  document.getElementById("gradeFilter").addEventListener("change", renderGuestsTable);
  document.getElementById("countFilter").addEventListener("change", renderGuestsTable);
  document.getElementById("searchInput").addEventListener("input", renderGuestsTable);

  loadAndRenderGuests(false);
});

async function loadAndRenderGuests(forceRefresh = false) {
  setStatusBadge(
    "同步中...",
    "px-3 py-1 rounded-full text-xs font-semibold bg-stone-200 text-stone-700"
  );

  try {
    rawHistoryData = await fetchHistoryData(forceRefresh);
    const mergedGuests = buildMergedGuestRecords(rawHistoryData);
    populateGuestFilters(mergedGuests);
    renderGuestsTable();

    setStatusBadge(
      `✅ 已同步（${rawHistoryData.mode || "正式版"}）`,
      "px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800"
    );
  } catch (err) {
    setStatusBadge(
      "⚠️ 連線失敗",
      "px-3 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800"
    );
    document.getElementById("guestsTbody").innerHTML =
      `<tr><td colspan="8" class="py-16 text-center text-rose-600 font-semibold text-sm">${err.message}</td></tr>`;
  }
}

/**
 * 合併「04.新朋友資料表」與「B.出席時間表」中的新朋友簽到日期，避免漏計任何一次出席
 */
function buildMergedGuestRecords(data) {
  const studentsMap = data.students || {};
  const logs = data.logs || [];

  const baseGuests = Array.isArray(data.guests) && data.guests.length > 0
    ? data.guests
    : Object.values(studentsMap).filter(s => Boolean(s && s.isGuest));

  const logDatesByName = {};
  logs.forEach(log => {
    if (log.type !== "簽到") return;
    const name = String(log.name || log.id || "").trim();
    const dateStr = String(log.attendDate || "").trim();
    if (!name || !dateStr) return;
    if (!logDatesByName[name]) logDatesByName[name] = new Set();
    logDatesByName[name].add(dateStr);
  });

  return baseGuests.map((g, idx) => {
    const name = String(g.name || "").trim();
    const dateSet = new Set(Array.isArray(g.pastDates) ? g.pastDates : []);
    if (g.lastAttendanceDate) dateSet.add(String(g.lastAttendanceDate).trim());
    if (logDatesByName[name]) {
      logDatesByName[name].forEach(d => dateSet.add(d));
    }

    const sortedDates = [...dateSet].filter(Boolean).sort();
    const count = Math.max(Number(g.attendCount) || 0, sortedDates.length);

    return {
      seq: idx + 1,
      name,
      identity: String(g.identity || "").trim(),
      grade: String(g.grade || "").trim(),
      birthday: formatGuestBirthdayDisplay(g.birthday),
      referrer: String(g.referrer || "").trim(),
      attendCount: count,
      pastDates: sortedDates
    };
  });
}

function formatGuestBirthdayDisplay(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})T/);
  if (iso) {
    const d = new Date(text);
    if (!isNaN(d.getTime())) {
      const taipei = new Date(d.getTime() + 8 * 60 * 60 * 1000);
      return `${String(taipei.getUTCMonth() + 1).padStart(2, "0")}/${String(taipei.getUTCDate()).padStart(2, "0")}`;
    }
  }
  const m = text.match(/(\d{1,2})[\/\-月](\d{1,2})/);
  if (m) return `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}`;
  return text;
}

function populateGuestFilters(guests) {
  const idSelect = document.getElementById("identityFilter");
  const gradeSelect = document.getElementById("gradeFilter");
  const prevId = idSelect.value;
  const prevGrade = gradeSelect.value;

  const identities = [...new Set(guests.map(g => g.identity).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-Hant"));
  const grades = sortGradesList([...new Set(guests.map(g => g.grade).filter(Boolean))]);

  idSelect.innerHTML = `<option value="all">全部身分狀態</option>` +
    identities.map(id => `<option value="${id}">${id}</option>`).join("");
  gradeSelect.innerHTML = `<option value="all">全部年級</option>` +
    grades.map(gr => `<option value="${gr}">${gr}</option>`).join("");

  if ([...idSelect.options].some(o => o.value === prevId)) idSelect.value = prevId;
  if ([...gradeSelect.options].some(o => o.value === prevGrade)) gradeSelect.value = prevGrade;
}

function renderGuestsTable() {
  if (!rawHistoryData) return;

  const allGuests = buildMergedGuestRecords(rawHistoryData);
  setText("totalGuestCount", allGuests.length);

  const idFilter = document.getElementById("identityFilter").value;
  const gradeFilter = document.getElementById("gradeFilter").value;
  const countFilter = document.getElementById("countFilter").value;
  const keyword = document.getElementById("searchInput").value.trim().toLowerCase();

  const filtered = allGuests.filter(g => {
    if (idFilter !== "all" && g.identity !== idFilter) return false;
    if (gradeFilter !== "all" && g.grade !== gradeFilter) return false;

    if (countFilter === "1" && g.attendCount !== 1) return false;
    if (countFilter === "2" && g.attendCount !== 2) return false;
    if (countFilter === "3plus" && g.attendCount < 3) return false;

    if (keyword) {
      const hay = `${g.name} ${g.identity} ${g.grade} ${g.referrer} ${g.pastDates.join(" ")}`.toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    return true;
  });

  setText("filteredGuestCount", filtered.length);

  currentExportRows = [
    ["序號", "姓名", "身分", "年級", "生日月日", "介紹人", "出席次數", "過去出席日期"],
    ...filtered.map((g, i) => [
      i + 1,
      g.name,
      g.identity,
      g.grade,
      g.birthday,
      g.referrer,
      g.attendCount,
      g.pastDates.join("、")
    ])
  ];

  const tbody = document.getElementById("guestsTbody");
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="py-12 text-center text-stone-400 text-sm">沒有符合篩選條件的新朋友資料</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((g, idx) => {
    const identityBadge = g.identity.startsWith("A")
      ? "bg-sky-100 text-sky-800"
      : g.identity.startsWith("B")
        ? "bg-rose-100 text-rose-800"
        : g.identity.startsWith("C")
          ? "bg-emerald-100 text-emerald-800"
          : g.identity.startsWith("D")
            ? "bg-white text-stone-700 border border-stone-300"
            : "bg-stone-100 text-stone-500";

    const dateChips = g.pastDates.length > 0
      ? g.pastDates.map(d =>
          `<span class="inline-block px-2 py-0.5 mr-1.5 mb-1 rounded-md bg-stone-100 border border-stone-200 font-mono text-[11px] text-stone-700">${d}</span>`
        ).join("")
      : `<span class="text-stone-300">尚無出席紀錄</span>`;

    return `
      <tr class="hover:bg-stone-50">
        <td class="px-3 py-2.5 text-center font-mono text-stone-400">${idx + 1}</td>
        <td class="px-3 py-2.5 font-semibold text-stone-900 whitespace-nowrap">${g.name}</td>
        <td class="px-3 py-2.5 whitespace-nowrap">
          ${g.identity ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${identityBadge}">${g.identity}</span>` : `<span class="text-stone-300">-</span>`}
        </td>
        <td class="px-3 py-2.5 text-stone-700 whitespace-nowrap">${g.grade || "-"}</td>
        <td class="px-3 py-2.5 text-center font-mono text-stone-600 whitespace-nowrap">${g.birthday || "-"}</td>
        <td class="px-3 py-2.5 text-stone-700 whitespace-nowrap">${g.referrer || "-"}</td>
        <td class="px-3 py-2.5 text-center whitespace-nowrap">
          <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold ${g.attendCount >= 3 ? "bg-emerald-100 text-emerald-800" : "bg-sky-100 text-sky-800"}">
            ${g.attendCount} 次
          </span>
        </td>
        <td class="px-3 py-2.5 leading-relaxed">${dateChips}</td>
      </tr>
    `;
  }).join("");
}

function downloadGuestsXlsx() {
  if (typeof XLSX === "undefined") {
    alert("XLSX 下載元件尚未載入，請重新整理頁面後再試。");
    return;
  }
  if (currentExportRows.length <= 1) {
    alert("目前沒有可下載的新朋友資料。");
    return;
  }

  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet(currentExportRows);
  worksheet["!cols"] = [
    { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 48 }
  ];

  XLSX.utils.book_append_sheet(workbook, worksheet, "新朋友名冊與出席紀錄");
  const targetDate = String(rawHistoryData?.targetAttendDate || "").replace(/[\/\-]/g, "");
  XLSX.writeFile(workbook, `新朋友出席紀錄_${targetDate || "總表"}.xlsx`);
}
