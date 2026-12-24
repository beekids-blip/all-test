/**
 * shared.js
 * 供 index.html（刷卡台）、stats.html（出席統計）、times.html（出席時間總表）共用的核心工具
 */

const SHARED_STORAGE = {
  API_URL: "attendance_web_api_url_v1",
  API_PIN: "attendance_web_api_pin_v1",
  HISTORY_CACHE: "attendance_history_cache_v1"
};

const GRADE_ORDER = ["幼幼", "幼小", "幼中", "幼大", "一年級", "二年級", "三年級", "四年級", "五年級", "六年級", "新朋友"];

function bindHeaderMenu() {
  const menu = document.querySelector(".header-menu");
  if (!menu) return;

  const details = menu.tagName === "DETAILS" ? menu : null;
  const button = menu.querySelector("button[aria-controls]");
  const panel = menu.querySelector("[id$='MenuPanel']") || menu.querySelector(":scope > div");

  const closeMenu = () => {
    if (details) {
      details.open = false;
    } else if (panel) {
      panel.hidden = true;
      if (button) button.setAttribute("aria-expanded", "false");
    }
  };

  if (button && panel && !details) {
    button.addEventListener("click", () => {
      const willOpen = panel.hidden;
      panel.hidden = !willOpen;
      button.setAttribute("aria-expanded", String(willOpen));
    });
  }

  document.addEventListener("click", e => {
    if (!menu.contains(e.target)) closeMenu();
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") closeMenu();
  });

  menu.querySelectorAll("a").forEach(link => {
    link.addEventListener("click", closeMenu);
  });
}

document.addEventListener("DOMContentLoaded", bindHeaderMenu);

function isValidStudentRecord(student) {
  if (student?.isGuest) return false;
  const id = String(student?.id || "").trim();
  const name = String(student?.name || "").trim();
  const grade = String(student?.grade || "").trim();
  return Boolean(id && name) && id !== "編號" && name !== "姓名" && grade !== "年級";
}

function ensureStatusBadge() {
  let badge = document.getElementById("statusBadge");
  if (badge) return badge;

  const menuPanel = document.querySelector(".header-menu > div");
  if (!menuPanel) return null;

  badge = document.createElement("span");
  badge.id = "statusBadge";
  badge.className = "px-3 py-1 rounded-full text-xs font-semibold bg-stone-200 text-stone-700";
  badge.textContent = "讀取中...";
  menuPanel.prepend(badge);
  return badge;
}

function setStatusBadge(text, className) {
  const badge = ensureStatusBadge();
  if (!badge) return;
  badge.textContent = text;
  if (className) badge.className = className;
}

function setText(id, text) {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = text;
}

function normalizeHistoryData(data) {
  const candidates = [data?.logs, data?.history, data?.allLogs, data?.todayLogs];
  const logs = candidates.find(value => Array.isArray(value) && value.length > 0) || [];
  return {
    ...data,
    logs: Array.isArray(logs) ? logs : []
  };
}

/**
 * 依據目標出席日自動推算所屬學年度（9月～隔年8月）的所有週日日期清單
 */
function getAcademicSundays(refDateStr) {
  let baseYear = new Date().getFullYear();
  let baseMonth = new Date().getMonth() + 1;

  if (refDateStr) {
    const m = String(refDateStr).match(/(\d{4})[\/\-](\d{1,2})/);
    if (m) {
      baseYear = Number(m[1]);
      baseMonth = Number(m[2]);
    }
  }

  // 台灣學年度：9 月起算至隔年 8 月底
  const startYear = baseMonth >= 9 ? baseYear : baseYear - 1;
  const startDate = new Date(startYear, 8, 1); // 9月1日
  const endDate = new Date(startYear + 1, 7, 31); // 隔年8月31日

  // 找到 9/1 當天或之後的第一個週日
  const firstSunday = new Date(startDate);
  const diff = (7 - firstSunday.getDay()) % 7;
  firstSunday.setDate(firstSunday.getDate() + diff);

  const sundays = [];
  const cursor = new Date(firstSunday);
  while (cursor <= endDate) {
    const y = cursor.getFullYear();
    const mm = String(cursor.getMonth() + 1).padStart(2, "0");
    const dd = String(cursor.getDate()).padStart(2, "0");
    sundays.push({
      full: `${y}/${mm}/${dd}`,
      monthLabel: `${cursor.getMonth() + 1}月`,
      shortLabel: `${cursor.getMonth() + 1}/${cursor.getDate()}`
    });
    cursor.setDate(cursor.getDate() + 7);
  }
  return {
    academicYear: startYear - 1911,
    sundays
  };
}

/**
 * 從 Apps Script 讀取全學年度歷史資料（含學生名單與所有 B.出席時間表 紀錄）
 */
async function fetchHistoryData(forceRefresh = false) {
  const apiUrl = localStorage.getItem(SHARED_STORAGE.API_URL);
  const apiPin = localStorage.getItem(SHARED_STORAGE.API_PIN) || "1150";
  if (!apiUrl) {
    throw new Error("尚未設定 API 連線網址，請點擊右上角「⚙️ 連線設定」");
  }

  if (!forceRefresh) {
    try {
      const cached = JSON.parse(localStorage.getItem(SHARED_STORAGE.HISTORY_CACHE) || "null");
      if (cached && cached.timestamp && (Date.now() - cached.timestamp < 180000)) {
        return normalizeHistoryData(cached.data);
      }
    } catch (e) {}
  }

  const url = `${apiUrl}?action=history&pin=${encodeURIComponent(apiPin)}&t=${Date.now()}`;
  const res = await fetch(url, { method: "GET", redirect: "follow" });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(data.error || "API 讀取失敗");
  }

  try {
    localStorage.setItem(SHARED_STORAGE.HISTORY_CACHE, JSON.stringify({
      timestamp: Date.now(),
      data
    }));
  } catch (e) {}

  return normalizeHistoryData(data);
}

function sortGradesList(grades) {
  return [...grades].sort((a, b) => {
    const ai = GRADE_ORDER.indexOf(a);
    const bi = GRADE_ORDER.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    return a.localeCompare(b, "zh-Hant");
  });
}

function bindSharedSettingsModal(onSavedCallback) {
  const modal = document.getElementById("settingsModal");
  if (!modal) return;

  const openBtn = document.getElementById("openSettingsBtn");
  const closeBtn = document.getElementById("closeSettingsBtn");
  const cancelBtn = document.getElementById("cancelSettingsBtn");
  const saveBtn = document.getElementById("saveSettingsBtn");

  if (openBtn) {
    openBtn.addEventListener("click", () => {
      document.getElementById("apiUrlInput").value = localStorage.getItem(SHARED_STORAGE.API_URL) || "";
      document.getElementById("apiPinInput").value = localStorage.getItem(SHARED_STORAGE.API_PIN) || "1150";
      modal.classList.remove("hidden");
    });
  }

  const closeFn = () => modal.classList.add("hidden");
  if (closeBtn) closeBtn.addEventListener("click", closeFn);
  if (cancelBtn) cancelBtn.addEventListener("click", closeFn);

  if (saveBtn) {
    saveBtn.addEventListener("click", () => {
      const url = document.getElementById("apiUrlInput").value.trim();
      const pin = document.getElementById("apiPinInput").value.trim() || "1150";
      if (!url) {
        alert("請輸入 Apps Script 部署的 /exec 網址");
        return;
      }
      localStorage.setItem(SHARED_STORAGE.API_URL, url);
      localStorage.setItem(SHARED_STORAGE.API_PIN, pin);
      localStorage.removeItem(SHARED_STORAGE.HISTORY_CACHE);
      closeFn();
      if (typeof onSavedCallback === "function") onSavedCallback();
    });
  }
}
