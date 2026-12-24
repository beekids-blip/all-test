/**
 * 兒童牧區獨立簽到簽退前端邏輯
 * - 本地快取學生名單（0 毫秒查詢姓名、年級）
 * - 支援 PIN 碼讀取驗證與 redirect: "follow" 串接 Apps Script
 * - 建檔一律由試算表維護；新朋友模式每次從後台抓取最新名單核對後簽到
 * - 智慧判斷簽到 / 簽退與短時間重複刷卡防呆
 * - 支援右側儀表板（刷卡紀錄、年級統計、出席壽星、年級名單）與測試模式統計
 * - 支援離線暫存佇列與自動補送
 */

const STORAGE_KEYS = {
  API_URL: "attendance_web_api_url_v1",
  API_PIN: "attendance_web_api_pin_v1",
  STUDENTS: "attendance_students_cache_v1",
  TODAY_LOGS: "attendance_today_logs_v1",
  OFFLINE_QUEUE: "attendance_offline_queue_v1"
};

let currentMode = "auto"; // "auto" | "in" | "out" | "guest"
let currentLogFilter = "all"; // "all" | "簽到" | "簽退"
let currentDashboard = "logs";
let selectedGrade = "";
let studentsMap = {};
let todayLogs = [];
let targetAttendDate = "";
let isServerTestMode = false;

// DOM 元素
const studentInput = document.getElementById("studentInput");
const scanForm = document.getElementById("scanForm");
const feedbackCard = document.getElementById("feedbackCard");
const feedbackBadge = document.getElementById("feedbackBadge");
const feedbackTitle = document.getElementById("feedbackTitle");
const feedbackSub = document.getElementById("feedbackSub");
const feedbackNotice = document.getElementById("feedbackNotice");
const recentLogsList = document.getElementById("recentLogsList");

// 初始化
document.addEventListener("DOMContentLoaded", () => {
  loadLocalCache();
  updateClock();
  setInterval(updateClock, 1000);
  bindEvents();
  renderStatsAndLogs();
  updateOfflineBanner();

  const savedUrl = localStorage.getItem(STORAGE_KEYS.API_URL);
  if (savedUrl) {
    syncFromServer(true);
  } else {
    openSettingsModal();
  }

  // 每 30 秒自動嘗試補送離線佇列
  setInterval(flushOfflineQueue, 30000);
});

function loadLocalCache() {
  try {
    const s = localStorage.getItem(STORAGE_KEYS.STUDENTS);
    if (s) studentsMap = JSON.parse(s);
    const l = localStorage.getItem(STORAGE_KEYS.TODAY_LOGS);
    if (l) todayLogs = JSON.parse(l);
  } catch (e) {
    console.warn("讀取本地快取失敗", e);
  }
}

function saveLocalCache() {
  try {
    localStorage.setItem(STORAGE_KEYS.STUDENTS, JSON.stringify(studentsMap));
    localStorage.setItem(STORAGE_KEYS.TODAY_LOGS, JSON.stringify(todayLogs));
  } catch (e) {}
}

function updateClock() {
  const now = new Date();
  const pad = n => String(n).padStart(2, "0");
  const str = `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  document.getElementById("liveClock").textContent = str;
}

function bindEvents() {
  document.querySelectorAll(".dashboard-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".dashboard-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentDashboard = btn.dataset.dashboard;
      renderDashboard();
    });
  });

  document.getElementById("gradeSelect").addEventListener("change", e => {
    selectedGrade = e.target.value;
    renderDashboard();
  });

  // 刷卡判斷模式切換
  document.querySelectorAll(".mode-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentMode = btn.dataset.mode;

      const guestPanel = document.getElementById("guestPanel");
      const modeHint = document.getElementById("modeHint");
      const scanHelp = document.getElementById("scanHelp");

      if (currentMode === "guest") {
        scanForm.classList.add("hidden");
        scanHelp.classList.add("hidden");
        guestPanel.classList.remove("hidden");
        modeHint.textContent = "新朋友模式：建檔一律由試算表輸入，輸入姓名後將從後台抓取最新名單並寫入 B.出席時間表。";
        document.getElementById("guestNameInput").focus();
      } else {
        scanForm.classList.remove("hidden");
        scanHelp.classList.remove("hidden");
        guestPanel.classList.add("hidden");
        if (currentMode === "auto") {
          modeHint.textContent = "智慧自動：今日尚未簽到自動記為「簽到」；已簽到則自動記為「簽退」，10 分鐘內重複刷卡自動防呆擋下。";
        } else if (currentMode === "in") {
          modeHint.textContent = "簽到：一律寫入「簽到」。";
        } else if (currentMode === "out") {
          modeHint.textContent = "簽退：一律寫入「簽退」。";
        }
        studentInput.focus();
      }
    });
  });

  // 即時刷卡紀錄篩選切換（全部 / 簽到 / 簽退）
  document.querySelectorAll(".log-filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".log-filter-btn").forEach(b => {
        b.classList.remove("bg-white", "text-stone-900", "font-semibold", "shadow-xs");
        b.classList.add("text-stone-600", "font-medium");
      });
      btn.classList.add("bg-white", "text-stone-900", "font-semibold", "shadow-xs");
      btn.classList.remove("text-stone-600", "font-medium");

      currentLogFilter = btn.dataset.filter;
      renderStatsAndLogs();
      studentInput.focus();
    });
  });

  // 刷卡送出
  scanForm.addEventListener("submit", e => {
    e.preventDefault();
    const raw = studentInput.value.trim();
    studentInput.value = "";
    studentInput.focus();
    if (!raw) return;
    handleScanInput(raw);
  });

  // 新朋友登記送出：建檔一律走試算表，每次從後台抓取最新資料比對
  document.getElementById("guestPanel").addEventListener("submit", async e => {
    e.preventDefault();
    const name = document.getElementById("guestNameInput").value.trim();
    if (!name) {
      showFeedback("error", "請輸入新朋友姓名", "新朋友姓名不可為空白");
      playBeep("error");
      return;
    }

    const serverData = await syncFromServer(true);
    if (!serverData) {
      showFeedback("error", "後台資料抓取失敗", "請確認連線設定後再試一次");
      playBeep("error");
      return;
    }

    const entries = Object.entries(serverData.students || {});
    const regularMatches = entries.filter(([, student]) =>
      !student.isGuest && getStudentName(student).trim() === name
    );
    const guestMatches = entries.filter(([, student]) =>
      student.isGuest && getStudentName(student).trim() === name
    );
    const matches = regularMatches.length > 0 ? regularMatches : guestMatches;
    if (matches.length === 0) {
      showFeedback("error", `查無新朋友「${name}」`, "建檔一律由試算表輸入，請先於「學生資料表」建檔後再簽到");
      playBeep("error");
      return;
    }
    if (matches.length > 1) {
      const listStr = matches.map(([key, m]) => `${getStudentId(m, key)}:${getStudentName(m)}`).join("、");
      showFeedback("error", "找到多位同名新朋友，請改用編號刷卡", listStr);
      playBeep("error");
      return;
    }

    const [guestId, guest] = matches[0];
    const isGuestStudent = Boolean(guest.isGuest);
    const guestIdentity = String(guest.identity || "").trim();
    const guestInfo = `上次出席日期：${guest.lastAttendanceDate || "無"}`;
    if (isGuestStudent && guestIdentity === "A已穩定") {
      alert(`A已穩定：此資料為已穩定學生，請確認是否要以新朋友模式簽到。\n${guestInfo}`);
    }
    document.getElementById("guestNameInput").value = "";
    submitAttendanceRecord({
      studentId: getStudentId(guest, guestId),
      studentName: getStudentName(guest),
      grade: getStudentGrade(guest),
      type: "簽到",
      isGuest: isGuestStudent,
      lastAttendanceDate: isGuestStudent ? (guest.lastAttendanceDate || "") : "",
      notice: isGuestStudent ? guestInfo : [guest.note, guest.adminNotice].filter(Boolean).join(" ｜ ")
    });
  });

  // 手動同步名單
  document.getElementById("syncRosterBtn").addEventListener("click", () => syncFromServer(false));

  // 設定視窗
  document.getElementById("openSettingsBtn").addEventListener("click", openSettingsModal);
  document.getElementById("closeSettingsBtn").addEventListener("click", closeSettingsModal);
  document.getElementById("cancelSettingsBtn").addEventListener("click", closeSettingsModal);
  document.getElementById("saveSettingsBtn").addEventListener("click", () => {
    const url = document.getElementById("apiUrlInput").value.trim();
    const pin = document.getElementById("apiPinInput").value.trim() || "1150";
    if (!url) {
      alert("請輸入 Apps Script 部署的 /exec 網址");
      return;
    }
    localStorage.setItem(STORAGE_KEYS.API_URL, url);
    localStorage.setItem(STORAGE_KEYS.API_PIN, pin);
    closeSettingsModal();
    syncFromServer(false);
  });

  // 立即補送離線佇列
  document.getElementById("retryQueueBtn").addEventListener("click", flushOfflineQueue);
}

function openSettingsModal() {
  document.getElementById("apiUrlInput").value = localStorage.getItem(STORAGE_KEYS.API_URL) || "";
  document.getElementById("apiPinInput").value = localStorage.getItem(STORAGE_KEYS.API_PIN) || "1150";
  document.getElementById("settingsModal").classList.remove("hidden");
}

function closeSettingsModal() {
  document.getElementById("settingsModal").classList.add("hidden");
  studentInput.focus();
}

/**
 * 從 Apps Script 同步學生名單與今日刷卡狀態（帶入 PIN 碼驗證）
 */
async function syncFromServer(silent = false) {
  const apiUrl = localStorage.getItem(STORAGE_KEYS.API_URL);
  const apiPin = localStorage.getItem(STORAGE_KEYS.API_PIN) || "1150";
  if (!apiUrl) return null;

  const badge = document.getElementById("serverModeBadge");
  badge.textContent = "同步中...";

  try {
    const url = `${apiUrl}?action=init&pin=${encodeURIComponent(apiPin)}&t=${Date.now()}`;
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow"
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "API 回傳錯誤");

    studentsMap = data.students || {};
    todayLogs = data.todayLogs || [];
    targetAttendDate = data.targetAttendDate || "";
    isServerTestMode = Boolean(data.isTestMode);

    saveLocalCache();
    renderStatsAndLogs();

    document.getElementById("targetDateBadge").textContent = `目標出席日：${targetAttendDate}`;
    if (isServerTestMode) {
      badge.textContent = "🧪 測試版（寫入記為測試）";
      badge.className = "px-3 py-1 rounded-full text-xs font-bold bg-amber-200 text-amber-900";
    } else {
      badge.textContent = "✅ 正式版連線中";
      badge.className = "px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800";
    }

    if (!silent) {
      showFeedback("in", "名單同步完成", `已載入 ${Object.keys(studentsMap).length} 位學生資料（出席日：${targetAttendDate}）`);
    }

    flushOfflineQueue();
    return data;
  } catch (err) {
    badge.textContent = "⚠️ 離線模式";
    badge.className = "px-3 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800";
    if (!silent) {
      showFeedback("error", "連線失敗", err.message);
    }
    return null;
  }
}

/**
 * 處理條碼或姓名輸入（支援全形轉半形與前導零容錯）
 */
function handleScanInput(query) {
  const normalized = query.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).trim();
  const noLeadingZero = normalized.replace(/^0+(?=\d)/, "");

  // 1. 優先精確比對編號（含去除前導零）
  let student = studentsMap[normalized] || studentsMap[noLeadingZero];
  let studentKey = studentsMap[normalized] ? normalized : (studentsMap[noLeadingZero] ? noLeadingZero : "");

  // 2. 若找不到編號，嘗試用姓名搜尋
  if (!student) {
    const matches = Object.entries(studentsMap).filter(([, s]) =>
      getStudentName(s).includes(normalized)
    );
    if (matches.length === 1) {
      [studentKey, student] = matches[0];
    } else if (matches.length > 1) {
      const listStr = matches.map(([key, m]) =>
        `${getStudentId(m, key)}:${getStudentName(m)}`
      ).join("、");
      showFeedback("error", "找到多位同名學生，請輸入編號", listStr);
      playBeep("error");
      return;
    }
  }

  if (!student) {
    showFeedback("error", `查無編號「${normalized}」`, "請確認學生編號或先點上方「同步名單」");
    playBeep("error");
    return;
  }

  // 決定簽到或簽退類型
  let actionType = "簽到";
  if (currentMode === "in") {
    actionType = "簽到";
  } else if (currentMode === "out") {
    actionType = "簽退";
  } else {
    // 智慧自動模式：檢查今日該學生最後一筆紀錄
    const personLogs = todayLogs.filter(l =>
      String(l.id) === String(getStudentId(student, studentKey))
    );
    if (personLogs.length === 0) {
      actionType = "簽到";
    } else {
      const lastLog = personLogs[personLogs.length - 1];
      // 防呆：若距離上一筆刷卡不到 10 分鐘（600 秒），擋下重複刷卡
      if (lastLog.clientTimestamp && (Date.now() - lastLog.clientTimestamp < 600000)) {
        showFeedback("error", `${getStudentName(student)}（${getStudentGrade(student)}）重複刷卡`, `剛才已於 ${lastLog.opTime.split(" ").pop()} 完成${lastLog.type}`);
        playBeep("error");
        return;
      }
      actionType = (lastLog.type === "簽到") ? "簽退" : "簽到";
    }
  }

  const isGuestStudent = Boolean(student.isGuest);
  const guestInfo = `上次出席日期：${student.lastAttendanceDate || "無"}`;
  const guestIdentity = String(student.identity || "").trim();
  if (isGuestStudent && guestIdentity === "A已穩定") {
    alert(`A已穩定：此資料為已穩定學生，請確認是否要以新朋友模式簽到。\n${guestInfo}`);
  }
  const noticeText = isGuestStudent
    ? guestInfo
    : [student.note, student.adminNotice].filter(Boolean).join(" ｜ ");
  submitAttendanceRecord({
    studentId: getStudentId(student, studentKey),
    studentName: getStudentName(student),
    grade: getStudentGrade(student),
    type: actionType,
    isGuest: isGuestStudent,
    lastAttendanceDate: isGuestStudent ? (student.lastAttendanceDate || "") : "",
    notice: noticeText
  });
}

/**
 * 樂觀更新畫面並背景傳送至 Apps Script
 */
async function submitAttendanceRecord({ studentId, studentName, grade, type, notice, isGuest = false, lastAttendanceDate = "" }) {
  const now = new Date();
  const pad = n => String(n).padStart(2, "0");
  const timeOnly = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const fullClientTime = `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${timeOnly}`;

  const displayType = isServerTestMode ? "測試" : type;

  // 1. 立即更新本地紀錄與畫面回饋（0 毫秒無等待）
  const localEntry = {
    opTime: fullClientTime,
    attendDate: targetAttendDate,
    type: displayType,
    id: studentId,
    name: studentName,
    grade: grade,
    isGuest,
    lastAttendanceDate,
    clientTimestamp: Date.now()
  };
  todayLogs.push(localEntry);
  saveLocalCache();
  renderStatsAndLogs();

  const feedbackStyle = isServerTestMode ? "test" : (type === "簽到" ? "in" : "out");
  showFeedback(
    feedbackStyle,
    isGuest ? `新朋友｜${studentName}（${grade || "學生"}）` : `${studentName}（${grade || "學生"}）`,
    `${isServerTestMode ? "🧪 測試模擬" : "✅ " + type}成功 ・ ${timeOnly}`,
    notice,
    isGuest
  );
  playBeep("ok");

  // 2. 非同步寫入 Google 試算表
  const apiUrl = localStorage.getItem(STORAGE_KEYS.API_URL);
  const apiPin = localStorage.getItem(STORAGE_KEYS.API_PIN) || "1150";
  if (!apiUrl) return;

const recordPayload = {
    studentId,
    studentName,
    type,
    isGuest,
    attendDate: targetAttendDate,
    clientTime: fullClientTime
  };

  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ pin: apiPin, records: [recordPayload] })
    });
    const result = await res.json();
    if (!result.ok) {
      throw new Error(result.error || "寫入失敗");
    }
  } catch (err) {
    // 網路不穩時自動存入離線佇列，稍後重試
    enqueueOfflineRecord(recordPayload);
  }
}

function enqueueOfflineRecord(rec) {
  const q = JSON.parse(localStorage.getItem(STORAGE_KEYS.OFFLINE_QUEUE) || "[]");
  q.push(rec);
  localStorage.setItem(STORAGE_KEYS.OFFLINE_QUEUE, JSON.stringify(q));
  updateOfflineBanner();
}

async function flushOfflineQueue() {
  const apiUrl = localStorage.getItem(STORAGE_KEYS.API_URL);
  const apiPin = localStorage.getItem(STORAGE_KEYS.API_PIN) || "1150";
  const q = JSON.parse(localStorage.getItem(STORAGE_KEYS.OFFLINE_QUEUE) || "[]");
  if (!apiUrl || q.length === 0) return;

  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ pin: apiPin, records: q })
    });
    const result = await res.json();
    if (result.ok) {
      localStorage.removeItem(STORAGE_KEYS.OFFLINE_QUEUE);
      updateOfflineBanner();
    }
  } catch (e) {}
}

function updateOfflineBanner() {
  const q = JSON.parse(localStorage.getItem(STORAGE_KEYS.OFFLINE_QUEUE) || "[]");
  const banner = document.getElementById("offlineBanner");
  document.getElementById("pendingQueueCount").textContent = q.length;
  if (q.length > 0) banner.classList.remove("hidden");
  else banner.classList.add("hidden");
}

function showFeedback(status, title, subtitle, notice = "", plainNotice = false) {
  feedbackCard.className = "flex-1 min-h-0 bg-white p-6 rounded-2xl border-2 shadow-sm flex flex-col justify-center items-center text-center transition-all";

  if (status === "in") {
    feedbackCard.classList.add("card-success-in");
    feedbackBadge.className = "px-3 py-1 rounded-full text-xs font-bold bg-emerald-600 text-white mb-3";
    feedbackBadge.textContent = "簽到完成";
  } else if (status === "out") {
    feedbackCard.classList.add("card-success-out");
    feedbackBadge.className = "px-3 py-1 rounded-full text-xs font-bold bg-sky-600 text-white mb-3";
    feedbackBadge.textContent = "簽退完成";
  } else if (status === "test") {
    feedbackCard.classList.add("card-test");
    feedbackBadge.className = "px-3 py-1 rounded-full text-xs font-bold bg-amber-500 text-white mb-3";
    feedbackBadge.textContent = "測試模式模擬";
  } else {
    feedbackCard.classList.add("card-error");
    feedbackBadge.className = "px-3 py-1 rounded-full text-xs font-bold bg-rose-600 text-white mb-3";
    feedbackBadge.textContent = "請注意";
  }

  feedbackTitle.textContent = title;
  feedbackSub.textContent = subtitle;

  if (notice) {
    feedbackNotice.textContent = plainNotice ? notice : "📌 提醒事項：" + notice;
    feedbackNotice.className = plainNotice
      ? "mt-3 text-sm text-stone-500"
      : "mt-3 px-4 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm font-medium";
    feedbackNotice.classList.remove("hidden");
  } else {
    feedbackNotice.classList.add("hidden");
    feedbackNotice.className = "hidden";
  }
}

function renderStatsAndLogs() {
  document.getElementById("rosterCountLabel").textContent = `名單：${Object.keys(studentsMap).length} 人`;

  const isCheckIn = type => type === "簽到" || type === "測試";
  const inIds = new Set();
  const outIds = new Set();

  todayLogs.forEach(log => {
    if (isCheckIn(log.type)) inIds.add(String(log.id));
    if (log.type === "簽退") outIds.add(String(log.id));
  });

  let stayCount = 0;
  inIds.forEach(id => {
    if (!outIds.has(id)) stayCount++;
  });

  document.getElementById("statInCount").textContent = inIds.size;
  document.getElementById("statOutCount").textContent = outIds.size;
  document.getElementById("statStayCount").textContent = stayCount;

  renderDashboard();
}

function getGrades() {
  const gradeSet = new Set();
  Object.values(studentsMap).forEach(student => {
    if (student.isGuest) return;
    const grade = getStudentGrade(student);
    if (grade) gradeSet.add(grade);
  });
  todayLogs.forEach(log => {
    const student = getStudentById(log.id);
    if (log.isGuest || student?.isGuest) return;
    const grade = String(log.grade || "").trim();
    if (grade) gradeSet.add(grade);
  });

  const gradeOrder = ["幼幼", "幼小", "幼中", "幼大", "一年級", "二年級", "三年級", "四年級", "五年級", "六年級"];
  return [...gradeSet].filter(grade => grade !== "年級").sort((a, b) => {
    const ai = gradeOrder.indexOf(a);
    const bi = gradeOrder.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    return a.localeCompare(b, "zh-Hant");
  });
}

function getStudentById(id) {
  const entry = Object.entries(studentsMap).find(([key, student]) =>
    String(key) === String(id) || String(getStudentId(student, key)) === String(id)
  );
  return entry ? entry[1] : null;
}

function getStudentId(student, fallbackId = "") {
  return student.id ?? student.studentId ?? student.編號 ?? fallbackId;
}

function getStudentName(student) {
  return String(student.name ?? student.studentName ?? student.姓名 ?? "").trim();
}

function getStudentGrade(student) {
  return String(student.grade ?? student.年級 ?? "").trim();
}

function getStudentBirthday(student) {
  const birthdayKey = Object.keys(student).find(key => {
    const normalizedKey = key.toLowerCase();
    return normalizedKey === "生日" ||
      /birthday|birthdate|birth|dob|生日日期|出生/.test(normalizedKey);
  });
  return birthdayKey ? student[birthdayKey] : "";
}

function getMonthDay(value) {
  const text = String(value || "").trim();
  const serial = Number(text);
  if (Number.isFinite(serial) && serial > 1 && serial < 60000) {
    const date = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
    return `${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  }

  const chinese = text.match(/(\d{1,2})月(\d{1,2})日/);
  if (chinese) return `${chinese[1].padStart(2, "0")}-${chinese[2].padStart(2, "0")}`;

  const parts = text.match(/\d{1,4}/g);
  if (!parts || parts.length < 2) return "";
  if (parts.length >= 3) {
    const first = Number(parts[0]);
    const second = Number(parts[1]);
    const third = Number(parts[2]);
    if (first > 31) return `${String(second).padStart(2, "0")}-${String(third).padStart(2, "0")}`;
    if (third > 31) return `${String(first).padStart(2, "0")}-${String(second).padStart(2, "0")}`;
  }
  return `${String(parts[0]).padStart(2, "0")}-${String(parts[1]).padStart(2, "0")}`;
}

function formatBirthday(value) {
  const text = String(value || "").trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})T/);
  if (iso) {
    const date = new Date(text);
    if (!isNaN(date.getTime())) {
      const taipeiDate = new Date(date.getTime() + 8 * 60 * 60 * 1000);
      return `${taipeiDate.getUTCFullYear()}/${String(taipeiDate.getUTCMonth() + 1).padStart(2, "0")}/${String(taipeiDate.getUTCDate()).padStart(2, "0")}`;
    }
  }

  const parts = text.match(/\d{1,4}/g);
  if (parts && parts.length >= 3) {
    const first = Number(parts[0]);
    const second = Number(parts[1]);
    const third = Number(parts[2]);
    if (first > 31) return `${first}/${String(second).padStart(2, "0")}/${String(third).padStart(2, "0")}`;
  }
  return text;
}

function getAttendanceInfo() {
  const isCheckIn = type => type === "簽到" || type === "測試";
  const inIds = new Set();
  todayLogs.forEach(log => {
    if (isCheckIn(log.type)) inIds.add(String(log.id));
  });

  const attended = [...inIds].map(id => {
    const student = getStudentById(id);
    const log = [...todayLogs].reverse().find(item => String(item.id) === id && isCheckIn(item.type));
    return {
      id,
      name: student ? getStudentName(student) : (log?.name || ""),
      grade: student ? getStudentGrade(student) : (log?.grade || ""),
      isGuest: Boolean(student?.isGuest || log?.isGuest),
      birthday: getStudentBirthday(student || {})
    };
  });
  return attended;
}

function renderDashboard() {
  const logsList = document.getElementById("recentLogsList");
  const panel = document.getElementById("dashboardPanel");
  const filterGroup = document.getElementById("logFilterGroup");
  const gradeSelect = document.getElementById("gradeSelect");
  const title = document.getElementById("dashboardTitle");
  const rosterCountLabel = document.getElementById("rosterCountLabel");

  const isLogs = currentDashboard === "logs";
  logsList.classList.toggle("hidden", !isLogs);
  panel.classList.toggle("hidden", isLogs);
  filterGroup.classList.toggle("hidden", !isLogs);
  gradeSelect.classList.toggle("hidden", currentDashboard !== "gradeList");

  const titles = {
    logs: "刷卡紀錄",
    gradeStats: "年級統計",
    birthdays: "出席壽星",
    gradeList: "年級名單"
  };
  title.textContent = titles[currentDashboard];
  rosterCountLabel.classList.toggle("hidden", currentDashboard === "gradeStats");
  rosterCountLabel.textContent = `名單：${Object.keys(studentsMap).length} 人`;

  if (isLogs) {
    renderLogs();
    return;
  }

  const attended = getAttendanceInfo();
  if (currentDashboard === "gradeStats") {
    const stats = {};
    attended.filter(student => !student.isGuest).forEach(student => {
      const grade = student.grade || "未分類";
      stats[grade] = (stats[grade] || 0) + 1;
    });
    const grades = getGrades();
    const toddlerGrades = grades.filter(grade => grade.startsWith("幼"));
    const guestCount = attended.filter(student => student.isGuest).length;
    const elementaryGradeNames = ["一年級", "二年級", "三年級", "四年級", "五年級", "六年級"];
    const elementaryGrades = grades.filter(grade => elementaryGradeNames.includes(grade));
    const renderGradeRows = gradeList => gradeList.map(grade =>
      `<div class="flex items-center justify-between px-2 py-[5px] border-b border-stone-100 hover:bg-stone-50">
        <span class="text-sm font-semibold text-stone-800">${grade}</span>
        <span class="text-base font-extrabold text-emerald-700">${stats[grade] || 0} 人</span>
      </div>`
    ).join("");
    panel.innerHTML = grades.length === 0
      ? `<div class="py-12 text-center text-sm text-stone-400">尚無年級資料</div>`
      : `<div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col">
            <div class="text-[11px] font-semibold text-stone-500 px-2 pb-0.5">幼兒</div>
            ${renderGradeRows(toddlerGrades)}
            <div class="mt-auto">
              <div class="text-[11px] font-semibold text-stone-500 px-2 pt-1 pb-0.5">新朋友</div>
              <div class="flex items-center justify-between px-2 py-[5px] border-b border-stone-100 hover:bg-stone-50">
                <span class="text-sm font-semibold text-stone-800">新朋友</span>
                <span class="text-base font-extrabold text-emerald-700">${guestCount} 人</span>
              </div>
            </div>
          </div>
          <div>
            <div class="text-[11px] font-semibold text-stone-500 px-2 pb-0.5">小學</div>
            ${renderGradeRows(elementaryGrades)}
          </div>
        </div>`;
  } else if (currentDashboard === "birthdays") {
    const currentMonth = String(new Date().getMonth() + 1).padStart(2, "0");
    const attendMonth = currentMonth || getMonthDay(targetAttendDate).split("-")[0];
    const birthdays = attended.filter(student =>
      getMonthDay(student.birthday).split("-")[0] === attendMonth && attendMonth
    );
    rosterCountLabel.textContent = `名單：${birthdays.length} 人`;
    panel.innerHTML = birthdays.length === 0
      ? `<div class="py-12 text-center text-sm text-stone-400">本週出席者中沒有當月壽星</div>`
      : birthdays.map(student =>
          `<div class="flex items-center justify-between px-3 py-2 border-b border-stone-100">
            <div><div class="text-sm font-semibold text-stone-800">${student.name}</div><div class="text-xs text-stone-500">${student.grade || "未分類"}</div></div>
            <span class="text-xs font-mono text-stone-500">${formatBirthday(student.birthday)}</span>
          </div>`
        ).join("");
  } else {
    const grades = getGrades();
    if (!grades.includes(selectedGrade)) selectedGrade = grades[0] || "";
    gradeSelect.innerHTML = grades.map(grade => `<option value="${grade}">${grade}</option>`).join("");
    gradeSelect.value = selectedGrade;
    const members = attended.filter(student => student.grade === selectedGrade);
    rosterCountLabel.textContent = `名單：${members.length} 人`;
    panel.innerHTML = !selectedGrade
      ? `<div class="py-12 text-center text-sm text-stone-400">尚無年級資料</div>`
      : members.length === 0
        ? `<div class="py-12 text-center text-sm text-stone-400">${selectedGrade} 尚無出席學生</div>`
        : members.map(student =>
            `<div class="flex items-center justify-between px-3 py-2 border-b border-stone-100">
              <span class="text-sm font-semibold text-stone-800">${student.name}</span>
              <span class="font-mono text-xs text-stone-400">#${student.id}</span>
            </div>`
          ).join("");
  }
}

function renderLogs() {
  // 依目前篩選條件過濾（全部 / 簽到 / 簽退）
  const filteredLogs = currentLogFilter === "all"
    ? todayLogs
    : todayLogs.filter(item => item.type === currentLogFilter);

  if (filteredLogs.length === 0) {
    const emptyLabel = currentLogFilter === "all" ? "尚無刷卡紀錄" : `尚無「${currentLogFilter}」紀錄`;
    recentLogsList.innerHTML = `<div class="py-12 text-center text-sm text-stone-400">${emptyLabel}</div>`;
    return;
  }

  const reversed = [...filteredLogs].reverse().slice(0, 100);
  recentLogsList.innerHTML = reversed.map(item => {
    const badgeColor = item.type === "簽到"
      ? "bg-emerald-100 text-emerald-800"
      : (item.type === "簽退" ? "bg-sky-100 text-sky-800" : "bg-amber-100 text-amber-800");
    const timePart = String(item.opTime || "").split(" ").pop();
    const student = getStudentById(item.id);
    const isGuest = Boolean(item.isGuest || student?.isGuest);
    const grade = item.grade || getStudentGrade(student || {});
    const displayId = isGuest ? "新朋友" : item.id;
    return `
      <div class="flex items-center justify-between px-3 py-2 hover:bg-stone-50 rounded-lg">
        <div class="flex items-center gap-2.5">
          <span class="px-2 py-0.5 rounded text-xs font-bold ${badgeColor}">${item.type}</span>
          <span class="w-12 shrink-0 font-mono text-xs text-stone-400">#${displayId}</span>
          <span class="font-semibold text-sm text-stone-800">${item.name}</span>
          ${grade ? `<span class="text-xs text-stone-500">${grade}</span>` : ""}
        </div>
        <span class="font-mono text-xs text-stone-500">${timePart}</span>
      </div>
    `;
  }).join("");
}

/**
 * Web Audio API 產生提示音效（無需外部 mp3 檔）
 */
function playBeep(type) {
  if (!document.getElementById("soundToggle").checked) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === "ok") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } else {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    }
  } catch (e) {}
}
