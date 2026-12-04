// ============================================================================
// Our Reading v2.0 - 달빛루아 & 별빛리아 독서 포트폴리오 메인 프론트엔드 로직
// 지원 기능:
//   1. 4자리 PIN 잠금 (엄마: 0000 전체관리 / 루아: 1111 / 리아: 2222) + 쿠키/로컬스토리지 기억
//   2. 상단 [달빛루아 | 별빛리아 | 함께 기록] 스위처 & 당일/과거 기준 날짜 지정 연속 스캔
//   3. 0.1초 논스톱 바코드 스캔 큐 (Google Books / Open Library / 국내 도서 API 외부 조회 우선)
//   4. 세트책 ISBN 중복 허용 ("시리즈의 다른 권으로 추가 등록할까요?" 안내)
//   5. 책별 아이 반응 태그 (😍 대박책 등) + 자유 메모 + [AR BookFinder / Lexile 바로가기]
//   6. 읽은 책 상세 모달 하단 [이 시리즈 전체 보기: 읽은 책 ✅ vs 안 읽은 책 ⬜ + 외부 시리즈 탐색]
//   7. 흘려듣기 내장 610선 + 신작 애니메이션/영화 외부 DB 조회를 통한 레벨·러닝타임 자동 추천 & [+1분][+5분][+15분][+1시간]
//   8. 학년도(3월 1일 ~ 익년 2월 말일) 기준 월별·분기별 통계, AR 분포, Word Count(완독일 기준), 연간 학습노트
//   9. 로컬 서버 API + Supabase 무료 클라우드 DB 양방향 호환 및 8,449건 원클릭 클라우드 업로드
// ============================================================================

const STATE = {
  role: "parent", // 'parent' | 'rua' | 'ria'
  activeChild: "rua", // 'rua' | 'ria' | 'both'
  activeDate: getTodayStr(),
  schoolYear: 2026, // 2026학년도 = 2026.03.01 ~ 2027.02.28
  studyJournalMonth: getTodayStr().slice(0, 7),
  studyNoteView: "total",
  activeTab: "record",
  recordMode: "ko", // 'ko' | 'en' | 'intensive' | 'extensive'
  statsCategory: "en", // 'en' | 'ko' | 'intensive' | 'extensive' | 'quarter' | 'studynote'
  statsMetric: "pages", // 'pages' (쪽수) | 'books' (권수)
  historyFilter: "all",
  historyLimit: 50,
  libraryLimit: 50,
  selectedLibraryIds: new Set(),

  settings: {
    parent_pin: "0000",
    rua_pin: "1111",
    ria_pin: "2222",
    rua_level: "발전1",
    ria_level: "Pre-A1",
    aladin_ttb_key: "",
    kakao_rest_key: "",
    google_books_key: "",
    supabase_url: "",
    supabase_anon_key: "",
    study_note_history: "{}"
  },
  books: [],
  reading_logs: [],
  listening_logs: [],
  daily_study_logs: [],
  daily_study_notes: [],
  media_catalog: [],
  study_note_history: {},

  scanQueue: [], // 논스톱 바코드 스캔 대기열 카드
  extSelectedJd: "JD3",
  extSelectedAr: 2.2,
  extSelectedGrade: "All",

  hasLocalBackend: false,
  html5QrCode: null,
  cameraScanning: false,
  coverOcrFallbackActive: false,
  coverOcrFallbackAttempts: 0,
  coverOcrFallbackTimer: null,
  coverOcrFallbackRunning: false,
  coverOcrFallbackIsbn: "",
  coverOcrOnly: false,
  coverOcrWorker: null,
  coverOcrWorkerPromise: null,
  lastScannedCode: "",
  lastScannedTime: 0
};

const J_TO_AR_DEFAULT = {
  "J-": 0.3, "J0": 0.4, "J1": 0.6, "J2": 1.4, "J3": 2.3,
  "J4": 3.1, "J5": 3.8, "J6": 4.5, "J7": 5.3, "J8": 6.2, "J9": 7.2, "J10": 8.5
};

const JD_TO_AR_DEFAULT = {
  "JD1": 0.7, "JD2": 1.3, "JD3": 2.2, "JD4": 3.0, "JD5": 3.8,
  "JD6": 4.6, "JD7": 5.5, "JD8": 6.5, "JD9": 7.5
};

// Historical monthly PDFs contain totals through 2026-11-24. New daily entries after this date are added to that baseline.
const HISTORICAL_TIME_CUTOFF = "2026-11-24";
// The dedicated 2026 intensive/extensive listening portfolio PDF contains monthly stage totals
// that are absent from the exported item list. Keep these as monthly aggregates (not fake individual logs).
const HISTORICAL_EXTENSIVE_STAGE_MINUTES = {
  "2026-03": { JD5: 1540, JD4: 85, JD3: 1035 },
  "2026-04": { JD5: 420, JD4: 120, JD3: 1314 },
  "2026-05": { JD7: 120, JD5: 930, JD3: 1568 },
  "2026-06": { JD5: 1200, JD4: 90, JD3: 540, JD2: 120 },
  "2026-07": { JD4: 2850, JD2: 40 },
  "2026-08": { JD5: 150, JD4: 2520, JD3: 60, JD2: 240 },
  "2026-09": { JD5: 420, JD4: 480, JD2: 1050 },
  "2026-10": { JD5: 90, JD3: 1958, JD2: 60 },
  "2026-11": { JD5: 100, JD3: 656, JD2: 60 }
};
const DAILY_STUDY_CATEGORIES = {
  ko_reading: "📗 한글책 읽기",
  en_reading: "📘 영어책 읽기",
  math: "🔢 수학",
  korean: "✏️ 국어",
  other: "📚 기타 학습"
};

function getTodayStr(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function getSchoolYearForDate(dateStr) {
  if (!dateStr || dateStr.length < 7) return 2026;
  const y = parseInt(dateStr.slice(0, 4), 10);
  const m = parseInt(dateStr.slice(5, 7), 10);
  return m >= 3 ? y : y - 1;
}

function getSchoolYearMonths(sy) {
  const y = parseInt(sy, 10);
  return [
    `${y}-03`, `${y}-04`, `${y}-05`, `${y}-06`, `${y}-07`, `${y}-08`,
    `${y}-09`, `${y}-10`, `${y}-11`, `${y}-12`, `${y + 1}-01`, `${y + 1}-02`
  ];
}

function formatMinutes(totalMin) {
  const m = Math.round(Number(totalMin) || 0);
  if (m <= 0) return "-";
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h > 0 && rem > 0) return `${h}h ${rem}m`;
  if (h > 0) return `${h}h`;
  return `${rem}m`;
}

function formatNumber(n) {
  return (Number(n) || 0).toLocaleString("ko-KR");
}

function showToast(msg) {
  const box = document.getElementById("toast-box");
  box.textContent = msg;
  box.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => box.classList.add("hidden"), 2800);
}

function arToJStage(ar) {
  const v = parseFloat(ar);
  if (isNaN(v) || v <= 0) return "J1";
  if (v < 1.0) return "J1";
  if (v < 1.8) return "J2";
  if (v < 2.6) return "J3";
  if (v < 3.4) return "J4";
  if (v < 4.2) return "J5";
  if (v < 5.0) return "J6";
  if (v < 5.8) return "J7";
  if (v < 6.8) return "J8";
  if (v < 7.8) return "J9";
  return "J10";
}

// 공용 AR 지수 구간 (학년 및 잠수네 단계 표기 없이 AR 수치만 표시)
const AR_LEVEL_BUCKETS = [
  { minAr: 6.0, maxAr: 99, bucketLabel: "AR 6.0+" },
  { minAr: 5.0, maxAr: 5.99, bucketLabel: "AR 5.0~5.9" },
  { minAr: 4.0, maxAr: 4.99, bucketLabel: "AR 4.0~4.9" },
  { minAr: 3.0, maxAr: 3.99, bucketLabel: "AR 3.0~3.9" },
  { minAr: 2.0, maxAr: 2.99, bucketLabel: "AR 2.0~2.9" },
  { minAr: 1.0, maxAr: 1.99, bucketLabel: "AR 1.0~1.9" },
  { minAr: 0.0, maxAr: 0.99, bucketLabel: "AR 0.1~0.9" }
];

function getArBucketLabel(ar, jStage) {
  let v = parseFloat(ar);
  if (isNaN(v) && jStage) {
    if (J_TO_AR_DEFAULT[jStage]) v = J_TO_AR_DEFAULT[jStage];
    else if (JD_TO_AR_DEFAULT[jStage]) v = JD_TO_AR_DEFAULT[jStage];
  }
  if (isNaN(v)) v = 1.4;
  for (const b of AR_LEVEL_BUCKETS) {
    if (v >= b.minAr && v <= b.maxAr) return b.bucketLabel;
  }
  return "AR 0.1~0.9";
}

function getShortIntegratedBadge(ar, jStage) {
  const v = parseFloat(ar) || J_TO_AR_DEFAULT[jStage] || JD_TO_AR_DEFAULT[jStage] || 1.4;
  return `AR ${Number(v).toFixed(1)}`;
}

function getKoreanLevelLabel(jStage, pages) {
  const map = {
    "JK-": "0단계 (유아 보드북)",
    "JK1": "1단계 (짧은 그림책)",
    "JK2": "2단계 (일반 그림책)",
    "JK3": "3단계 (글밥 많은 그림책)",
    "JK4": "4단계 (초등 저학년 동화)",
    "JK5": "5단계 (초등 중학년 문고)",
    "JK6": "6단계 (초등 고학년 장편)",
    "JK7": "7단계+ (청소년/교양)"
  };
  return map[jStage] || jStage || "3단계 (그림책)";
}

// ============================================================================
// 1. 초기 데이터 부트스트랩 (로컬 서버 -> Supabase 클라우드 -> seed_data.json 자동 폴백)
// ============================================================================
window.addEventListener("DOMContentLoaded", async () => {
  document.getElementById("active-date-input").value = STATE.activeDate;
  STATE.schoolYear = getSchoolYearForDate(STATE.activeDate);
  document.getElementById("school-year-select").value = String(STATE.schoolYear);

  // 바코드 검색창 타이핑 시 내 도서관 참고 정보 표시 (외부 도서 API 조회가 기본)
  const searchInput = document.getElementById("barcode-search-input");
  searchInput.addEventListener("input", (e) => {
    onInstantBookInput(e.target.value);
  });

  await bootstrapData();
  initPinAuth();
  initViewMode();
  STATE.statsMetric = localStorage.getItem("our_reading_stats_metric") === "books" ? "books" : "pages";
  STATE.studyNoteView = localStorage.getItem("our_reading_study_note_view") === "average" ? "average" : "total";
  refreshAllViews();
});

function initViewMode() {
  const savedMode = localStorage.getItem("our_reading_view_mode");
  if (savedMode === "mobile") {
    document.body.classList.add("mobile-view-frame");
  }
  updateViewModeButton();
}

function toggleViewMode() {
  const isMobileFrame = document.body.classList.toggle("mobile-view-frame");
  localStorage.setItem("our_reading_view_mode", isMobileFrame ? "mobile" : "pc");
  updateViewModeButton();
  refreshAllViews();
  showToast(isMobileFrame ? "📱 아이폰(모바일) 한눈에 보기 화면으로 전환되었습니다." : "💻 PC 와이드 화면으로 전환되었습니다.");
}

function updateViewModeButton() {
  const btn = document.getElementById("view-mode-toggle-btn");
  if (!btn) return;
  const isMobileFrame = document.body.classList.contains("mobile-view-frame");
  btn.textContent = isMobileFrame ? "💻 PC뷰로 전환" : "📱 아이폰뷰로 보기";
  btn.className = isMobileFrame
    ? "text-[10px] px-2 py-0.5 rounded-full bg-indigo-600 text-white font-extrabold shadow-sm transition"
    : "text-[10px] px-2 py-0.5 rounded-full bg-slate-900 text-white font-extrabold shadow-sm hover:bg-indigo-600 transition";
}

function shiftActiveMonth(deltaMonths) {
  const parts = STATE.activeDate.split("-").map(Number);
  const d = new Date(parts[0], parts[1] - 1 + deltaMonths, 1);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const today = getTodayStr();
  STATE.activeDate = `${yyyy}-${mm}` === today.slice(0, 7) ? today : `${yyyy}-${mm}-01`;
  document.getElementById("active-date-input").value = STATE.activeDate;
  STATE.schoolYear = getSchoolYearForDate(STATE.activeDate);
  document.getElementById("school-year-select").value = String(STATE.schoolYear);
  updateQuickDateButtons();
  refreshAllViews();
}

async function bootstrapData() {
  // Check saved cloud config in localStorage first
  const savedSupaUrl = localStorage.getItem("our_reading_supabase_url") || "";
  const savedSupaKey = localStorage.getItem("our_reading_supabase_key") || "";

  // 1) Try local Python server (/api/bootstrap)
  try {
    const res = await fetch("/api/bootstrap");
    if (res.ok) {
      const data = await res.json();
      if (data.ok) {
        STATE.hasLocalBackend = true;
        STATE.settings = { ...STATE.settings, ...(data.settings || {}) };
        STATE.books = data.books || [];
        STATE.reading_logs = data.reading_logs || [];
        STATE.listening_logs = data.listening_logs || [];
        STATE.daily_study_logs = data.daily_study_logs || [];
        STATE.daily_study_notes = data.daily_study_notes || [];
        STATE.media_catalog = data.media_catalog || [];
        try {
          STATE.study_note_history = JSON.parse(STATE.settings.study_note_history || "{}");
        } catch (e) {
          STATE.study_note_history = {};
        }
      }
    }
  } catch (e) {
    STATE.hasLocalBackend = false;
  }

  // 2) If no local backend (e.g. GitHub Pages), load optional seed_data.json + localStorage / Supabase
  if (!STATE.hasLocalBackend) {
    try {
      const res = await fetch(new URL("seed_data.json", document.baseURI));
      if (res.ok) {
        const seed = await res.json();
        STATE.books = seed.books || [];
        STATE.reading_logs = seed.reading_logs || [];
        STATE.listening_logs = seed.listening_logs || [];
        STATE.daily_study_logs = seed.daily_study_logs || [];
        STATE.daily_study_notes = seed.daily_study_notes || [];
        STATE.media_catalog = seed.media_catalog || [];
        STATE.study_note_history = seed.study_note_history || {};
      }
    } catch (e) {}

    // Overlay any user-added logs stored in browser localStorage
    const localCustom = localStorage.getItem("our_reading_custom_state");
    if (localCustom) {
      try {
        const parsed = JSON.parse(localCustom);
        if (parsed.books && parsed.books.length >= STATE.books.length) STATE.books = parsed.books;
        if (parsed.reading_logs && parsed.reading_logs.length >= STATE.reading_logs.length) STATE.reading_logs = parsed.reading_logs;
        if (parsed.listening_logs && parsed.listening_logs.length >= STATE.listening_logs.length) STATE.listening_logs = parsed.listening_logs;
        if (parsed.daily_study_logs) STATE.daily_study_logs = parsed.daily_study_logs;
        if (parsed.daily_study_notes) STATE.daily_study_notes = parsed.daily_study_notes;
        if (parsed.settings) STATE.settings = { ...STATE.settings, ...parsed.settings };
      } catch (e) {}
    }
  }

  if (savedSupaUrl) STATE.settings.supabase_url = savedSupaUrl;
  if (savedSupaKey) STATE.settings.supabase_anon_key = savedSupaKey;

  // 3) If Supabase URL & Key are configured, try fetching latest from Supabase REST API
  if (STATE.settings.supabase_url && STATE.settings.supabase_anon_key) {
    await pullFromSupabaseIfAvailable();
  }

  populateSettingsInputs();
}

function persistCustomStateToBrowser() {
  try {
    localStorage.setItem("our_reading_custom_state", JSON.stringify({
      settings: STATE.settings,
      books: STATE.books,
      reading_logs: STATE.reading_logs,
      listening_logs: STATE.listening_logs,
      daily_study_logs: STATE.daily_study_logs,
      daily_study_notes: STATE.daily_study_notes
    }));
  } catch (e) {}
}

// ============================================================================
// 2. 4자리 PIN 잠금 인증 (엄마용 0000 / 루아용 1111 / 리아용 2222)
// ============================================================================
let currentPinBuffer = "";

function initPinAuth() {
  const savedRole = localStorage.getItem("our_reading_role");
  const savedPin = localStorage.getItem("our_reading_pin");
  if (savedRole && savedPin) {
    if (
      (savedRole === "parent" && savedPin === (STATE.settings.parent_pin || "0000")) ||
      (savedRole === "rua" && savedPin === (STATE.settings.rua_pin || "1111")) ||
      (savedRole === "ria" && savedPin === (STATE.settings.ria_pin || "2222"))
    ) {
      applyRole(savedRole);
      return;
    }
  }
  document.getElementById("pin-overlay").classList.remove("hidden");
}

function pressPin(digit) {
  if (currentPinBuffer.length >= 4) return;
  currentPinBuffer += digit;
  updatePinDots();
  if (currentPinBuffer.length === 4) {
    verifyPinCode(currentPinBuffer);
  }
}

function backspacePin() {
  currentPinBuffer = currentPinBuffer.slice(0, -1);
  document.getElementById("pin-error").textContent = "";
  updatePinDots();
}

function clearPin() {
  currentPinBuffer = "";
  document.getElementById("pin-error").textContent = "";
  updatePinDots();
}

function updatePinDots() {
  const dots = document.querySelectorAll("#pin-dots > div");
  dots.forEach((dot, i) => {
    if (i < currentPinBuffer.length) {
      dot.classList.add("bg-indigo-600");
    } else {
      dot.classList.remove("bg-indigo-600");
    }
  });
}

function verifyPinCode(code) {
  const pPin = STATE.settings.parent_pin || "0000";
  const ruaPin = STATE.settings.rua_pin || "1111";
  const riaPin = STATE.settings.ria_pin || "2222";

  if (code === pPin) {
    localStorage.setItem("our_reading_role", "parent");
    localStorage.setItem("our_reading_pin", code);
    applyRole("parent");
    document.getElementById("pin-overlay").classList.add("hidden");
    showToast("🔓 엄마 모드(전체 관리)로 열렸습니다.");
  } else if (code === ruaPin) {
    localStorage.setItem("our_reading_role", "rua");
    localStorage.setItem("our_reading_pin", code);
    applyRole("rua");
    document.getElementById("pin-overlay").classList.add("hidden");
    showToast("🌙 달빛루아 기록 모드로 열렸습니다!");
  } else if (code === riaPin) {
    localStorage.setItem("our_reading_role", "ria");
    localStorage.setItem("our_reading_pin", code);
    applyRole("ria");
    document.getElementById("pin-overlay").classList.add("hidden");
    showToast("⭐ 별빛리아 기록 모드로 열렸습니다!");
  } else {
    document.getElementById("pin-error").textContent = "PIN 번호가 일치하지 않습니다 (기본: 0000)";
    setTimeout(clearPin, 500);
  }
}

function applyRole(role) {
  STATE.role = role;
  const badge = document.getElementById("role-badge");
  const navSettings = document.getElementById("nav-settings");

  if (role === "parent") {
    badge.textContent = "엄마모드 🔓";
    badge.className = "cursor-pointer text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold border border-indigo-200";
    navSettings.classList.remove("hidden");
  } else if (role === "rua") {
    badge.textContent = "🌙 루아모드";
    badge.className = "cursor-pointer text-[10px] px-1.5 py-0.5 rounded-full bg-violet-50 text-violet-700 font-bold border border-violet-200";
    navSettings.classList.add("hidden");
    setChild("rua");
  } else if (role === "ria") {
    badge.textContent = "⭐ 리아모드";
    badge.className = "cursor-pointer text-[10px] px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 font-bold border border-amber-200";
    navSettings.classList.add("hidden");
    setChild("ria");
  }
}

function lockPin() {
  currentPinBuffer = "";
  updatePinDots();
  document.getElementById("pin-error").textContent = "";
  document.getElementById("pin-overlay").classList.remove("hidden");
}

// ============================================================================
// 3. 상단 스위처 (루아 | 리아 | 함께 기록) & 기준 날짜 바 & 탭 전환
// ============================================================================
function setChild(child) {
  if (STATE.role === "rua" && child !== "rua") {
    showToast("루아 모드에서는 루아 기록만 선택됩니다.");
    return;
  }
  if (STATE.role === "ria" && child !== "ria") {
    showToast("리아 모드에서는 리아 기록만 선택됩니다.");
    return;
  }
  STATE.activeChild = child;
  ["rua", "ria", "both"].forEach((c) => {
    const btn = document.getElementById(`child-btn-${c}`);
    if (c === child) {
      btn.className = "px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all bg-indigo-600 text-white shadow";
    } else {
      btn.className = "px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all text-slate-600 hover:text-slate-900";
    }
  });
  refreshAllViews();
}

function setQuickDate(offsetDays) {
  const dt = getTodayStr(offsetDays);
  STATE.activeDate = dt;
  document.getElementById("active-date-input").value = dt;
  updateQuickDateButtons();
  refreshAllViews();
}

function onDateInputChanged(val) {
  if (!val) return;
  STATE.activeDate = val;
  STATE.schoolYear = getSchoolYearForDate(val);
  document.getElementById("school-year-select").value = String(STATE.schoolYear);
  updateQuickDateButtons();
  refreshAllViews();
}

function updateQuickDateButtons() {
  const t0 = getTodayStr(0);
  const t1 = getTodayStr(-1);
  const t2 = getTodayStr(-2);
  const map = { "0": t0, "1": t1, "2": t2 };
  ["0", "1", "2"].forEach((k) => {
    const btn = document.getElementById(`qdate-${k}`);
    if (STATE.activeDate === map[k]) {
      btn.className = "px-2.5 py-1 rounded-lg font-bold bg-indigo-600 text-white shadow-sm";
    } else {
      btn.className = "px-2.5 py-1 rounded-lg font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100";
    }
  });
  const notice = document.getElementById("date-lock-notice");
  if (STATE.activeDate !== t0) {
    notice.classList.remove("hidden");
    notice.textContent = `📌 ${STATE.activeDate} 날짜로 연속 기록 중`;
  } else {
    notice.classList.add("hidden");
  }
}

function onSchoolYearChange(sy) {
  STATE.schoolYear = parseInt(sy, 10);
  if (!getSchoolYearMonths(STATE.schoolYear).includes(STATE.studyJournalMonth)) {
    STATE.studyJournalMonth = getSchoolYearMonths(STATE.schoolYear)[0];
  }
  renderExportRangeOptions();
  refreshAllViews();
}

function switchTab(tab) {
  if (tab === "settings" && STATE.role !== "parent") {
    showToast("설정 메뉴는 엄마 모드(0000)에서만 열 수 있습니다.");
    return;
  }
  STATE.activeTab = tab;
  ["record", "stats", "history", "settings"].forEach((t) => {
    const sec = document.getElementById(`tab-${t}`);
    const nav = document.getElementById(`nav-${t}`);
    if (!sec || !nav) return;
    if (t === tab) {
      sec.classList.remove("hidden");
      nav.className = "py-2.5 flex flex-col items-center justify-center text-indigo-600 font-extrabold";
    } else {
      sec.classList.add("hidden");
      nav.className = "py-2.5 flex flex-col items-center justify-center text-slate-500 font-semibold";
    }
  });
  if (tab !== "record" && STATE.cameraScanning) {
    stopCameraScanner();
  }
  refreshAllViews();
}

function setRecordMode(mode) {
  STATE.recordMode = mode;
  const styles = {
    ko: "bg-emerald-600 text-white shadow",
    en: "bg-blue-600 text-white shadow",
    intensive: "bg-violet-600 text-white shadow",
    extensive: "bg-amber-500 text-white shadow"
  };
  ["ko", "en", "intensive", "extensive"].forEach((m) => {
    const btn = document.getElementById(`rec-mode-${m}`);
    if (m === mode) {
      btn.className = `py-2.5 px-2 rounded-xl text-xs sm:text-sm font-extrabold transition ${styles[m]}`;
    } else {
      btn.className = "py-2.5 px-2 rounded-xl text-xs sm:text-sm font-extrabold transition text-slate-600 hover:bg-slate-100";
    }
  });

  const bookPanel = document.getElementById("book-record-panel");
  const extPanel = document.getElementById("extensive-record-panel");
  const titleEl = document.getElementById("book-panel-title");

  if (mode === "extensive") {
    bookPanel.classList.add("hidden");
    extPanel.classList.remove("hidden");
  } else {
    extPanel.classList.add("hidden");
    bookPanel.classList.remove("hidden");
    if (mode === "ko") {
      titleEl.innerHTML = "<span>📗 한글책 바코드 스캔 / 초고속 입력</span>";
    } else if (mode === "en") {
      titleEl.innerHTML = "<span>📘 영어책 바코드 스캔 / AR·워카 초고속 입력</span>";
    } else if (mode === "intensive") {
      titleEl.innerHTML = "<span>🎧 집중듣기 도서 바코드 스캔 (+영어책 읽기 동시 기록 가능)</span>";
    }
  }
}

// ============================================================================
// 4. 상단 KPI 요약 & 오늘 기록된 내역 렌더링
// ============================================================================
function getEffectiveChildForStats() {
  return STATE.activeChild === "both" ? "rua" : STATE.activeChild;
}

function refreshAllViews() {
  updateCurrentLevelPill();
  renderKpiBanner();
  renderSelectedDateLogs();
  renderDailyStudyDay();
  if (STATE.activeTab === "stats") renderStatsDashboard();
  if (STATE.activeTab === "history") renderHistoryList(false);
  if (STATE.activeTab === "library") renderLibraryList(false);
}

function updateCurrentLevelPill() {
  const pill = document.getElementById("current-level-pill");
  if (!pill) return;
  const child = getEffectiveChildForStats();
  const ruaLvl = localStorage.getItem("our_reading_rua_level") || STATE.settings.rua_level || "발전1";
  const riaLvl = localStorage.getItem("our_reading_ria_level") || STATE.settings.ria_level || "Pre-A1";

  const lvlInfoMap = {
    "Pre-A1": "입문 Pre-A1↓ (AR 0.1~1.4 · BR~60L)",
    "적응1": "적응1 (AR 1.6~2.1 · ~310L · Pre-A1~A1)",
    "적응2": "적응2 (AR 2.0~2.4 · 300~500L · A1)",
    "발전1": "발전1 (AR 2.5~3.7 · 450~650L · A1~A2)",
    "발전2": "발전2 (AR 3.3~5.0 · 600~800L · A2~B1)",
    "심화1": "심화1 (AR 4.5~6.0 · 750~900L · B1)",
    "심화2": "심화2 (AR 4.5~6.0 · 750~900L · B1)",
    "심화3": "심화3 (AR 5.5~7.4 · 850~1000L · B1+~B2)",
    "고수1": "고수1 (AR 6.7~9.0 · 950~1100L · B1+~B2)",
    "고수2": "고수2 (AR 8.2~12.2 · 1050~1250L · B2+)",
    "고수3": "고수3 (AR 11.0+ · 1200L+ · C1~C2)"
  };

  if (child === "rua") {
    pill.innerHTML = `<span>🏆 루아 현재: <b>${ruaLvl}</b> <span class="hidden sm:inline">(${lvlInfoMap[ruaLvl] || "AR 2.5~3.7"})</span></span><span class="text-[10px] text-amber-700 font-black">통합비교표 ▸</span>`;
  } else {
    pill.innerHTML = `<span>🏆 리아 현재: <b>${riaLvl}</b> <span class="hidden sm:inline">(${lvlInfoMap[riaLvl] || "AR 0.1~1.4"})</span></span><span class="text-[10px] text-amber-700 font-black">통합비교표 ▸</span>`;
  }
}

function openLevelChartModal() {
  const ruaLvl = localStorage.getItem("our_reading_rua_level") || STATE.settings.rua_level || "발전1";
  const riaLvl = localStorage.getItem("our_reading_ria_level") || STATE.settings.ria_level || "Pre-A1";
  document.getElementById("select-rua-level").value = ruaLvl;
  document.getElementById("select-ria-level").value = riaLvl;
  renderInteractiveLevelTable(ruaLvl, riaLvl);
  document.getElementById("level-chart-modal").classList.remove("hidden");
}

function closeLevelChartModal() {
  document.getElementById("level-chart-modal").classList.add("hidden");
}

function saveChildLevel(child, val) {
  if (child === "rua") {
    STATE.settings.rua_level = val;
    localStorage.setItem("our_reading_rua_level", val);
  } else {
    STATE.settings.ria_level = val;
    localStorage.setItem("our_reading_ria_level", val);
  }
  const ruaLvl = localStorage.getItem("our_reading_rua_level") || STATE.settings.rua_level || "발전1";
  const riaLvl = localStorage.getItem("our_reading_ria_level") || STATE.settings.ria_level || "Pre-A1";
  renderInteractiveLevelTable(ruaLvl, riaLvl);
  updateCurrentLevelPill();
  showToast(`🏆 ${child === "rua" ? "달빛루아" : "별빛리아"}의 현재 레벨이 '${val}'(으)로 업데이트되었습니다!`);
}

function renderInteractiveLevelTable(ruaLvl, riaLvl) {
  const rows = [
    { lvl: "고수3", us: "12", kr: "고3", cefr: "C1~C2", lex: "1200L+", ar: "11.0~13.5+", acad: "청담 Master" },
    { lvl: "고수2", us: "10~11", kr: "고2~3", cefr: "B2~B2+", lex: "1050~1250L", ar: "8.2~12.2", acad: "청담 Albatross~Albatross+" },
    { lvl: "고수1", us: "9", kr: "고2", cefr: "B1+~B2", lex: "950~1100L", ar: "6.7~9.0", acad: "청담 Eagle / 아발론 PI" },
    { lvl: "심화3", us: "8", kr: "고1", cefr: "B1+~B2", lex: "850~1000L", ar: "5.5~7.4", acad: "청담 Birdie / 리틀녹지원" },
    { lvl: "심화2", us: "7~8", kr: "고1", cefr: "B1", lex: "750~900L", ar: "4.5~6.0", acad: "청담 Par / 아발론 GA" },
    { lvl: "심화1", us: "7", kr: "고1", cefr: "B1", lex: "750~900L", ar: "4.5~6.0", acad: "청담 Bridge / 아발론 GI" },
    { lvl: "발전2", us: "4~6", kr: "중3", cefr: "A2~B1", lex: "600~800L", ar: "3.3~5.0", acad: "청담 Giga~Tera / Junior Master 1~2" },
    { lvl: "발전1", us: "4~5", kr: "중2", cefr: "A1~A2", lex: "450~650L", ar: "2.5~3.7", acad: "청담 EC4~Mega / 에이프릴 Sapling 1~2" },
    { lvl: "적응2", us: "2~3", kr: "초등~중1", cefr: "A1", lex: "300~500L", ar: "1.8~2.7", acad: "청담 EC2~EC3 / 에이프릴 Sprout 2~3" },
    { lvl: "적응1", us: "1~2", kr: "중1", cefr: "Pre-A1~A1", lex: "220~500L (BR90~310L)", ar: "1.6~2.7", acad: "청담 EC1 / 에이프릴 Seed 1~Sprout 1" },
    { lvl: "Pre-A1", us: "K(7세)", kr: "-", cefr: "Pre-A1 ↓", lex: "BR345L~60L", ar: "0.1~1.5", acad: "에이프릴 Rookie ~ Seedbed" }
  ];

  const tbl = document.getElementById("interactive-level-table");
  if (!tbl) return;
  tbl.innerHTML = `
    <thead>
      <tr>
        <th>잠수네 레벨</th>
        <th>AR 환산</th>
        <th>Lexile (공식)</th>
        <th>CEFR</th>
        <th>미국학년 (한국교과서)</th>
        <th>청담 / 에이프릴 / 아발론 대응</th>
        <th>우리 아이 위치</th>
      </tr>
    </thead>
    <tbody>
      ${rows.map((r) => {
        const isRua = r.lvl === ruaLvl;
        const isRia = r.lvl === riaLvl;
        const rowHighlight = isRua
          ? "bg-indigo-100/90 font-extrabold border-2 border-indigo-500"
          : (isRia ? "bg-amber-100/90 font-extrabold border-2 border-amber-500" : "");
        return `
          <tr class="${rowHighlight}">
            <td class="font-black text-slate-900">${r.lvl === "Pre-A1" ? "입문 (Pre-A1↓)" : r.lvl}</td>
            <td class="font-black text-blue-700">AR ${r.ar}</td>
            <td>${r.lex}</td>
            <td><span class="px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-bold text-[11px]">${r.cefr}</span></td>
            <td>미국 ${r.us} (${r.kr})</td>
            <td class="text-left">${r.acad}</td>
            <td>
              ${isRua ? `<span class="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[11px] font-black">🌙 달빛루아 현재</span>` : ""}
              ${isRia ? `<span class="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[11px] font-black">⭐ 별빛리아 현재</span>` : ""}
            </td>
          </tr>
        `;
      }).join("")}
    </tbody>
  `;
}

function renderKpiBanner() {
  const child = getEffectiveChildForStats();
  const curMonth = STATE.activeDate.slice(0, 7);
  const yearNum = curMonth.slice(0, 4);
  const monthNum = parseInt(curMonth.slice(5, 7), 10);

  const monthTitleEl = document.getElementById("kpi-current-month-title");
  if (monthTitleEl) monthTitleEl.textContent = `📅 ${yearNum}년 ${monthNum}월 요약`;

  for (let i = 1; i <= 4; i++) {
    const lbl = document.getElementById(`kpi-month-label-${i}`);
    if (lbl) lbl.textContent = `${monthNum}월`;
  }

  let koMonthBooks = 0, koMonthPages = 0;
  let enMonthBooks = 0, enMonthPages = 0;
  const activeDatesSet = new Set();

  for (const r of STATE.reading_logs) {
    if (r.child !== child) continue;
    const ym = (r.read_date || "").slice(0, 7);
    if (ym !== curMonth) continue;
    activeDatesSet.add(r.read_date);
    const rep = Number(r.repeat_count) || 1;
    const pages = (Number(r.pages_read) || 0) * rep;
    if (r.language === "ko") {
      koMonthBooks += rep;
      koMonthPages += pages;
    } else {
      enMonthBooks += rep;
      enMonthPages += pages;
    }
  }

  let intMonthMin = 0, extMonthMin = 0;
  for (const l of STATE.listening_logs) {
    if (l.child !== child) continue;
    const ym = (l.logged_date || "").slice(0, 7);
    if (ym !== curMonth) continue;
    activeDatesSet.add(l.logged_date);
    const mins = Number(l.total_minutes) || Number(l.duration_minutes) || 0;
    if (l.mode === "intensive") intMonthMin += mins;
    else extMonthMin += mins;
  }

  // Monthly PDF reports include totals through 2026-11-24. Add only newer daily entries to avoid double counting.
  const histNote = (((STATE.study_note_history || {})[child] || {})[String(STATE.schoolYear)] || {}).months?.[curMonth];
  const hasHistoricalMonth = Boolean(histNote && Object.keys(histNote).length);
  const dailyRows = STATE.daily_study_logs.filter((x) => x.child === child && x.study_date.slice(0, 7) === curMonth);
  const newDailyRows = dailyRows.filter((x) => !hasHistoricalMonth || x.study_date > HISTORICAL_TIME_CUTOFF);
  const addedMinutes = (category) => newDailyRows
    .filter((x) => x.category === category)
    .reduce((sum, x) => sum + (Number(x.minutes) || 0), 0);
  const listenMinutes = (mode, afterCutoff) => STATE.listening_logs
    .filter((l) => l.child === child && l.mode === mode && (l.logged_date || "").slice(0, 7) === curMonth &&
      (hasHistoricalMonth ? ((l.logged_date > HISTORICAL_TIME_CUTOFF) === afterCutoff) : true))
    .reduce((sum, l) => sum + (Number(l.total_minutes) || Number(l.duration_minutes) || 0), 0);
  if (hasHistoricalMonth) {
    const oldInt = listenMinutes("intensive", false);
    const oldExt = listenMinutes("extensive", false);
    const newInt = listenMinutes("intensive", true);
    const newExt = listenMinutes("extensive", true);
    intMonthMin = Math.max(Number(histNote.int_min || 0), oldInt) + newInt;
    extMonthMin = Math.max(Number(histNote.ext_min || 0), oldExt) + newExt;
  }

  const newActivityDates = new Set([
    ...activeDatesSet,
    ...newDailyRows.map((x) => x.study_date)
  ].filter((d) => !hasHistoricalMonth || d > HISTORICAL_TIME_CUTOFF));
  const recordDays = (Number(histNote?.days || 0)) + newActivityDates.size;
  const enReadMin = Number(histNote?.en_read_min || 0) + addedMinutes("en_reading");
  const koReadMin = Number(histNote?.ko_read_min || 0) + addedMinutes("ko_reading");
  const mathMin = Number(histNote?.math_min || 0) + addedMinutes("math");
  const korMin = Number(histNote?.kor_min || 0) + addedMinutes("korean");
  const etcMin = Number(histNote?.etc_min || 0) + addedMinutes("other");
  const divisorDays = Math.max(1, recordDays);

  const intDailyAvg = Math.round(intMonthMin / divisorDays);
  const extDailyAvg = Math.round(extMonthMin / divisorDays);
  const engSubTotalMin = extMonthMin + intMonthMin + enReadMin + etcMin;
  const engSubDailyAvg = Math.round(engSubTotalMin / divisorDays);

  document.getElementById("kpi-ko-main").innerHTML = `${formatNumber(koMonthBooks)}권 <span class="text-xs sm:text-sm font-bold text-slate-500">(${formatNumber(koMonthPages)}쪽)</span>`;
  document.getElementById("kpi-en-main").innerHTML = `${formatNumber(enMonthBooks)}권 <span class="text-xs sm:text-sm font-bold text-slate-500">(${formatNumber(enMonthPages)}쪽)</span>`;
  document.getElementById("kpi-int-main").innerHTML = `일평균 ${formatMinutes(intDailyAvg)} <span class="text-xs sm:text-sm font-bold text-slate-500">(${formatMinutes(intMonthMin)})</span>`;
  document.getElementById("kpi-ext-main").innerHTML = `일평균 ${formatMinutes(extDailyAvg)} <span class="text-xs sm:text-sm font-bold text-slate-500">(${formatMinutes(extMonthMin)})</span>`;

  const ratioVal = koMonthPages > 0 ? (enMonthPages / koMonthPages).toFixed(1) : "0.0";
  document.getElementById("kpi-ratio").textContent = `한:영 1 : ${ratioVal}`;
  document.getElementById("kpi-eng-subtotal").innerHTML = `일평균 ${formatMinutes(engSubDailyAvg)} <span class="text-xs font-bold opacity-85">(${formatMinutes(engSubTotalMin)})</span>`;
}

function renderSelectedDateLogs() {
  const dt = STATE.activeDate;
  document.getElementById("selected-date-label").textContent = dt === getTodayStr() ? `오늘 (${dt})` : `기준일 (${dt})`;

  const rLogs = STATE.reading_logs.filter((r) => (STATE.activeChild === "both" || r.child === STATE.activeChild) && r.read_date === dt);
  const lLogs = STATE.listening_logs.filter((l) => (STATE.activeChild === "both" || l.child === STATE.activeChild) && l.logged_date === dt);
  const total = rLogs.length + lLogs.length;
  document.getElementById("selected-date-count").textContent = String(total);

  const box = document.getElementById("today-logs-list");
  if (total === 0) {
    box.innerHTML = `<div class="text-xs text-slate-400 py-6 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
      이 날짜(${dt})에 기록된 내역이 아직 없습니다. 위에서 바코드를 찍거나 제목을 검색해 기록해 보세요!
    </div>`;
    return;
  }

  let html = "";
  for (const r of rLogs) {
    const childBadge = r.child === "rua" ? "🌙 루아" : "⭐ 리아";
    const langBadge = r.language === "ko"
      ? `<span class="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-extrabold text-[11px]">📗 한글책 ${getKoreanLevelLabel(r.j_stage)}</span>`
      : `<span class="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-extrabold text-[11px]">📘 ${getShortIntegratedBadge(r.ar_level, r.j_stage)}</span>`;
    html += `
      <div onclick="openBookDetailModal(${r.book_id}, ${r.id})" class="cursor-pointer p-3 rounded-2xl border border-slate-200 hover:border-indigo-400 bg-slate-50/60 flex items-center justify-between gap-2 transition">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-[11px] font-bold text-slate-500">${childBadge}</span>
            ${langBadge}
            ${r.series_name ? `<span class="text-[11px] text-indigo-600 font-semibold">[${escapeHtml(r.series_name)}]</span>` : ""}
            ${r.reaction_tag ? `<span class="text-[11px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-bold">${escapeHtml(r.reaction_tag)}</span>` : ""}
          </div>
          <div class="text-sm font-extrabold text-slate-900 truncate mt-0.5">${escapeHtml(r.title)}</div>
          ${r.memo ? `<div class="text-xs text-indigo-700 font-semibold mt-0.5">💬 ${escapeHtml(r.memo)}</div>` : ""}
        </div>
        <div class="text-right shrink-0">
          <div class="text-xs font-black text-slate-800">${r.pages_read}쪽 ${r.repeat_count > 1 ? `× ${r.repeat_count}회` : ""}</div>
          <div class="text-[10px] text-emerald-600 font-bold">${r.status === "finished" ? "완독 ✓" : "읽는중"}</div>
        </div>
      </div>
    `;
  }

  for (const l of lLogs) {
    const childBadge = l.child === "rua" ? "🌙 루아" : "⭐ 리아";
    const modeBadge = l.mode === "intensive"
      ? `<span class="px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 font-extrabold text-[11px]">🎧 집중듣기 ${getShortIntegratedBadge(l.ar_level, l.j_stage)}</span>`
      : `<span class="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-extrabold text-[11px]">📺 흘려듣기 ${getShortIntegratedBadge(l.ar_level, l.j_stage)}</span>`;
    html += `
      <div class="p-3 rounded-2xl border border-slate-200 bg-white flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-[11px] font-bold text-slate-500">${childBadge}</span>
            ${modeBadge}
          </div>
          <div class="text-sm font-extrabold text-slate-900 truncate mt-0.5">${escapeHtml(l.title)}</div>
          ${l.memo ? `<div class="text-xs text-amber-700 font-semibold mt-0.5">💬 ${escapeHtml(l.memo)}</div>` : ""}
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span class="text-xs font-black text-slate-900">${formatMinutes(l.total_minutes || l.duration_minutes)}</span>
          ${STATE.role === "parent" ? `<button onclick="deleteListeningLog(${l.id})" class="text-xs text-rose-500 hover:text-rose-700 px-1.5 py-0.5">삭제</button>` : ""}
        </div>
      </div>
    `;
  }

  box.innerHTML = html;
}

function onDailyStudyCategoryChange() {
  const category = document.getElementById("daily-study-category").value;
  const date = STATE.activeDate;
  const entry = STATE.daily_study_logs.find((x) =>
    x.study_date === date && x.category === category && x.child === getEffectiveChildForStats()
  );
  document.getElementById("daily-study-minutes").value = entry ? entry.minutes : 0;
}

function getDailyStudyMinutes(child, studyDate, category) {
  return STATE.daily_study_logs
    .filter((x) => x.child === child && x.study_date === studyDate && x.category === category)
    .reduce((sum, x) => sum + (Number(x.minutes) || 0), 0);
}

function addDailyStudyMinutes(delta) {
  const input = document.getElementById("daily-study-minutes");
  input.value = Math.max(0, (parseInt(input.value, 10) || 0) + delta);
}

function renderDailyStudyDay() {
  const dateLabel = document.getElementById("daily-study-date-label");
  const summary = document.getElementById("daily-study-day-summary");
  if (!dateLabel || !summary) return;
  dateLabel.textContent = STATE.activeDate === getTodayStr() ? `오늘 (${STATE.activeDate})` : STATE.activeDate;
  const noteDateLabel = document.getElementById("daily-note-date-label");
  if (noteDateLabel) noteDateLabel.textContent = STATE.activeDate === getTodayStr() ? "오늘" : STATE.activeDate;

  const children = STATE.activeChild === "both" ? ["rua", "ria"] : [STATE.activeChild];
  const entries = STATE.daily_study_logs
    .filter((x) => children.includes(x.child) && x.study_date === STATE.activeDate)
    .sort((a, b) => (a.child + a.category).localeCompare(b.child + b.category));

  if (!entries.length) {
    summary.innerHTML = `<div class="px-3 py-3 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-400 text-center">이 날짜에 저장된 하루 학습시간이 없습니다.</div>`;
  } else {
    const byChild = {};
    for (const entry of entries) {
      byChild[entry.child] = (byChild[entry.child] || 0) + Number(entry.minutes || 0);
    }
    const totals = Object.entries(byChild).map(([ch, total]) =>
      `<span class="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-800 font-extrabold">${ch === "rua" ? "🌙 루아" : "⭐ 리아"} 하루 합계 ${formatMinutes(total)}</span>`
    ).join("");
    summary.innerHTML = `
      <div class="flex flex-wrap gap-1.5 mb-1">${totals}</div>
      ${entries.map((entry) => `
        <div class="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
          <div class="text-xs font-bold text-slate-700">${entry.child === "rua" ? "🌙 루아" : "⭐ 리아"} · ${DAILY_STUDY_CATEGORIES[entry.category] || entry.category}</div>
          <div class="flex items-center gap-2">
            <span class="text-xs font-black text-indigo-700">${formatMinutes(entry.minutes)}</span>
            ${STATE.role === "parent" ? `<button onclick="deleteDailyStudyTime(${entry.id})" class="text-[11px] font-bold text-rose-500">삭제</button>` : ""}
          </div>
        </div>
      `).join("")}
    `;
  }

  onDailyStudyCategoryChange();
  renderDailyNoteForActiveSelection();
}

function renderDailyNoteForActiveSelection() {
  const input = document.getElementById("daily-note-input");
  const status = document.getElementById("daily-note-status");
  if (!input || !status) return;
  const children = STATE.activeChild === "both" ? ["rua", "ria"] : [STATE.activeChild];
  const notes = STATE.daily_study_notes.filter((x) => children.includes(x.child) && x.study_date === STATE.activeDate);

  if (STATE.activeChild === "both") {
    const ruaNote = notes.find((x) => x.child === "rua")?.memo || "";
    const riaNote = notes.find((x) => x.child === "ria")?.memo || "";
    input.value = ruaNote === riaNote ? ruaNote : "";
    status.textContent = "함께 기록을 선택하면 저장한 같은 메모가 루아와 리아 양쪽에 저장됩니다.";
  } else {
    input.value = notes.find((x) => x.child === STATE.activeChild)?.memo || "";
    status.textContent = input.value ? "이 날짜의 메모가 저장되어 있습니다. 수정 후 저장할 수 있습니다." : "메모는 선택 사항이며, 비워서 저장하면 기존 메모를 지웁니다.";
  }
}

async function saveDailyNote() {
  const memo = (document.getElementById("daily-note-input").value || "").trim();
  const children = STATE.activeChild === "both" ? ["rua", "ria"] : [STATE.activeChild];
  const previousNotes = STATE.daily_study_notes.filter((x) => children.includes(x.child) && x.study_date === STATE.activeDate);
  let saved = [];

  if (STATE.hasLocalBackend) {
    try {
      const res = await fetch("/api/daily-note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ child: STATE.activeChild, study_date: STATE.activeDate, memo })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "일별 메모 저장 실패");
      saved = data.daily_study_notes || [];
    } catch (error) {
      showToast(`메모를 저장하지 못했습니다: ${error.message}`);
      return;
    }
  } else {
    for (const child of children) {
      const existing = STATE.daily_study_notes.find((x) => x.child === child && x.study_date === STATE.activeDate);
      if (memo) {
        saved.push({
          id: existing?.id || Date.now() + Math.floor(Math.random() * 10000),
          child,
          study_date: STATE.activeDate,
          memo,
          updated_at: new Date().toISOString()
        });
      }
    }
    if (!memo) {
      STATE.daily_study_notes = STATE.daily_study_notes.filter((x) => !(children.includes(x.child) && x.study_date === STATE.activeDate));
    }
  }

  if (!memo) {
    for (const note of previousNotes) deleteDailyStudyNoteFromSupabase(note);
    STATE.daily_study_notes = STATE.daily_study_notes.filter((x) => !(children.includes(x.child) && x.study_date === STATE.activeDate));
  }

  for (const note of saved) {
    const idx = STATE.daily_study_notes.findIndex((x) => x.id === note.id || (x.child === note.child && x.study_date === note.study_date));
    if (idx >= 0) STATE.daily_study_notes[idx] = note;
    else STATE.daily_study_notes.unshift(note);
    syncDailyStudyNoteToSupabase(note);
  }
  persistCustomStateToBrowser();
  renderDailyNoteForActiveSelection();
  if (memo) showToast(`📝 ${STATE.activeDate} 일별 메모를 저장했습니다.`);
  else showToast("📝 일별 메모를 지웠습니다.");
}

async function saveDailyStudyTime() {
  const minutes = Math.max(0, parseInt(document.getElementById("daily-study-minutes").value, 10) || 0);
  const category = document.getElementById("daily-study-category").value;
  if (minutes <= 0) {
    showToast("하루 총시간을 분 단위로 입력해 주세요.");
    return;
  }

  const children = STATE.activeChild === "both" ? ["rua", "ria"] : [STATE.activeChild];
  const saved = [];
  if (STATE.hasLocalBackend) {
    try {
      const res = await fetch("/api/daily-study", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ child: STATE.activeChild, study_date: STATE.activeDate, category, minutes })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "하루 학습시간 저장 실패");
      saved.push(...(data.daily_study_logs || []));
    } catch (error) {
      showToast(`저장하지 못했습니다: ${error.message}`);
      return;
    }
  } else {
    for (const child of children) {
      const old = STATE.daily_study_logs.find((x) => x.child === child && x.study_date === STATE.activeDate && x.category === category);
      saved.push({
        id: old?.id || Date.now() + Math.floor(Math.random() * 10000),
        child,
        study_date: STATE.activeDate,
        category,
        minutes,
        updated_at: new Date().toISOString()
      });
    }
  }

  for (const entry of saved) {
    const idx = STATE.daily_study_logs.findIndex((x) => x.id === entry.id || (x.child === entry.child && x.study_date === entry.study_date && x.category === entry.category));
    if (idx >= 0) STATE.daily_study_logs[idx] = entry;
    else STATE.daily_study_logs.unshift(entry);
    syncDailyStudyToSupabase(entry);
  }
  persistCustomStateToBrowser();
  showToast(`✅ ${DAILY_STUDY_CATEGORIES[category]} 하루 합계 ${formatMinutes(minutes)} 저장`);
  renderDailyStudyDay();
  if (STATE.activeTab === "stats" && STATE.statsCategory === "studynote") renderStatsDashboard();
}

async function deleteDailyStudyTime(id) {
  if (STATE.role !== "parent") return;
  if (STATE.hasLocalBackend) {
    await fetch("/api/daily-study/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id })
    });
  }
  const entry = STATE.daily_study_logs.find((x) => x.id === id);
  STATE.daily_study_logs = STATE.daily_study_logs.filter((x) => x.id !== id);
  if (entry) deleteDailyStudyFromSupabase(entry);
  persistCustomStateToBrowser();
  renderDailyStudyDay();
  if (STATE.activeTab === "stats" && STATE.statsCategory === "studynote") renderStatsDashboard();
  showToast("하루 학습시간 기록을 삭제했습니다.");
}

// ============================================================================
// 5. 초고속 바코드 스캔 (외부 도서 DB 우선, 내 도서관은 선택 가능한 참고 정보)
// ============================================================================
function onInstantBookInput(val) {
  const q = (val || "").trim().toLowerCase();
  const box = document.getElementById("local-instant-matches");
  const listEl = document.getElementById("local-matches-list");

  if (q.length < 2) {
    box.classList.add("hidden");
    return;
  }

  const targetLang = STATE.recordMode === "ko" ? "ko" : (STATE.recordMode === "en" || STATE.recordMode === "intensive" ? "en" : null);
  const matches = [];
  for (const b of STATE.books) {
    if (targetLang && b.language !== targetLang) continue;
    if (
      (b.isbn13 && b.isbn13.includes(q)) ||
      (b.title && b.title.toLowerCase().includes(q)) ||
      (b.series_name && b.series_name.toLowerCase().includes(q)) ||
      (b.author && b.author.toLowerCase().includes(q))
    ) {
      matches.push(b);
      if (matches.length >= 12) break;
    }
  }

  if (matches.length === 0) {
    box.classList.add("hidden");
    return;
  }

  box.classList.remove("hidden");
  listEl.innerHTML = matches.map((b) => {
    const badge = b.language === "ko"
      ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">${getKoreanLevelLabel(b.j_stage).split(" ")[0]}</span>`
      : `<span class="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-bold">AR ${b.ar_level || J_TO_AR_DEFAULT[b.j_stage] || "-"}</span>`;
    return `
      <div class="p-2.5 rounded-xl bg-white border border-slate-200 hover:border-indigo-400 flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1 cursor-pointer" onclick="enqueueExistingBook(${b.id}, false)">
          <div class="flex items-center gap-1">
            ${badge}
            <span class="text-xs font-extrabold text-slate-900 truncate">${escapeHtml(b.title)}</span>
          </div>
          <div class="text-[11px] text-slate-500 truncate">${escapeHtml(b.series_name || b.publisher || "")} · ${b.total_pages || 0}쪽</div>
        </div>
        <button onclick="enqueueExistingBook(${b.id}, true)" class="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-extrabold shrink-0">
          참고 정보 사용
        </button>
      </div>
    `;
  }).join("");
}

function enqueueExistingBook(bookId, instantFinish = false) {
  const book = STATE.books.find((b) => b.id === bookId);
  if (!book) return;
  document.getElementById("local-instant-matches").classList.add("hidden");
  document.getElementById("barcode-search-input").value = "";

  const queueItem = createQueueItemFromBook(book);
  if (instantFinish || document.getElementById("instant-save-toggle").checked) {
    saveQueueItem(queueItem, true);
  } else {
    STATE.scanQueue.unshift(queueItem);
    renderScanQueue();
  }
}

function getRemainingPagesForBook(bookId, totalPages) {
  const child = getEffectiveChildForStats();
  // Check if there is an unfinished ('reading') log for this book
  const readingLogs = STATE.reading_logs.filter((r) => r.child === child && r.book_id === bookId && r.status === "reading");
  if (readingLogs.length === 0) return totalPages || 32;
  const readSoFar = readingLogs.reduce((acc, r) => acc + (Number(r.pages_read) || 0), 0);
  const rem = (totalPages || 0) - readSoFar;
  return rem > 0 ? rem : (totalPages || 32);
}

function createQueueItemFromBook(book) {
  const totalPages = Number(book.total_pages) || 32;
  const remainingPages = getRemainingPagesForBook(book.id, totalPages);
  return {
    qid: "q_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
    loading: false,
    book_id: book.id || null,
    isbn13: book.isbn13 || "",
    title: book.title || "",
    language: book.language || (STATE.recordMode === "ko" ? "ko" : "en"),
    j_stage: book.j_stage || (book.language === "en" ? "J2" : "JK3"),
    ar_level: book.ar_level || (book.language === "en" ? (J_TO_AR_DEFAULT[book.j_stage] || 1.5) : null),
    lexile: book.lexile || "",
    word_count: book.word_count || (book.language === "en" ? 200 : 0),
    total_pages: totalPages,
    pages_read: remainingPages,
    author: book.author || "",
    publisher: book.publisher || "",
    series_name: book.series_name || "",
    category: book.category || "창작/명작",
    cover_url: book.cover_url || "",
    intensive_minutes: STATE.recordMode === "intensive" ? 5 : 0,
    reaction_tag: "",
    memo: ""
  };
}

async function handleBarcodeOrSearch(rawCode, options = {}) {
  const inputEl = document.getElementById("barcode-search-input");
  const query = (rawCode || inputEl.value || "").trim();
  if (!query) return;
  inputEl.value = "";
  document.getElementById("local-instant-matches").classList.add("hidden");

  const cleanIsbn = query.replace(/[-\s]/g, "");
  const isIsbn = /^(978|979|\d{10}|\d{13})$/.test(cleanIsbn) && cleanIsbn.length >= 10;
  const inheritedIsbn = options.isbnOverride || (!isIsbn && STATE.coverOcrOnly ? STATE.coverOcrFallbackIsbn : "");
  if (!isIsbn && STATE.coverOcrOnly && !options.coverOcrSearch) stopCameraScanner();

  // 1) Check if ISBN already exists in our shared library (Rule 3: 세트책 ISBN 중복 허용 안내)
  if (isIsbn) {
    const sameIsbnBooks = STATE.books.filter((b) => b.isbn13 === cleanIsbn);
    if (sameIsbnBooks.length > 0) {
      showDuplicateIsbnBanner(cleanIsbn, sameIsbnBooks);
    }
  }

  // 2) Add non-blocking placeholder card to scan queue immediately (0.1 sec response!)
  const qid = "q_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
  const placeholder = {
    qid,
    loading: true,
    book_id: null,
    isbn13: inheritedIsbn || (isIsbn ? cleanIsbn : ""),
    title: isIsbn ? `바코드 조회 중 (${cleanIsbn})...` : `'${query}' 도서 조회 중...`,
    language: STATE.recordMode === "ko" ? "ko" : "en",
    j_stage: STATE.recordMode === "ko" ? "JK3" : "J2",
    ar_level: STATE.recordMode === "ko" ? null : 1.5,
    lexile: "",
    word_count: STATE.recordMode === "ko" ? 0 : 200,
    total_pages: 32,
    pages_read: 32,
    author: "",
    publisher: "",
    series_name: "",
    category: "창작/명작",
    cover_url: "",
    intensive_minutes: STATE.recordMode === "intensive" ? 5 : 0,
    reaction_tag: "",
    memo: ""
  };
  STATE.scanQueue.unshift(placeholder);
  renderScanQueue();

  // 3) Query external catalog first. Local mode uses Python API; GitHub Pages mode uses Supabase Edge Function.
  try {
    let foundBook = null;
    let externalCandidates = null;
    let catalogRequestSucceeded = false;
    try {
      const params = new URLSearchParams(isIsbn ? { isbn: cleanIsbn } : { q: query });
      const localUrl = `/api/lookup/isbn?${params.toString()}`;
      const cloudUrl = `${(STATE.settings.supabase_url || "").replace(/\/$/, "")}/functions/v1/book-lookup?${params.toString()}`;
      const res = STATE.hasLocalBackend
        ? await fetch(localUrl)
        : (STATE.settings.supabase_url && STATE.settings.supabase_anon_key
          ? await fetch(cloudUrl, { headers: supabaseHeaders(STATE.settings.supabase_anon_key) })
          : null);
      if (!res) throw new Error("클라우드 연결 후 외부 검색을 이용할 수 있습니다.");
      const contentType = res.headers.get("content-type") || "";
      if (res.ok && contentType.includes("application/json")) {
        const data = await res.json();
        catalogRequestSucceeded = data.ok !== false;
        if (data.external_results && data.external_results.length > 0) {
          if (!isIsbn && data.external_results.length > 1) {
            // Partial title searches can match several editions/books. Ask the user to choose instead of guessing.
            externalCandidates = data.external_results;
          } else {
            foundBook = pickBestExternalBook(data.external_results, cleanIsbn);
          }
        }
      }
    } catch (e) {}

    // Static host without the function: fall back to direct browser lookups.
    if (!foundBook && !externalCandidates && !catalogRequestSucceeded) {
      foundBook = await lookupBookDirectlyInBrowser(isIsbn ? cleanIsbn : "", query);
    }

    const idx = STATE.scanQueue.findIndex((item) => item.qid === qid);
    if (idx === -1) return;

    if (externalCandidates) {
      STATE.scanQueue[idx] = {
        ...STATE.scanQueue[idx],
        loading: false,
        metadata_source: "외부 DB 검색 · 결과 선택",
        title: `‘${query}’ 검색 결과에서 책을 선택하세요`,
        external_candidates: externalCandidates
      };
    } else if (foundBook) {
      const merged = {
        ...STATE.scanQueue[idx],
        loading: false,
        metadata_source: foundBook.source || "외부 도서 DB",
        book_id: foundBook.id || null,
        isbn13: inheritedIsbn || foundBook.isbn13 || (isIsbn ? cleanIsbn : ""),
        title: foundBook.title || query,
        language: foundBook.language || (/[가-힣]/.test(foundBook.title || "") ? "ko" : "en"),
        j_stage: foundBook.j_stage || (/[가-힣]/.test(foundBook.title || "") ? "JK3" : "J2"),
        ar_level: foundBook.ar_level ?? (/[가-힣]/.test(foundBook.title || "") ? null : 1.5),
        word_count: foundBook.word_count || 0,
        total_pages: Number(foundBook.total_pages) || 32,
        pages_read: Number(foundBook.total_pages) || 32,
        author: foundBook.author || "",
        publisher: foundBook.publisher || "",
        series_name: foundBook.series_name || "",
        category: foundBook.category || "창작/명작",
        cover_url: foundBook.cover_url || ""
      };
      STATE.scanQueue[idx] = merged;

      if (!options.skipInstantSave && document.getElementById("instant-save-toggle").checked) {
        saveQueueItem(merged, true);
        STATE.scanQueue.splice(idx, 1);
      }
    } else {
      if (isIsbn && options.fromCamera && !options.coverOcrSearch) {
        STATE.coverOcrFallbackIsbn = cleanIsbn;
        STATE.scanQueue.splice(idx, 1);
        renderScanQueue();
        showToast("ISBN으로 책을 못 찾았어요. 표지 제목을 자동으로 읽어볼게요.");
        startCameraScanner({ coverOcrOnly: true });
        return;
      }
      STATE.scanQueue[idx].loading = false;
      STATE.scanQueue[idx].metadata_source = "외부 DB 검색 결과 없음";
      STATE.scanQueue[idx].title = isIsbn ? `외부 DB에서 찾지 못함 · 제목 입력 (ISBN: ${cleanIsbn})` : query;
    }
    renderScanQueue();
  } catch (e) {
    const idx = STATE.scanQueue.findIndex((item) => item.qid === qid);
    if (idx !== -1) {
      STATE.scanQueue[idx].loading = false;
      STATE.scanQueue[idx].metadata_source = "외부 DB 연결 실패";
      STATE.scanQueue[idx].title = query;
      renderScanQueue();
    }
  }
}

function chooseExternalBookCandidate(qid, candidateIndex) {
  const itemIndex = STATE.scanQueue.findIndex((q) => q.qid === qid);
  if (itemIndex < 0) return;
  const item = STATE.scanQueue[itemIndex];
  const candidate = (item.external_candidates || [])[candidateIndex];
  if (!candidate) return;
  STATE.scanQueue[itemIndex] = {
    ...item,
    ...candidate,
    isbn13: item.isbn13 || candidate.isbn13 || "",
    qid,
    loading: false,
    metadata_source: candidate.source || "외부 도서 DB",
    book_id: null,
    total_pages: Number(candidate.total_pages) || 32,
    pages_read: Number(candidate.total_pages) || 32,
    external_candidates: null
  };
  renderScanQueue();
}

function pickBestExternalBook(results, isbn) {
  if (!results || results.length === 0) return null;
  const best = { ...results[0] };
  for (const r of results) {
    if (!best.total_pages && r.total_pages) best.total_pages = r.total_pages;
    if (!best.cover_url && r.cover_url) best.cover_url = r.cover_url;
    if (!best.author && r.author) best.author = r.author;
    if (!best.publisher && r.publisher) best.publisher = r.publisher;
    if (!best.series_name && r.series_name) best.series_name = r.series_name;
  }
  if (isbn && !best.isbn13) best.isbn13 = isbn;
  return best;
}

async function lookupBookDirectlyInBrowser(isbn, query) {
  const q = isbn ? `isbn:${isbn}` : query;
  try {
    const gRes = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=4`);
    if (gRes.ok) {
      const gData = await gRes.json();
      if (gData.items && gData.items.length > 0) {
        const vi = gData.items[0].volumeInfo || {};
        const title = vi.title + (vi.subtitle ? `: ${vi.subtitle}` : "");
        const pages = Number(vi.pageCount) || 32;
        const lang = /[가-힣]/.test(title) || (vi.language || "").startsWith("ko") ? "ko" : "en";
        return {
          source: "Google Books",
          isbn13: isbn,
          title,
          author: (vi.authors || []).join(", "),
          publisher: vi.publisher || "",
          total_pages: pages,
          language: lang,
          j_stage: lang === "ko" ? (pages <= 40 ? "JK2" : "JK4") : (pages <= 24 ? "J1" : "J3"),
          ar_level: lang === "en" ? (pages <= 24 ? 0.8 : 2.2) : null,
          word_count: lang === "en" ? pages * 15 : 0,
          cover_url: ((vi.imageLinks || {}).thumbnail || "").replace("http://", "https://"),
          category: "창작/명작"
        };
      }
    }
  } catch (e) {}

  // Open Library: 무료·키 불필요. Google Books가 429/누락일 때 제목과 ISBN을 모두 검색합니다.
  try {
    const fields = "key,title,author_name,publisher,isbn,number_of_pages_median,cover_i,language,first_publish_year";
    const olUrl = isbn
      ? `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`
      : `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=8&fields=${encodeURIComponent(fields)}`;
    const oRes = await fetch(olUrl);
    if (oRes.ok) {
      const oData = await oRes.json();
      const docs = isbn ? [oData[`ISBN:${isbn}`]].filter(Boolean) : (oData.docs || []);
      if (docs.length) {
        const info = docs[0];
        const title = info.title || query;
        const pages = Number(info.number_of_pages || info.number_of_pages_median) || 32;
        const lang = /[가-힣]/.test(title) || (info.language || []).some((l) => l.startsWith("ko")) ? "ko" : "en";
        const cover = info.cover?.medium || (info.cover_i ? `https://covers.openlibrary.org/b/id/${info.cover_i}-M.jpg` : "");
        return {
          source: "Open Library",
          isbn13: isbn || (info.isbn || [])[0] || "",
          title,
          author: (info.author_name || (info.authors || []).map((a) => a.name) || []).slice(0, 3).join(", "),
          publisher: Array.isArray(info.publisher) ? info.publisher[0] : (info.publisher || ""),
          total_pages: pages,
          language: lang,
          j_stage: lang === "ko" ? (pages <= 40 ? "JK2" : "JK4") : (pages <= 24 ? "J1" : "J3"),
          ar_level: lang === "en" ? (pages <= 24 ? 0.8 : 2.2) : null,
          word_count: 0,
          cover_url: cover,
          category: "창작/명작"
        };
      }
    }
  } catch (e) {}
  return null;
}

function showDuplicateIsbnBanner(isbn, existingBooks) {
  const alertBox = document.getElementById("duplicate-isbn-alert");
  alertBox.classList.remove("hidden");
    alertBox.innerHTML = `
    <div class="flex items-start justify-between gap-2">
      <div class="text-xs font-extrabold text-amber-900">
        ⚠️ 이미 같은 ISBN(${isbn})으로 등록된 책이 ${existingBooks.length}권 있습니다.<br/>
        <span class="font-normal text-amber-800">외부 도서 DB 결과를 기본으로 사용합니다. 아래는 기존 기록을 참고해 쓰고 싶을 때만 선택하세요. 세트의 다른 권이면 외부 결과를 확인한 뒤 새 제목으로 등록할 수 있습니다.</span>
      </div>
      <button onclick="document.getElementById('duplicate-isbn-alert').classList.add('hidden')" class="text-xs text-amber-700 font-bold">닫기 ✕</button>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
      ${existingBooks.map((b) => `
        <div class="p-2 rounded-xl bg-white border border-amber-300 flex items-center justify-between gap-2">
          <div class="text-xs font-bold text-slate-800 truncate">${escapeHtml(b.title)} (${b.total_pages}쪽)</div>
          <button onclick="enqueueExistingBook(${b.id}, true); document.getElementById('duplicate-isbn-alert').classList.add('hidden');" class="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-extrabold shrink-0">
            내 기록 참고
          </button>
        </div>
      `).join("")}
    </div>
  `;
}

function openManualBookForm() {
  const newItem = {
    qid: "q_" + Date.now(),
    loading: false,
    book_id: null,
    isbn13: "",
    title: "",
    language: STATE.recordMode === "ko" ? "ko" : "en",
    j_stage: STATE.recordMode === "ko" ? "JK3" : "J2",
    ar_level: STATE.recordMode === "ko" ? null : 1.5,
    lexile: "",
    word_count: STATE.recordMode === "ko" ? 0 : 200,
    total_pages: 32,
    pages_read: 32,
    author: "",
    publisher: "",
    series_name: "",
    category: "창작/명작",
    cover_url: "",
    intensive_minutes: STATE.recordMode === "intensive" ? 5 : 0,
    reaction_tag: "",
    memo: ""
  };
  STATE.scanQueue.unshift(newItem);
  renderScanQueue();
}

function renderScanQueue() {
  const container = document.getElementById("scan-queue-container");
  if (STATE.scanQueue.length === 0) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = STATE.scanQueue.map((item, idx) => {
    const isEn = item.language === "en";
    const arSearchUrl = `https://www.arbookfind.com/advanced.aspx`;
    const lexileSearchUrl = `https://hub.lexile.com/find-a-book/results`;
    const reactionTags = ["😍 대박책", "🤣 빵터짐", "🔁 또읽음", "💪 워카늘리기", "😴 조금어려움"];

    return `
      <div class="p-4 rounded-2xl border-2 ${item.loading ? "border-indigo-300 bg-indigo-50/40 animate-pulse" : "border-indigo-500 bg-indigo-50/20"} space-y-3">
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-[11px] font-extrabold">
              ${item.loading ? "⏳ 자동 조회 중..." : `대기열 #${idx + 1}`}
            </span>
            ${item.metadata_source && !item.loading ? `<span class="px-2 py-0.5 rounded-lg ${item.metadata_source.includes("실패") || item.metadata_source.includes("없음") ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-700"} text-[10px] font-bold">${escapeHtml(item.metadata_source)}</span>` : ""}
            <select onchange="updateQueueField('${item.qid}', 'language', this.value)" class="px-2 py-1 rounded-lg border border-slate-300 text-xs font-bold bg-white">
              <option value="ko" ${!isEn ? "selected" : ""}>📗 한글책</option>
              <option value="en" ${isEn ? "selected" : ""}>📘 영어책</option>
            </select>
            <select onchange="updateQueueField('${item.qid}', 'category', this.value)" class="px-2 py-1 rounded-lg border border-slate-300 text-xs font-bold bg-white">
              <option value="창작/명작" ${item.category.includes("창작") ? "selected" : ""}>창작/명작</option>
              <option value="과학" ${item.category.includes("과학") ? "selected" : ""}>과학</option>
              <option value="사회/역사/철학" ${item.category.includes("사회") ? "selected" : ""}>사회/역사</option>
              <option value="수학" ${item.category.includes("수학") ? "selected" : ""}>수학</option>
              <option value="예술/스포츠" ${item.category.includes("예술") ? "selected" : ""}>예술/스포츠</option>
              <option value="백과사전/기타">기타</option>
            </select>
          </div>
          <button onclick="removeQueueItem('${item.qid}')" class="text-xs text-slate-400 hover:text-rose-600 font-bold">취소 ✕</button>
        </div>

        ${item.external_candidates && item.external_candidates.length ? `
          <div class="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
            <div class="text-xs font-extrabold text-emerald-900">🌐 외부 도서 DB 검색 결과 ${item.external_candidates.length}개 · 읽을 책을 선택하세요</div>
            <div class="space-y-1.5 max-h-52 overflow-y-auto">
              ${item.external_candidates.map((candidate, candidateIndex) => `
                <button type="button" onclick="chooseExternalBookCandidate('${item.qid}', ${candidateIndex})" class="w-full text-left p-2.5 rounded-xl bg-white border border-emerald-200 hover:border-emerald-500 flex items-center justify-between gap-2">
                  <span class="min-w-0">
                    <span class="block text-xs font-extrabold text-slate-900 truncate">${escapeHtml(candidate.title || "제목 없음")}</span>
                    <span class="block text-[10px] text-slate-500 truncate">${escapeHtml(candidate.author || "")} · ${escapeHtml(candidate.publisher || candidate.source || "외부 DB")}${candidate.total_pages ? ` · ${candidate.total_pages}쪽` : ""}</span>
                  </span>
                  <span class="text-[11px] font-extrabold text-emerald-700 shrink-0">선택</span>
                </button>
              `).join("")}
            </div>
            <div class="text-[10px] text-emerald-800">우리집 도서관 기록은 외부 결과가 없을 때만 아래 검색창의 참고 정보로 선택할 수 있습니다.</div>
          </div>
        ` : ""}

        <!-- 제목 / 시리즈 / 페이지수 / 레벨 입력 -->
        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div class="sm:col-span-6">
            <label class="text-[11px] font-bold text-slate-600">책 제목</label>
            <input type="text" value="${escapeHtml(item.title)}" oninput="updateQueueField('${item.qid}', 'title', this.value, false)" placeholder="책 제목 입력" class="w-full mt-0.5 px-3 py-2 rounded-xl border border-slate-300 text-xs font-extrabold bg-white" />
          </div>
          <div class="sm:col-span-3">
            <label class="text-[11px] font-bold text-slate-600">시리즈명 (선택)</label>
            <input type="text" value="${escapeHtml(item.series_name)}" oninput="updateQueueField('${item.qid}', 'series_name', this.value, false)" placeholder="예: ORT Stage 7, 다판다" class="w-full mt-0.5 px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white" />
          </div>
          <div class="sm:col-span-3 grid grid-cols-2 gap-1.5">
            <div>
              <label class="text-[11px] font-bold text-slate-600">읽은 쪽수</label>
              <input type="number" value="${item.pages_read}" oninput="updateQueueField('${item.qid}', 'pages_read', this.value, false)" class="w-full mt-0.5 px-2.5 py-2 rounded-xl border-2 border-indigo-400 text-xs font-black text-center bg-white" />
            </div>
            <div>
              <label class="text-[11px] font-bold text-slate-600">전체 쪽수</label>
              <input type="number" value="${item.total_pages}" oninput="updateQueueField('${item.qid}', 'total_pages', this.value, false)" class="w-full mt-0.5 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-center bg-white" />
            </div>
          </div>
        </div>

        <!-- 영어책일 때 AR 지수만 입력 -->
        ${isEn ? `
          <div class="p-2.5 rounded-xl bg-blue-50/70 border border-blue-200 flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-extrabold text-blue-900">AR 지수:</span>
              <input type="number" step="0.1" value="${item.ar_level ?? 1.5}" oninput="updateQueueAr('${item.qid}', this.value)" class="w-20 px-2.5 py-1 rounded-lg border-2 border-blue-400 text-xs font-black text-center bg-white" />
            </div>
            <div class="flex items-center gap-1.5">
              <a href="${arSearchUrl}" target="_blank" onclick="copyTitleToClipboard('${escapeJs(item.title)}')" class="px-2.5 py-1 rounded-lg bg-white border border-blue-300 hover:bg-blue-100 text-[11px] font-extrabold text-blue-700">
                🔍 AR BookFinder (제목 자동복사)
              </a>
              <a href="${lexileSearchUrl}" target="_blank" onclick="copyTitleToClipboard('${escapeJs(item.title)}')" class="px-2.5 py-1 rounded-lg bg-white border border-blue-300 hover:bg-blue-100 text-[11px] font-extrabold text-blue-700">
                🔍 Lexile 검색
              </a>
            </div>
          </div>
        ` : `
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="font-bold text-slate-600">한글책 수준:</span>
            <select onchange="updateQueueField('${item.qid}', 'j_stage', this.value, false)" class="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-bold bg-white">
              <option value="JK1" ${item.j_stage === "JK1" ? "selected" : ""}>1단계 (짧은 그림책)</option>
              <option value="JK2" ${item.j_stage === "JK2" ? "selected" : ""}>2단계 (일반 그림책)</option>
              <option value="JK3" ${item.j_stage === "JK3" ? "selected" : ""}>3단계 (글밥 많은 그림책)</option>
              <option value="JK4" ${item.j_stage === "JK4" ? "selected" : ""}>4단계 (초등 저학년 동화)</option>
              <option value="JK5" ${item.j_stage === "JK5" ? "selected" : ""}>5단계 (초등 중학년 문고)</option>
              <option value="JK6" ${item.j_stage === "JK6" ? "selected" : ""}>6단계 (초등 고학년 장편)</option>
              <option value="JK7" ${item.j_stage === "JK7" ? "selected" : ""}>7단계+ (청소년/교양)</option>
            </select>
            <input type="text" value="${escapeHtml(item.author)}" oninput="updateQueueField('${item.qid}', 'author', this.value, false)" placeholder="작가" class="px-2.5 py-1 rounded-lg border border-slate-300 text-xs bg-white w-28" />
            <input type="text" value="${escapeHtml(item.publisher)}" oninput="updateQueueField('${item.qid}', 'publisher', this.value, false)" placeholder="출판사" class="px-2.5 py-1 rounded-lg border border-slate-300 text-xs bg-white w-28" />
          </div>
        `}

        <!-- 집중듣기 동시 기록 옵션 (영어책이거나 집중듣기 탭일 때) -->
        ${(isEn || STATE.recordMode === "intensive") ? `
          <div class="p-2.5 rounded-xl bg-violet-50 border border-violet-200 flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 text-xs font-bold text-violet-900">
              <span>🎧 집중듣기 시간 함께 기록:</span>
              <input type="number" id="q-int-${item.qid}" value="${item.intensive_minutes || 0}" oninput="updateQueueField('${item.qid}', 'intensive_minutes', this.value, false)" class="w-16 px-2 py-1 rounded-lg border border-violet-300 text-center font-black bg-white" />
              <span>분</span>
            </div>
            <div class="flex items-center gap-1">
              <button type="button" onclick="addQueueIntMinutes('${item.qid}', 1)" class="px-2 py-1 rounded-lg bg-white border border-violet-300 text-[11px] font-extrabold text-violet-800">+1분</button>
              <button type="button" onclick="addQueueIntMinutes('${item.qid}', 5)" class="px-2 py-1 rounded-lg bg-white border border-violet-300 text-[11px] font-extrabold text-violet-800">+5분</button>
              <button type="button" onclick="addQueueIntMinutes('${item.qid}', 15)" class="px-2 py-1 rounded-lg bg-white border border-violet-300 text-[11px] font-extrabold text-violet-800">+15분</button>
              <button type="button" onclick="addQueueIntMinutes('${item.qid}', 60)" class="px-2 py-1 rounded-lg bg-white border border-violet-300 text-[11px] font-extrabold text-violet-800">+1시간</button>
            </div>
          </div>
        ` : ""}

        <!-- 책별 아이 반응 태그 & 한줄 메모 (안 쓰면 0초 통과) -->
        <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div class="flex flex-wrap gap-1">
            ${reactionTags.map((tag) => `
              <button type="button" onclick="toggleQueueReaction('${item.qid}', '${tag}')" class="px-2 py-1 rounded-lg text-[11px] font-bold border ${item.reaction_tag === tag ? "bg-rose-600 text-white border-rose-600" : "bg-white text-slate-600 border-slate-300 hover:bg-rose-50"}">
                ${tag}
              </button>
            `).join("")}
          </div>
          <input type="text" value="${escapeHtml(item.memo)}" oninput="updateQueueField('${item.qid}', 'memo', this.value, false)" placeholder="한줄 메모 (선택: 루아가 너무 좋아해서 또 빌려올 책 등)" class="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white" />
        </div>

        <!-- 원클릭 완독 / 나눠읽기 저장 버튼 -->
        <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
          ${STATE.recordMode === "intensive" ? `
            <button onclick="saveQueueIntensiveOnly('${item.qid}')" class="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-extrabold shadow">
              🎧 집중듣기만 저장 (${item.intensive_minutes || 5}분)
            </button>
          ` : ""}
          <button onclick="saveQueueItemById('${item.qid}', false)" class="px-3.5 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold">
            📖 나눠 읽기 저장 (${item.pages_read}쪽 읽는중)
          </button>
          <button onclick="saveQueueItemById('${item.qid}', true)" class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-extrabold shadow">
            ⚡ 오늘 바로 완독 저장 (${STATE.activeChild === "both" ? "루아+리아 동시" : (STATE.activeChild === "rua" ? "달빛루아" : "별빛리아")})
          </button>
        </div>
      </div>
    `;
  }).join("");
}

function updateQueueField(qid, field, val, reRender = true) {
  const item = STATE.scanQueue.find((q) => q.qid === qid);
  if (!item) return;
  if (["pages_read", "total_pages", "word_count", "intensive_minutes"].includes(field)) {
    item[field] = parseInt(val, 10) || 0;
  } else {
    item[field] = val;
  }
  if (field === "language") {
    item.j_stage = val === "en" ? "J2" : "JK3";
    item.ar_level = val === "en" ? 1.5 : null;
  }
  if (reRender) renderScanQueue();
}

function updateQueueAr(qid, val) {
  const item = STATE.scanQueue.find((q) => q.qid === qid);
  if (!item) return;
  item.ar_level = parseFloat(val) || null;
  if (item.ar_level) {
    item.j_stage = arToJStage(item.ar_level);
  }
}

function addQueueIntMinutes(qid, delta) {
  const item = STATE.scanQueue.find((q) => q.qid === qid);
  if (!item) return;
  item.intensive_minutes = (Number(item.intensive_minutes) || 0) + delta;
  renderScanQueue();
}

function toggleQueueReaction(qid, tag) {
  const item = STATE.scanQueue.find((q) => q.qid === qid);
  if (!item) return;
  item.reaction_tag = item.reaction_tag === tag ? "" : tag;
  renderScanQueue();
}

function removeQueueItem(qid) {
  STATE.scanQueue = STATE.scanQueue.filter((q) => q.qid !== qid);
  renderScanQueue();
}

function copyTitleToClipboard(title) {
  if (!title) return;
  navigator.clipboard?.writeText(title);
  showToast(`'${title}' 제목이 복사되었습니다. 검색창에 붙여넣기 하세요!`);
}

async function saveQueueItemById(qid, isFinished) {
  const item = STATE.scanQueue.find((q) => q.qid === qid);
  if (!item) return;
  await saveQueueItem(item, isFinished);
  STATE.scanQueue = STATE.scanQueue.filter((q) => q.qid !== qid);
  renderScanQueue();
}

async function saveQueueItem(item, isFinished = true) {
  if (!item.title || !item.title.trim()) {
    showToast("책 제목을 입력해 주세요.");
    return;
  }
  const pagesToLog = isFinished ? (Number(item.pages_read) || Number(item.total_pages) || 32) : (Number(item.pages_read) || 10);
  const totalPages = Math.max(pagesToLog, Number(item.total_pages) || pagesToLog);
  const status = isFinished ? "finished" : "reading";

  const payload = {
    child: STATE.activeChild,
    read_date: STATE.activeDate,
    book_id: item.book_id,
    pages_read: pagesToLog,
    total_pages: totalPages,
    status,
    repeat_count: 1,
    reaction_tag: item.reaction_tag || "",
    memo: item.memo || "",
    intensive_minutes: Number(item.intensive_minutes) || 0,
    book: {
      id: item.book_id,
      isbn13: item.isbn13 || "",
      title: item.title.trim(),
      language: item.language,
      j_stage: item.j_stage,
      ar_level: item.ar_level,
      lexile: item.lexile || "",
      word_count: Number(item.word_count) || 0,
      total_pages: totalPages,
      author: item.author || "",
      publisher: item.publisher || "",
      series_name: item.series_name || "",
      category: item.category || "창작/명작",
      cover_url: item.cover_url || ""
    }
  };

  if (STATE.hasLocalBackend) {
    const res = await fetch("/api/reading", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.ok) {
      if (data.book) {
        const bIdx = STATE.books.findIndex((b) => b.id === data.book.id);
        if (bIdx === -1) STATE.books.unshift(data.book);
        else STATE.books[bIdx] = data.book;
      }
      for (const rl of data.reading_logs || []) {
        const eIdx = STATE.reading_logs.findIndex((x) => x.id === rl.id);
        if (eIdx === -1) STATE.reading_logs.unshift(rl);
        else STATE.reading_logs[eIdx] = rl;
      }
      for (const ll of data.listening_logs || []) {
        STATE.listening_logs.unshift(ll);
      }
    }
  } else {
    // Browser/Cloud direct mode
    let bookObj = item.book_id ? STATE.books.find((b) => b.id === item.book_id) : null;
    if (!bookObj) {
      bookObj = { ...payload.book, id: (STATE.books[0]?.id || 5000) + 1 };
      STATE.books.unshift(bookObj);
    }
    syncBookToSupabase(bookObj);
    const targets = STATE.activeChild === "both" ? ["rua", "ria"] : [STATE.activeChild];
    for (const ch of targets) {
      const newLog = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        child: ch,
        book_id: bookObj.id,
        language: bookObj.language,
        title: bookObj.title,
        author: bookObj.author,
        publisher: bookObj.publisher,
        series_name: bookObj.series_name,
        j_stage: bookObj.j_stage,
        ar_level: bookObj.ar_level,
        word_count: bookObj.word_count,
        category: bookObj.category,
        pages_read: pagesToLog,
        total_pages: totalPages,
        repeat_count: 1,
        status,
        read_date: STATE.activeDate,
        finished_on: status === "finished" ? STATE.activeDate : null,
        evaluation: "아주 재미있다.",
        reaction_tag: payload.reaction_tag,
        memo: payload.memo
      };
      STATE.reading_logs.unshift(newLog);
      syncReadingLogToSupabase(newLog);
      if (payload.intensive_minutes > 0) {
        const newListenLog = {
          id: Date.now() + Math.floor(Math.random() * 1000) + 1,
          child: ch,
          mode: "intensive",
          book_id: bookObj.id,
          title: bookObj.title,
          series_name: bookObj.series_name,
          j_stage: bookObj.j_stage,
          ar_level: bookObj.ar_level,
          category: bookObj.category,
          duration_minutes: payload.intensive_minutes,
          repeat_count: 1,
          total_minutes: payload.intensive_minutes,
          pages: totalPages,
          logged_date: STATE.activeDate,
          evaluation: "아주 재미있다.",
          memo: payload.memo
        };
        STATE.listening_logs.unshift(newListenLog);
        syncListeningToSupabase(newListenLog);
      }
    }
    persistCustomStateToBrowser();
  }

  // 로컬 서버 모드에서만 서버가 저장한 기록을 Supabase로 미러링
  if (STATE.hasLocalBackend) syncNewReadingToSupabase(payload);

  showToast(`✅ '${item.title}' (${pagesToLog}쪽) 기록이 저장되었습니다!`);
  refreshAllViews();
}

async function saveQueueIntensiveOnly(qid) {
  const item = STATE.scanQueue.find((q) => q.qid === qid);
  if (!item || !item.title) return;
  const mins = Number(item.intensive_minutes) || 5;
  await saveListeningEntry({
    mode: "intensive",
    book_id: item.book_id,
    title: item.title,
    series_name: item.series_name,
    j_stage: item.j_stage || "J3",
    ar_level: item.ar_level || 2.0,
    category: item.category || "창작/명작",
    duration_minutes: mins,
    total_minutes: mins,
    pages: item.total_pages || 32,
    memo: item.memo || ""
  });
  STATE.scanQueue = STATE.scanQueue.filter((q) => q.qid !== qid);
  renderScanQueue();
}

// ============================================================================
// 6. 스마트폰 카메라 실시간 바코드(ISBN) 스캐너
// ============================================================================
function suggestBookTitleFromCoverText(text) {
  const ignored = /\b(scholastic|phonics|reader|readers|leveled|level|copyright|isbn|www|\.com)\b/i;
  const candidates = String(text || "")
    .split(/[\r\n]+/)
    .map((line) => line.replace(/[^\p{L}\p{N}'’&:!? -]/gu, " ").replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 3 && line.length <= 60 && /[A-Za-z]{2}/.test(line))
    .filter((line) => !ignored.test(line));

  if (!candidates.length) return "";
  const score = (line) => {
    const wordCount = line.split(/\s+/).length;
    return Math.min(line.length, 32) + Math.min(wordCount, 5) * 3 - Math.max(0, wordCount - 7) * 4;
  };
  return candidates.sort((a, b) => score(b) - score(a))[0];
}

function loadCoverOcrLibrary() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (window.__coverOcrLoadPromise) return window.__coverOcrLoadPromise;

  window.__coverOcrLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
    script.async = true;
    script.onload = () => {
      if (window.Tesseract) resolve(window.Tesseract);
      else {
        window.__coverOcrLoadPromise = null;
        reject(new Error("OCR library unavailable"));
      }
    };
    script.onerror = () => {
      window.__coverOcrLoadPromise = null;
      reject(new Error("OCR library download failed"));
    };
    document.head.appendChild(script);
  });
  return window.__coverOcrLoadPromise;
}

function captureCameraFrameForOcr() {
  const video = document.querySelector("#qr-reader video");
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;

  const maxSide = 1400;
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function getCoverOcrWorker() {
  if (STATE.coverOcrWorker) return STATE.coverOcrWorker;
  if (STATE.coverOcrWorkerPromise) return STATE.coverOcrWorkerPromise;
  STATE.coverOcrWorkerPromise = (async () => {
    const tesseract = await loadCoverOcrLibrary();
    return await tesseract.createWorker("eng");
  })();
  try {
    STATE.coverOcrWorker = await STATE.coverOcrWorkerPromise;
    return STATE.coverOcrWorker;
  } finally {
    STATE.coverOcrWorkerPromise = null;
  }
}

function scheduleCoverOcrFallback(delay = 4500) {
  if (!STATE.cameraScanning) return;
  STATE.coverOcrFallbackActive = true;
  clearTimeout(STATE.coverOcrFallbackTimer);
  STATE.coverOcrFallbackTimer = setTimeout(attemptAutomaticCoverOcr, delay);
}

async function attemptAutomaticCoverOcr() {
  if (!STATE.cameraScanning || !STATE.coverOcrFallbackActive || STATE.coverOcrFallbackRunning) return;
  STATE.coverOcrFallbackRunning = true;
  const status = document.getElementById("cover-ocr-status");
  status.classList.remove("hidden");
  status.textContent = STATE.coverOcrFallbackAttempts === 0
    ? "바코드를 못 찾았어요. 책을 앞표지 쪽으로 돌리면 제목을 자동으로 읽습니다…"
    : "앞표지의 제목을 자동으로 읽는 중입니다…";

  let title = "";
  try {
    const frame = captureCameraFrameForOcr();
    if (frame) {
      const worker = await getCoverOcrWorker();
      if (!STATE.cameraScanning || !STATE.coverOcrFallbackActive) return;
      const result = await worker.recognize(frame);
      if (!STATE.cameraScanning || !STATE.coverOcrFallbackActive) return;
      title = suggestBookTitleFromCoverText(result.data?.text || "");
    }
  } catch (_error) {
    // Keep barcode scanning active if on-device OCR is unavailable.
  } finally {
    STATE.coverOcrFallbackRunning = false;
  }

  if (!STATE.cameraScanning || !STATE.coverOcrFallbackActive) return;
  if (title) {
    STATE.coverOcrFallbackActive = false;
    clearTimeout(STATE.coverOcrFallbackTimer);
    const isbnOverride = STATE.coverOcrFallbackIsbn;
    status.textContent = `표지에서 ‘${title}’을(를) 읽었습니다. 검색 결과를 불러옵니다…`;
    showToast(`📕 표지 제목 인식: ${title}`);
    stopCameraScanner(true);
    // Do not instant-save OCR guesses; let the user review the result first.
    handleBarcodeOrSearch(title, { skipInstantSave: true, coverOcrSearch: true, isbnOverride });
    return;
  }

  STATE.coverOcrFallbackAttempts += 1;
  if (STATE.coverOcrFallbackAttempts < 5) {
    status.textContent = "앞표지 제목이 선명하게 보이도록 비춰 주세요. 인식되면 자동으로 검색합니다…";
    scheduleCoverOcrFallback();
  } else {
    STATE.coverOcrFallbackActive = false;
    status.textContent = STATE.coverOcrOnly
      ? "표지 제목을 읽지 못했어요. 제목을 검색창에 직접 입력해 주세요."
      : "표지 제목을 읽지 못했어요. 카메라는 계속 바코드를 찾습니다. 검색창에 제목을 직접 입력할 수도 있어요.";
  }
}

function toggleCameraScanner() {
  if (STATE.cameraScanning) {
    stopCameraScanner();
  } else {
    startCameraScanner();
  }
}

async function startCameraScanner({ coverOcrOnly = false } = {}) {
  const box = document.getElementById("camera-scanner-box");
  box.classList.remove("hidden");
  STATE.cameraScanning = true;
  STATE.coverOcrOnly = coverOcrOnly;
  STATE.coverOcrFallbackActive = false;
  STATE.coverOcrFallbackAttempts = 0;
  if (!coverOcrOnly) STATE.coverOcrFallbackIsbn = "";
  document.getElementById("camera-btn").innerHTML = "<span>⏹️ 카메라 스캔 중지</span>";
  if (coverOcrOnly) {
    const status = document.getElementById("cover-ocr-status");
    status.classList.remove("hidden");
    status.textContent = "ISBN으로 책을 찾지 못했어요. 책 앞표지를 카메라에 보여 주세요. 자동으로 제목을 읽습니다…";
  }

  try {
    if (!STATE.html5QrCode) {
      STATE.html5QrCode = new Html5Qrcode("qr-reader");
    }
    await STATE.html5QrCode.start(
      { facingMode: "environment" },
      {
        fps: 15,
        qrbox: { width: 300, height: 110 },
        formatsToSupport: [Html5QrcodeSupportedFormats.EAN_13]
      },
      (decodedText) => {
        if (STATE.coverOcrOnly) return;
        const clean = (decodedText || "").replace(/[^0-9]/g, "");
        if (clean.length === 13 && (clean.startsWith("978") || clean.startsWith("979"))) {
          const now = Date.now();
          if (clean === STATE.lastScannedCode && now - STATE.lastScannedTime < 2500) {
            return; // 중복 연속 스캔 방지 (2.5초 쿨다운)
          }
          STATE.lastScannedCode = clean;
          STATE.lastScannedTime = now;
          showToast(`📷 바코드 인식 성공! (${clean})`);
          stopCameraScanner();
          handleBarcodeOrSearch(clean, { fromCamera: true });
        }
      },
      () => {}
    );
    if (STATE.cameraScanning) {
      scheduleCoverOcrFallback(coverOcrOnly ? 1200 : 7000);
    }
  } catch (err) {
    showToast("카메라 권한을 허용해 주세요 (HTTPS 또는 localhost에서 작동).");
    stopCameraScanner();
  }
}

async function stopCameraScanner(preserveOcrStatus = false) {
  const box = document.getElementById("camera-scanner-box");
  box.classList.add("hidden");
  STATE.cameraScanning = false;
  STATE.coverOcrOnly = false;
  STATE.coverOcrFallbackActive = false;
  clearTimeout(STATE.coverOcrFallbackTimer);
  STATE.coverOcrFallbackTimer = null;
  STATE.coverOcrFallbackIsbn = "";
  if (!preserveOcrStatus) document.getElementById("cover-ocr-status").classList.add("hidden");
  document.getElementById("camera-btn").innerHTML = "<span>📷 스마트폰 카메라 바코드 스캔</span>";
  if (STATE.html5QrCode) {
    try {
      await STATE.html5QrCode.stop();
    } catch (e) {}
  }
}

// ============================================================================
// 7. 흘려듣기 레벨 자동 추천 (내장 610선 + 외부 영화/애니 DB 실시간 조회) & 시간 퀵버튼
// ============================================================================
function onExtTitleInput(val) {
  const q = (val || "").trim().toLowerCase();
  const box = document.getElementById("ext-autocomplete-box");
  const listEl = document.getElementById("ext-autocomplete-list");

  if (q.length < 1) {
    box.classList.add("hidden");
    return;
  }

  const matches = STATE.media_catalog.filter((m) => m.title.toLowerCase().includes(q)).slice(0, 10);
  if (matches.length === 0) {
    box.classList.add("hidden");
    return;
  }

  document.getElementById("ext-auto-title").textContent = `🎯 내장 추천 카탈로그(${STATE.media_catalog.length}선) 레벨 자동 매칭`;
  box.classList.remove("hidden");
  listEl.innerHTML = matches.map((m) => `
    <div onclick="applyExtMediaItem('${escapeJs(m.title)}', '${m.j_stage}', ${m.ar_level || 2.2}, '${escapeJs(m.media_type || "시리즈애니")}', ${m.default_minutes || 25})" class="cursor-pointer p-2.5 rounded-xl bg-white border border-amber-200 hover:border-amber-500 flex items-center justify-between gap-2">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-extrabold text-[10px]">${m.j_stage} (AR~${m.ar_level || 2.2})</span>
          <span class="text-xs font-extrabold text-slate-900 truncate">${escapeHtml(m.title)}</span>
        </div>
        <div class="text-[10px] text-slate-500 mt-0.5">${escapeHtml(m.media_type || "애니메이션")} · 등급: ${escapeHtml(m.rating_grade || "All")} · 기본 ${m.default_minutes || 25}분</div>
      </div>
      <span class="text-[11px] font-extrabold text-amber-700 shrink-0">선택 →</span>
    </div>
  `).join("");
}

async function lookupExternalMedia() {
  const q = (document.getElementById("ext-title-input").value || "").trim();
  if (!q) {
    showToast("검색할 영상/애니메이션 제목을 입력해 주세요.");
    return;
  }

  const box = document.getElementById("ext-autocomplete-box");
  const listEl = document.getElementById("ext-autocomplete-list");
  document.getElementById("ext-auto-title").textContent = `⏳ '${q}' 외부 글로벌 미디어 DB에서 관람등급·레벨·러닝타임 조회 중...`;
  box.classList.remove("hidden");
  listEl.innerHTML = "";

  let results = [];
  if (STATE.hasLocalBackend) {
    try {
      const res = await fetch(`/api/lookup/media?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const data = await res.json();
        results = data.results || [];
      }
    } catch (e) {}
  } else {
    // Direct browser fetch to TVMaze & iTunes API
    try {
      const tRes = await fetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`);
      if (tRes.ok) {
        const tData = await tRes.json();
        results = tData.slice(0, 6).map((r) => {
          const s = r.show || {};
          const dur = Number(s.averageRuntime || s.runtime || 25);
          return {
            source: "글로벌 TV 시리즈 DB",
            title: `${s.name} 시리즈`,
            media_type: "시리즈애니",
            rating_grade: "TV-Y7",
            default_minutes: dur,
            j_stage: dur <= 15 ? "JD2" : "JD3",
            ar_level: dur <= 15 ? 1.4 : 2.3,
            level_desc: "어린이 시리즈 자동 추정"
          };
        });
      }
    } catch (e) {}
  }

  if (results.length === 0) {
    document.getElementById("ext-auto-title").textContent = "검색 결과가 없어 아래 레벨 버튼에서 직접 선택해 주세요.";
    return;
  }

  document.getElementById("ext-auto-title").textContent = `🎬 '${q}' 외부 미디어 DB 레벨·시간 자동 추정 결과 (클릭 시 자동 적용)`;
  listEl.innerHTML = results.map((m) => `
    <div onclick="applyExtMediaItem('${escapeJs(m.title)}', '${m.j_stage}', ${m.ar_level || 2.5}, '${escapeJs(m.media_type || "시리즈애니")}', ${m.default_minutes || 25})" class="cursor-pointer p-2.5 rounded-xl bg-white border border-amber-300 hover:border-amber-600 flex items-center justify-between gap-2">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <span class="px-1.5 py-0.5 rounded bg-amber-500 text-white font-extrabold text-[10px]">추천 ${m.j_stage} (AR~${m.ar_level})</span>
          <span class="text-xs font-extrabold text-slate-900 truncate">${escapeHtml(m.title)}</span>
        </div>
        <div class="text-[10px] text-slate-500 mt-0.5">${escapeHtml(m.level_desc || "")} · 관람등급: ${escapeHtml(m.rating_grade || "All")} · 러닝타임 ${m.default_minutes}분</div>
      </div>
      <span class="text-[11px] font-extrabold text-amber-700 shrink-0">적용 ✓</span>
    </div>
  `).join("");
}

function applyExtMediaItem(title, jdStage, arLevel, mediaType, defaultMin) {
  document.getElementById("ext-title-input").value = title;
  document.getElementById("ext-minutes-input").value = defaultMin || 25;
  document.getElementById("ext-category-select").value = mediaType.includes("영화") ? "영화" : (mediaType.includes("시리즈") ? "시리즈애니" : "애니메이션");
  selectExtLevel(jdStage, arLevel);
  document.getElementById("ext-autocomplete-box").classList.add("hidden");
  showToast(`🎬 '${title}' 레벨(${jdStage} / AR~${arLevel}) 및 시간(${defaultMin}분)이 자동 세팅되었습니다!`);
}

function selectExtLevel(jd, ar) {
  STATE.extSelectedJd = jd;
  STATE.extSelectedAr = ar || JD_TO_AR_DEFAULT[jd] || 2.2;
  document.getElementById("ext-jd-select").value = jd;

  const btnGroupJd = ["JD1", "JD2", "JD3", "JD4"].includes(jd) ? jd : "JD5";
  document.querySelectorAll(".ext-lvl-btn").forEach((btn) => {
    if (btn.getAttribute("data-jd") === btnGroupJd) {
      btn.className = "ext-lvl-btn p-2.5 rounded-2xl border-2 border-amber-500 bg-amber-50 text-left transition";
    } else {
      btn.className = "ext-lvl-btn p-2.5 rounded-2xl border border-slate-200 text-left hover:border-amber-400 transition";
    }
  });
}

function onExtJdSelectChange(jd) {
  selectExtLevel(jd, JD_TO_AR_DEFAULT[jd] || 2.5);
}

function addExtMinutes(delta) {
  const el = document.getElementById("ext-minutes-input");
  el.value = Math.max(1, (parseInt(el.value, 10) || 0) + delta);
}

async function saveExtensiveListening() {
  const title = (document.getElementById("ext-title-input").value || "").trim();
  if (!title) {
    showToast("흘려듣기 영상/음원 제목을 입력해 주세요.");
    return;
  }
  const mins = parseInt(document.getElementById("ext-minutes-input").value, 10) || 30;
  const jd = document.getElementById("ext-jd-select").value || "JD3";
  const cat = document.getElementById("ext-category-select").value || "시리즈애니";
  const memo = (document.getElementById("ext-memo-input").value || "").trim();

  await saveListeningEntry({
    mode: "extensive",
    book_id: null,
    title,
    series_name: "",
    j_stage: jd,
    ar_level: JD_TO_AR_DEFAULT[jd] || 2.2,
    category: cat,
    duration_minutes: mins,
    total_minutes: mins,
    pages: 0,
    memo
  });

  document.getElementById("ext-title-input").value = "";
  document.getElementById("ext-memo-input").value = "";
}

async function saveListeningEntry(entry) {
  const payload = {
    child: STATE.activeChild,
    logged_date: STATE.activeDate,
    ...entry
  };

  if (STATE.hasLocalBackend) {
    const res = await fetch("/api/listening", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.ok) {
      for (const ll of data.listening_logs || []) {
        STATE.listening_logs.unshift(ll);
      }
    }
  } else {
    const targets = STATE.activeChild === "both" ? ["rua", "ria"] : [STATE.activeChild];
    for (const ch of targets) {
      const newLog = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        child: ch,
        logged_date: STATE.activeDate,
        repeat_count: 1,
        ...entry
      };
      STATE.listening_logs.unshift(newLog);
      syncListeningToSupabase(newLog);
    }
    persistCustomStateToBrowser();
  }

  showToast(`✅ '${entry.title}' (${formatMinutes(entry.total_minutes)}) 듣기 기록이 저장되었습니다!`);
  refreshAllViews();
}

async function deleteListeningLog(id) {
  if (STATE.role !== "parent") return;
  if (STATE.hasLocalBackend) {
    await fetch("/api/listening/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id })
    });
  }
  const deleted = STATE.listening_logs.find((l) => l.id === id);
  STATE.listening_logs = STATE.listening_logs.filter((l) => l.id !== id);
  if (deleted) deleteListeningFromSupabase(deleted);
  persistCustomStateToBrowser();
  showToast("듣기 기록이 삭제되었습니다.");
  refreshAllViews();
}

// ============================================================================
// 8. 책 상세 & 시리즈 전체 보기 (읽은 책 ✅ vs 안 읽은 책 ⬜ + 외부 시리즈 자동 탐색)
// ============================================================================
function normalizeSeriesName(value) {
  return String(value || "").replace(/\s*#\s*\d+.*$/, "").trim();
}

function getSeriesVolume(book) {
  const explicit = String(book.series_volume || "").match(/\d+/);
  if (explicit) return parseInt(explicit[0], 10);
  const title = String(book.title || "");
  const match = title.match(/(?:^|\s)(\d{1,3})(?:\s*권)?(?=\s*(?::|：|[-–—]|$))/);
  return match ? parseInt(match[1], 10) : null;
}

function getSeriesIdentity(book, seriesName = "") {
  const volume = getSeriesVolume(book);
  const normalizedSeries = normalizeSeriesName(seriesName || book.series_name || book.series_raw).toLowerCase().replace(/\s+/g, "");
  if (volume !== null && normalizedSeries) return `${normalizedSeries}#${volume}`;
  return String(book.title || "").toLowerCase().replace(/[\s:：\-–—·]/g, "");
}

async function openBookDetailModal(bookId, logId = null) {
  const book = STATE.books.find((b) => b.id === bookId);
  const log = logId ? STATE.reading_logs.find((r) => r.id === logId) : STATE.reading_logs.find((r) => r.book_id === bookId);
  if (!book && !log) return;

  const b = book || {
    id: bookId,
    title: log.title,
    language: log.language,
    j_stage: log.j_stage,
    ar_level: log.ar_level,
    word_count: log.word_count,
    total_pages: log.total_pages,
    author: log.author,
    publisher: log.publisher,
    series_name: log.series_name,
    category: log.category
  };

  // 시리즈명에서 #01 같은 권차 표기를 제거하고 실제 같은 시리즈끼리만 묶기
  const seriesKey = normalizeSeriesName(b.series_name || b.series_raw);
  const hasSeries = Boolean(seriesKey);
  let seriesBooks = [];
  if (hasSeries) {
    seriesBooks = STATE.books.filter((x) =>
      normalizeSeriesName(x.series_name || x.series_raw).toLowerCase() === seriesKey.toLowerCase()
    );
  }

  // Sort series books naturally by volume or title
  seriesBooks.sort((a, c) => (a.series_raw || a.title).localeCompare(c.series_raw || c.title, "ko", { numeric: true }));

  const ruaReadMap = new Map();
  const riaReadMap = new Map();
  for (const r of STATE.reading_logs) {
    if (r.child === "rua") ruaReadMap.set(r.book_id, (ruaReadMap.get(r.book_id) || 0) + (r.repeat_count || 1));
    if (r.child === "ria") riaReadMap.set(r.book_id, (riaReadMap.get(r.book_id) || 0) + (r.repeat_count || 1));
  }

  const reactionTags = ["😍 대박책", "🤣 빵터짐", "🔁 또읽음", "💪 워카늘리기", "😴 조금어려움"];

  const modal = document.getElementById("book-detail-modal");
  const content = document.getElementById("book-detail-content");
  modal.classList.remove("hidden");

  content.innerHTML = `
    <div class="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
      <div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="px-2 py-0.5 rounded-md text-xs font-extrabold ${b.language === "ko" ? "bg-emerald-100 text-emerald-800" : "bg-blue-100 text-blue-800"}">
            ${b.language === "ko" ? `📗 한글책 ${getKoreanLevelLabel(b.j_stage)}` : `📘 영어책 ${getShortIntegratedBadge(b.ar_level, b.j_stage)}`}
          </span>
          <span class="text-xs font-bold text-slate-500">${escapeHtml(b.category || "창작/명작")}</span>
          ${b.series_name ? `<span class="text-xs font-extrabold text-indigo-600">📚 시리즈: ${escapeHtml(b.series_name)}</span>` : ""}
        </div>
        <h3 class="text-lg font-black text-slate-900 mt-1">${escapeHtml(b.title)}</h3>
        <div class="text-xs text-slate-500 mt-0.5">
          작가: ${escapeHtml(b.author || "-")} · 출판사: ${escapeHtml(b.publisher || "-")} · ${b.total_pages || 0}쪽
        </div>
      </div>
      <button onclick="closeBookDetailModal()" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-extrabold text-slate-700">닫기 ✕</button>
    </div>

    <!-- 기록 수정 / 메모 / 날짜 변경 -->
    ${log ? `
      <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
        <div class="flex items-center justify-between">
          <span class="text-xs font-extrabold text-slate-800">📝 독서 기록 & 아이 반응 메모 (${log.child === "rua" ? "🌙 달빛루아" : "⭐ 별빛리아"})</span>
          ${STATE.role === "parent" ? `<button onclick="deleteReadingLog(${log.id})" class="text-xs font-bold text-rose-600 hover:underline">이 기록 삭제</button>` : ""}
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div>
            <label class="text-[11px] font-bold text-slate-500">읽은 날짜</label>
            <input type="date" id="detail-log-date" value="${log.read_date}" class="w-full mt-0.5 px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
          </div>
          <div>
            <label class="text-[11px] font-bold text-slate-500">읽은 쪽수</label>
            <input type="number" id="detail-log-pages" value="${log.pages_read}" class="w-full mt-0.5 px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
          </div>
          <div>
            <label class="text-[11px] font-bold text-slate-500">반복(다독) 횟수</label>
            <input type="number" id="detail-log-repeat" value="${log.repeat_count || 1}" class="w-full mt-0.5 px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
          </div>
          <div>
            <label class="text-[11px] font-bold text-slate-500">${b.language === "en" ? "AR 지수" : "단계"}</label>
            <input type="text" id="detail-log-level" value="${b.language === "en" ? (log.ar_level || J_TO_AR_DEFAULT[log.j_stage] || 1.5) : (log.j_stage || "JK3")}" class="w-full mt-0.5 px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
          </div>
        </div>
        <div class="flex flex-wrap gap-1 pt-1">
          ${reactionTags.map((tag) => `
            <button type="button" onclick="document.getElementById('detail-log-tag').value='${tag}'" class="px-2.5 py-1 rounded-lg text-[11px] font-bold border bg-white hover:bg-rose-50 text-slate-700 border-slate-300">
              ${tag}
            </button>
          `).join("")}
          <input type="text" id="detail-log-tag" value="${escapeHtml(log.reaction_tag || "")}" placeholder="선택된 반응 태그" class="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-bold w-32 bg-white" />
        </div>
        <div class="flex gap-2">
          <input type="text" id="detail-log-memo" value="${escapeHtml(log.memo || "")}" placeholder="이 책에 대한 루아/리아의 반응이나 포트폴리오 메모를 남겨보세요..." class="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white" />
          <button onclick="saveDetailLogChanges(${log.id}, '${b.language}')" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shrink-0">
            저장
          </button>
        </div>
      </div>
    ` : ""}

    <!-- 시리즈가 있는 책에만 시리즈 전체 보기 표시 -->
    ${hasSeries ? `
    <div class="space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 class="text-sm font-extrabold text-slate-900">
            📚 이 시리즈 도서 현황 (${escapeHtml(seriesKey || b.title)} · 내 도서관 ${seriesBooks.length}권)
          </h4>
          <p class="text-[11px] text-slate-500">루아와 리아가 각각 읽은 권(✅)과 아직 안 읽은 권(⬜)을 확인하고 바로 읽음 처리를 할 수 있습니다.</p>
        </div>
        <button onclick="searchExternalSeriesBooks('${escapeJs(seriesKey)}', '${escapeJs(b.title)}', '${escapeJs(b.author)}')" class="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-extrabold border border-indigo-200">
          🔍 외부 DB에서 이 시리즈의 안 읽은 다른 권 더 찾기
        </button>
      </div>

      <div class="max-h-64 overflow-y-auto space-y-1.5 pr-1">
        ${seriesBooks.map((sb) => {
          const ruaCnt = ruaReadMap.get(sb.id) || 0;
          const riaCnt = riaReadMap.get(sb.id) || 0;
          return `
            <div class="p-2.5 rounded-xl border ${sb.id === b.id ? "border-indigo-500 bg-indigo-50/40" : "border-slate-200 bg-white"} flex items-center justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="text-xs font-extrabold text-slate-900 truncate">
                  ${escapeHtml(sb.title)} <span class="font-normal text-slate-400">(${sb.total_pages}쪽)</span>
                </div>
                <div class="flex items-center gap-2 mt-1 text-[11px]">
                  <span class="${ruaCnt > 0 ? "text-emerald-700 font-extrabold" : "text-slate-400"}">
                    ${ruaCnt > 0 ? `✅ 루아 읽음 (${ruaCnt}회)` : "⬜ 루아 미독"}
                  </span>
                  <span class="${riaCnt > 0 ? "text-emerald-700 font-extrabold" : "text-slate-400"}">
                    ${riaCnt > 0 ? `✅ 리아 읽음 (${riaCnt}회)` : "⬜ 리아 미독"}
                  </span>
                </div>
              </div>
              <button onclick="enqueueExistingBook(${sb.id}, true); closeBookDetailModal();" class="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-indigo-600 text-white text-[11px] font-extrabold shrink-0">
                + 오늘 완독 추가
              </button>
            </div>
          `;
        }).join("")}
      </div>

      <!-- 외부 API에서 찾은 동일 시리즈 미독 도서 목록 -->
      <div id="external-series-results" class="hidden pt-2 space-y-1.5"></div>
    </div>
    ` : ""}
  `;
}

function closeBookDetailModal() {
  document.getElementById("book-detail-modal").classList.add("hidden");
}

async function saveDetailLogChanges(logId, lang) {
  const read_date = document.getElementById("detail-log-date").value;
  const pages_read = parseInt(document.getElementById("detail-log-pages").value, 10) || 0;
  const repeat_count = parseInt(document.getElementById("detail-log-repeat").value, 10) || 1;
  const lvlVal = document.getElementById("detail-log-level").value;
  const reaction_tag = document.getElementById("detail-log-tag").value;
  const memo = document.getElementById("detail-log-memo").value;

  const log = STATE.reading_logs.find((r) => r.id === logId);
  if (!log) return;

  log.read_date = read_date;
  log.finished_on = read_date;
  log.pages_read = pages_read;
  log.repeat_count = repeat_count;
  log.reaction_tag = reaction_tag;
  log.memo = memo;
  if (lang === "en") {
    log.ar_level = parseFloat(lvlVal) || log.ar_level;
    log.j_stage = arToJStage(log.ar_level);
  } else {
    log.j_stage = lvlVal;
  }

  if (STATE.hasLocalBackend) {
    await fetch("/api/reading/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(log)
    });
  } else {
    persistCustomStateToBrowser();
  }
  updateReadingInSupabase(log);

  showToast("✅ 독서 기록과 메모가 수정되었습니다!");
  closeBookDetailModal();
  refreshAllViews();
}

async function deleteReadingLog(logId) {
  if (STATE.role !== "parent") return;
  if (STATE.hasLocalBackend) {
    await fetch("/api/reading/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: logId })
    });
  }
  const deleted = STATE.reading_logs.find((r) => r.id === logId);
  STATE.reading_logs = STATE.reading_logs.filter((r) => r.id !== logId);
  if (deleted) deleteReadingFromSupabase(deleted);
  persistCustomStateToBrowser();
  showToast("기록이 삭제되었습니다.");
  closeBookDetailModal();
  refreshAllViews();
}

async function searchExternalSeriesBooks(seriesName, title, author) {
  const box = document.getElementById("external-series-results");
  box.classList.remove("hidden");
  box.innerHTML = `<div class="text-xs text-indigo-600 font-bold py-2">⏳ 알라딘·Google Books에서 같은 시리즈의 개별 권차를 찾는 중입니다...</div>`;

  const normalizedSeries = normalizeSeriesName(seriesName);
  const cleanAuthor = String(author || "").replace(/([가-힣])[A-Z]$/, "$1");
  const existingIdentities = new Set(
    STATE.books
      .filter((b) => !normalizedSeries || normalizeSeriesName(b.series_name || b.series_raw).toLowerCase() === normalizedSeries.toLowerCase())
      .map((b) => getSeriesIdentity(b, normalizedSeries))
  );
  let extBooks = [];

  if (STATE.hasLocalBackend) {
    try {
      const res = await fetch(`/api/lookup/series?series=${encodeURIComponent(normalizedSeries)}&title=${encodeURIComponent(title)}&author=${encodeURIComponent(cleanAuthor)}`);
      if (res.ok) {
        const data = await res.json();
        extBooks = data.external_series_books || [];
      }
    } catch (e) {}
  } else if (STATE.settings.supabase_url && STATE.settings.supabase_anon_key) {
    try {
      const params = new URLSearchParams({ mode: "series", series: normalizedSeries, title, author: cleanAuthor });
      const endpoint = `${STATE.settings.supabase_url.replace(/\/$/, "")}/functions/v1/book-lookup?${params.toString()}`;
      const res = await fetch(endpoint, { headers: supabaseHeaders(STATE.settings.supabase_anon_key) });
      if (res.ok) {
        const data = await res.json();
        extBooks = data.external_series_books || [];
      }
    } catch (e) {}
  } else {
    const q = normalizedSeries || title.replace(/\s*\d+.*$/, "").trim();
    try {
      const gRes = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q + " " + cleanAuthor)}&maxResults=20`);
      if (gRes.ok) {
        const gData = await gRes.json();
        extBooks = (gData.items || []).map((it) => {
          const vi = it.volumeInfo || {};
          return {
            title: vi.title + (vi.subtitle ? `: ${vi.subtitle}` : ""),
            author: (vi.authors || []).join(", "),
            publisher: vi.publisher || "",
            total_pages: Number(vi.pageCount) || 0,
            language: /[가-힣]/.test(vi.title || "") ? "ko" : "en",
            series_name: normalizedSeries
          };
        });
      }
    } catch (e) {}
  }

  // 세트 상품 제외 + 같은 시리즈/같은 권차는 중복 제거 + 내 도서관의 1권·3권은 미독에서 제외
  const queryCompact = normalizedSeries.toLowerCase().replace(/[\s!]/g, "");
  const unreadMap = new Map();
  for (const eb of extBooks) {
    if (!eb.title || /세트|전\s*\d+\s*권|합본|박스|box\s*set/i.test(eb.title)) continue;
    if (queryCompact && /[가-힣]/.test(normalizedSeries)) {
      const titleCompact = eb.title.toLowerCase().replace(/[\s!]/g, "");
      if (!titleCompact.includes(queryCompact)) continue;
    }
    const identity = getSeriesIdentity(eb, normalizedSeries);
    if (existingIdentities.has(identity) || unreadMap.has(identity)) continue;
    unreadMap.set(identity, { ...eb, series_name: normalizedSeries, series_volume: getSeriesVolume(eb) || "" });
  }

  const unreadExt = Array.from(unreadMap.values()).sort((a, b) => {
    const av = getSeriesVolume(a);
    const bv = getSeriesVolume(b);
    if (av !== null && bv !== null) return av - bv;
    return a.title.localeCompare(b.title, "ko", { numeric: true });
  });

  if (unreadExt.length === 0) {
    box.innerHTML = `<div class="text-xs text-slate-500 py-2">내 도서관에 없는 추가 권차를 찾지 못했습니다. (검색어: ${escapeHtml(normalizedSeries)})</div>`;
    return;
  }

  box.innerHTML = `
    <div class="text-xs font-extrabold text-indigo-800 pt-1">✨ 내 도서관에 없는 시리즈 권차 (${unreadExt.length}권)</div>
    ${unreadExt.map((eb, i) => `
      <div class="p-2.5 rounded-xl bg-indigo-50/60 border border-indigo-200 flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="text-xs font-extrabold text-slate-900 truncate">⬜ [미독] ${escapeHtml(eb.title)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(eb.author || "")}${eb.total_pages ? ` · ${eb.total_pages}쪽` : " · 페이지수는 등록 시 확인"}</div>
        </div>
        <button onclick="quickAddExternalSeriesBook(${i})" class="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-extrabold shrink-0">
          + 오늘 읽음 등록
        </button>
      </div>
    `).join("")}
  `;
  window.__lastUnreadExtSeries = unreadExt;
}

async function quickAddExternalSeriesBook(idx) {
  const eb = { ...((window.__lastUnreadExtSeries || [])[idx] || {}) };
  if (!eb.title) return;
  if (!eb.total_pages) {
    const siblings = STATE.books.filter((b) =>
      normalizeSeriesName(b.series_name || b.series_raw).toLowerCase() === normalizeSeriesName(eb.series_name).toLowerCase() && Number(b.total_pages) > 0
    );
    eb.total_pages = siblings.length
      ? Math.round(siblings.reduce((sum, b) => sum + Number(b.total_pages), 0) / siblings.length)
      : 32;
  }
  const item = createQueueItemFromBook(eb);
  await saveQueueItem(item, true);
  closeBookDetailModal();
}

// ============================================================================
// 9. 잠수네 스타일 포트폴리오 & 통계 대시보드 (3월~익년 2월 학년도 기준)
// ============================================================================
function setStatsCategory(cat) {
  STATE.statsCategory = cat;
  ["en", "ko", "intensive", "extensive", "quarter", "studynote"].forEach((c) => {
    const btn = document.getElementById(`stat-tab-${c}`);
    if (!btn) return;
    if (c === cat) {
      btn.className = "flex-1 py-2 px-3 rounded-xl text-xs font-extrabold bg-indigo-600 text-white shadow";
    } else {
      btn.className = "flex-1 py-2 px-3 rounded-xl text-xs font-extrabold text-slate-600 hover:bg-slate-100";
    }
  });
  document.getElementById("stats-drilldown-box").classList.add("hidden");
  renderStatsDashboard();
}

function setStatsMetric(metric) {
  STATE.statsMetric = metric === "books" ? "books" : "pages";
  localStorage.setItem("our_reading_stats_metric", STATE.statsMetric);
  renderStatsDashboard();
}

function setStudyJournalMonth(month) {
  STATE.studyJournalMonth = month;
  renderStatsDashboard();
}

function setStudyNoteView(view) {
  STATE.studyNoteView = view === "average" ? "average" : "total";
  localStorage.setItem("our_reading_study_note_view", STATE.studyNoteView);
  renderStatsDashboard();
}

function renderMonthlyPortfolioJournal(month) {
  const children = STATE.activeChild === "both" ? ["rua", "ria"] : [STATE.activeChild];
  const dates = new Set([
    ...STATE.reading_logs.filter((r) => children.includes(r.child) && (r.read_date || "").slice(0, 7) === month).map((r) => r.read_date),
    ...STATE.listening_logs.filter((l) => children.includes(l.child) && (l.logged_date || "").slice(0, 7) === month).map((l) => l.logged_date),
    ...STATE.daily_study_logs.filter((t) => children.includes(t.child) && (t.study_date || "").slice(0, 7) === month).map((t) => t.study_date),
    ...STATE.daily_study_notes.filter((n) => children.includes(n.child) && (n.study_date || "").slice(0, 7) === month).map((n) => n.study_date)
  ]);
  const sortedDates = Array.from(dates).sort((a, b) => b.localeCompare(a));
  const monthTitle = month ? `${parseInt(month.slice(5, 7), 10)}월` : "선택 월";

  if (!sortedDates.length) {
    return `
      <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h3 class="text-base font-extrabold text-slate-900">📔 ${monthTitle} 포트폴리오 일지</h3>
            <p class="text-[11px] text-slate-500">독서·듣기 기록, 하루 학습시간, 메모가 날짜별로 자동 모입니다.</p>
          </div>
          ${renderJournalMonthSelect(month)}
        </div>
        <div class="py-7 rounded-2xl bg-slate-50 text-center text-xs text-slate-400">이 달에 모아볼 기록이 아직 없습니다.</div>
      </div>
    `;
  }

  const cards = sortedDates.map((date) => {
    const dayChildren = children.map((child) => {
      const books = STATE.reading_logs.filter((r) => r.child === child && r.read_date === date);
      const listens = STATE.listening_logs.filter((l) => l.child === child && l.logged_date === date);
      const times = STATE.daily_study_logs.filter((t) => t.child === child && t.study_date === date);
      const note = STATE.daily_study_notes.find((n) => n.child === child && n.study_date === date)?.memo || "";
      const childName = child === "rua" ? "🌙 달빛루아" : "⭐ 별빛리아";
      const dayLabel = childName;
      const readTimeTotal = times.reduce((sum, t) => sum + (Number(t.minutes) || 0), 0);
      const intTime = listens.filter((l) => l.mode === "intensive").reduce((sum, l) => sum + (Number(l.total_minutes) || Number(l.duration_minutes) || 0), 0);
      const extTime = listens.filter((l) => l.mode === "extensive").reduce((sum, l) => sum + (Number(l.total_minutes) || Number(l.duration_minutes) || 0), 0);

      if (!books.length && !listens.length && !times.length && !note) return "";

      const timeLabels = times.map((t) => `
        <span class="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-800 text-[11px] font-bold">${DAILY_STUDY_CATEGORIES[t.category] || t.category} ${formatMinutes(t.minutes)}</span>
      `).join("");

      const bookRows = books.map((r) => {
        const badge = r.language === "en"
          ? `AR ${r.ar_level || J_TO_AR_DEFAULT[r.j_stage] || "-"}`
          : getKoreanLevelLabel(r.j_stage).split(" (")[0];
        return `
          <div class="flex items-start justify-between gap-2 py-1.5 border-t border-slate-100">
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-800 truncate">${r.language === "en" ? "📘" : "📗"} ${escapeHtml(r.title)}</div>
              <div class="text-[10px] text-slate-500">${escapeHtml(badge)}${r.series_name ? ` · ${escapeHtml(r.series_name)}` : ""}${r.reaction_tag ? ` · ${escapeHtml(r.reaction_tag)}` : ""}</div>
              ${r.memo ? `<div class="text-[11px] text-indigo-700 mt-0.5">💬 ${escapeHtml(r.memo)}</div>` : ""}
            </div>
            <span class="text-[11px] font-extrabold text-slate-600 shrink-0">${formatNumber((Number(r.pages_read) || 0) * (Number(r.repeat_count) || 1))}쪽</span>
          </div>
        `;
      }).join("");

      const listeningRows = listens.map((l) => `
        <div class="flex items-start justify-between gap-2 py-1.5 border-t border-slate-100">
          <div class="min-w-0">
            <div class="text-xs font-bold text-slate-800 truncate">${l.mode === "intensive" ? "🎧 집중듣기" : "📺 흘려듣기"} · ${escapeHtml(l.title)}</div>
            ${l.memo ? `<div class="text-[11px] text-amber-700 mt-0.5">💬 ${escapeHtml(l.memo)}</div>` : ""}
          </div>
          <span class="text-[11px] font-extrabold text-slate-600 shrink-0">${formatMinutes(l.total_minutes || l.duration_minutes)}</span>
        </div>
      `).join("");

      return `
        <div class="${children.length > 1 ? "p-2.5 rounded-xl bg-slate-50" : ""}">
          ${children.length > 1 ? `<div class="text-[11px] font-extrabold text-indigo-700 mb-1">${dayLabel}</div>` : ""}
          <div class="flex flex-wrap gap-1.5 mb-1.5">
            ${timeLabels}
            ${intTime ? `<span class="px-2 py-1 rounded-lg bg-violet-50 text-violet-800 text-[11px] font-bold">듣기 ${formatMinutes(intTime)}</span>` : ""}
            ${extTime ? `<span class="px-2 py-1 rounded-lg bg-amber-50 text-amber-900 text-[11px] font-bold">흘려듣기 ${formatMinutes(extTime)}</span>` : ""}
          </div>
          ${books.length ? `<div class="text-[11px] font-extrabold text-slate-600 mt-1">읽은 책 ${books.length}권</div>${bookRows}` : ""}
          ${listens.length ? `<div class="text-[11px] font-extrabold text-slate-600 mt-1">듣기 기록 ${listens.length}건</div>${listeningRows}` : ""}
          ${note ? `<div class="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-100 text-xs text-amber-950 whitespace-pre-wrap">📝 ${escapeHtml(note)}</div>` : ""}
          ${readTimeTotal + intTime + extTime > 0 ? `<div class="text-right text-[11px] font-black text-indigo-700 mt-2">기록된 학습시간 ${formatMinutes(readTimeTotal + intTime + extTime)}</div>` : ""}
        </div>
      `;
    }).join("");

    return `
      <article class="bg-white rounded-2xl border border-slate-200 shadow-sm p-3.5 space-y-2">
        <h4 class="text-sm font-black text-slate-900">📅 ${date}</h4>
        ${dayChildren}
      </article>
    `;
  }).join("");

  return `
    <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="text-base font-extrabold text-slate-900">📔 ${monthTitle} 포트폴리오 일지</h3>
          <p class="text-[11px] text-slate-500">기록한 책·레벨·듣기·하루 총시간·메모를 날짜별로 모았습니다.</p>
        </div>
        ${renderJournalMonthSelect(month)}
      </div>
      <div class="space-y-2.5">${cards}</div>
    </div>
  `;
}

function renderJournalMonthSelect(selectedMonth) {
  const months = getSchoolYearMonths(STATE.schoolYear);
  return `<select id="portfolio-journal-month" onchange="setStudyJournalMonth(this.value)" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold">
    ${months.map((m) => {
      const mm = parseInt(m.slice(5, 7), 10);
      const yy = m.slice(0, 4);
      return `<option value="${m}" ${m === selectedMonth ? "selected" : ""}>${yy}년 ${mm}월</option>`;
    }).join("")}
  </select>`;
}

function renderStatsDashboard() {
  const area = document.getElementById("stats-content-area");
  const child = getEffectiveChildForStats();
  const childName = child === "rua" ? "달빛루아(초1, 임루아)" : "별빛리아(5세, 임리아)";
  const months = getSchoolYearMonths(STATE.schoolYear);
  const monthLabels = ["3월", "4월", "5월", "6월", "7월", "8월", "9월", "10월", "11월", "12월", "1월", "2월"];

  if (STATE.statsCategory === "en" || STATE.statsCategory === "ko") {
    const lang = STATE.statsCategory;
    const logs = STATE.reading_logs.filter((r) => r.child === child && r.language === lang && months.includes((r.read_date || "").slice(0, 7)));
    const metric = STATE.statsMetric;
    const unit = metric === "books" ? "권" : "쪽";
    const getMetricValue = (r) => metric === "books"
      ? (Number(r.repeat_count) || 1)
      : (Number(r.pages_read) || 0) * (Number(r.repeat_count) || 1);

    // 선택한 단위(쪽수/권수)로 월별·단계별·영역별 모든 수치를 집계
    const monthTotals = months.map((m) =>
      logs.filter((r) => (r.read_date || "").slice(0, 7) === m).reduce((acc, r) => acc + getMetricValue(r), 0)
    );
    const maxMonthVal = Math.max(metric === "books" ? 50 : 4000, ...monthTotals);
    const grandTotalPages = monthTotals.reduce((a, b) => a + b, 0);

    const totalCells = monthTotals.map((v, i) =>
      v > 0 ? `<td onclick="drilldownStats('reading', '${lang}', '${months[i]}')" class="clickable-cell font-black bg-slate-50">${formatNumber(v)}</td>` : `<td class="bg-slate-50 text-slate-400">-</td>`
    ).join("");

    // 1) Level Table & Mobile Quick Summary: English uses AR Buckets exclusively; Korean uses Korean Level 1~7
    let levelTableHtml = "";
    let mobileSummaryCardsHtml = "";

    if (lang === "en") {
      const arBuckets = AR_LEVEL_BUCKETS.map((t) => t.bucketLabel);
      const bucketTotals = [];
      const arRows = arBuckets.map((bLabel) => {
        let rowSum = 0;
        const cells = months.map((m) => {
          const val = logs
            .filter((r) => r.status === "finished" && (r.finished_on || r.read_date || "").slice(0, 7) === m && getArBucketLabel(r.ar_level, r.j_stage) === bLabel)
            .reduce((acc, r) => acc + getMetricValue(r), 0);
          rowSum += val;
          return val > 0
            ? `<td onclick="drilldownStats('reading', 'en', '${m}', '', '', '${bLabel}')" class="clickable-cell">${formatNumber(val)}</td>`
            : `<td class="text-slate-300">-</td>`;
        }).join("");
        bucketTotals.push({ label: bLabel, pages: rowSum });
        return `<tr><td class="font-extrabold text-slate-700 bg-slate-50">${bLabel}</td>${cells}<td class="font-black text-slate-900 bg-slate-50">${rowSum > 0 ? formatNumber(rowSum) : "-"}</td></tr>`;
      }).join("");

      // 아이폰에서도 스크롤 없이 한눈에 보는 AR 레벨별 가로 게이지 바
      mobileSummaryCardsHtml = `
        <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 space-y-2.5">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-extrabold text-slate-900">영어책 · AR 분포</h3>
            <span class="text-xs font-black text-blue-600">총 ${formatNumber(grandTotalPages)}${unit}</span>
          </div>
          <div class="space-y-2">
            ${bucketTotals.filter((b) => b.pages > 0).map((b) => {
              const pct = grandTotalPages > 0 ? Math.round((b.pages / grandTotalPages) * 100) : 0;
              return `
                <div class="space-y-1">
                  <div class="flex justify-between text-xs font-bold">
                    <span class="text-slate-800">${b.label}</span>
                    <span class="text-blue-700">${formatNumber(b.pages)}${unit} (${pct}%)</span>
                  </div>
                  <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div class="h-full bg-blue-600 rounded-full" style="width: ${Math.max(4, pct)}%"></div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      `;

      levelTableHtml = `
        <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5 overflow-x-auto">
          <div class="flex items-center justify-between mb-3">
            <h3 class="text-sm sm:text-base font-extrabold text-slate-900">월별 AR · ${unit}</h3>
            <span class="text-xs text-slate-500">수치를 누르면 책 목록</span>
          </div>
          <table class="w-full jamsune-table">
            <thead>
              <tr>
                <th>AR 레벨</th>
                ${monthLabels.map((ml, i) => `<th onclick="drilldownStats('reading', 'en', '${months[i]}')" class="clickable-cell">${ml}</th>`).join("")}
                <th>계 (${unit})</th>
              </tr>
            </thead>
            <tbody>
              ${arRows}
              <tr>
                <td class="font-black bg-slate-100">총 ${unit}</td>
                ${totalCells}
                <td class="font-black text-indigo-700 bg-slate-100">${formatNumber(grandTotalPages)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      `;
    } else {
      const koStages = [
        { code: "JK7", label: "7단계+ (청소년/교양)" },
        { code: "JK6", label: "6단계 (초등 고학년)" },
        { code: "JK5", label: "5단계 (초등 중학년)" },
        { code: "JK4", label: "4단계 (초등 저학년)" },
        { code: "JK3", label: "3단계 (글밥 그림책)" },
        { code: "JK2", label: "2단계 (일반 그림책)" },
        { code: "JK1", label: "1단계 (짧은 그림책)" },
        { code: "JK-", label: "0단계 (유아 보드북)" }
      ];
      const koBucketTotals = [];
      const stageRows = koStages.map((st) => {
        let rowSum = 0;
        const cells = months.map((m) => {
          const val = logs
            .filter((r) => (r.read_date || "").slice(0, 7) === m && (r.j_stage || "") === st.code)
            .reduce((acc, r) => acc + getMetricValue(r), 0);
          rowSum += val;
          return val > 0
            ? `<td onclick="drilldownStats('reading', 'ko', '${m}', '${st.code}')" class="clickable-cell">${formatNumber(val)}</td>`
            : `<td class="text-slate-300">-</td>`;
        }).join("");
        koBucketTotals.push({ label: st.label, pages: rowSum });
        return `<tr><td class="font-bold text-slate-700 bg-slate-50">${st.label}</td>${cells}<td class="font-black text-slate-900 bg-slate-50">${rowSum > 0 ? formatNumber(rowSum) : "-"}</td></tr>`;
      }).join("");

      mobileSummaryCardsHtml = `
        <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 space-y-2.5">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-extrabold text-slate-900">한글책 · 단계 분포</h3>
            <span class="text-xs font-black text-emerald-600">총 ${formatNumber(grandTotalPages)}${unit}</span>
          </div>
          <div class="space-y-2">
            ${koBucketTotals.filter((b) => b.pages > 0).map((b) => {
              const pct = grandTotalPages > 0 ? Math.round((b.pages / grandTotalPages) * 100) : 0;
              return `
                <div class="space-y-1">
                  <div class="flex justify-between text-xs font-bold">
                    <span class="text-slate-800">${b.label}</span>
                    <span class="text-emerald-700">${formatNumber(b.pages)}${unit} (${pct}%)</span>
                  </div>
                  <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div class="h-full bg-emerald-600 rounded-full" style="width: ${Math.max(4, pct)}%"></div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      `;

      levelTableHtml = `
        <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5 overflow-x-auto">
          <div class="flex items-center justify-between mb-3">
            <h3 class="text-sm sm:text-base font-extrabold text-slate-900">월별 단계 · ${unit}</h3>
            <span class="text-xs text-slate-500">수치를 누르면 책 목록</span>
          </div>
          <table class="w-full jamsune-table">
            <thead>
              <tr>
                <th>한글책 단계</th>
                ${monthLabels.map((ml, i) => `<th onclick="drilldownStats('reading', 'ko', '${months[i]}')" class="clickable-cell">${ml}</th>`).join("")}
                <th>계 (${unit})</th>
              </tr>
            </thead>
            <tbody>
              ${stageRows}
              <tr>
                <td class="font-black bg-slate-100">계</td>
                ${totalCells}
                <td class="font-black text-indigo-700 bg-slate-100">${formatNumber(grandTotalPages)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      `;
    }

    // 2) Category Table (영역별 보기)
    const categories = lang === "en"
      ? ["창작/명작", "사회/역사", "과학", "수학", "예술", "기타"]
      : ["창작/전래/명작", "국어/한자", "사회/역사/철학", "과학", "수학", "예술/스포츠", "백과사전/기타"];

    const catRows = categories.map((cat) => {
      let rowSum = 0;
      const keyToken = cat.split("/")[0];
      const cells = months.map((m) => {
        const val = logs
          .filter((r) => (r.read_date || "").slice(0, 7) === m && (r.category || "").includes(keyToken))
          .reduce((acc, r) => acc + getMetricValue(r), 0);
        rowSum += val;
        return val > 0
          ? `<td onclick="drilldownStats('reading', '${lang}', '${m}', '', '${keyToken}')" class="clickable-cell">${formatNumber(val)}</td>`
          : `<td class="text-slate-300">-</td>`;
      }).join("");
      return `<tr><td class="font-bold text-slate-700 bg-slate-50">${cat}</td>${cells}<td class="font-black text-slate-900 bg-slate-50">${rowSum > 0 ? formatNumber(rowSum) : "-"}</td></tr>`;
    }).join("");

    area.innerHTML = `
      <!-- 월별 막대 그래프 -->
      <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 class="text-base font-extrabold text-slate-900">${lang === "en" ? "영어책" : "한글책"}</h3>
            <p class="text-xs text-slate-500">월별 ${unit} 추이 · 월을 누르면 책 목록</p>
          </div>
          <div class="flex items-center gap-2">
            <div class="flex p-1 rounded-xl bg-slate-100 border border-slate-200">
              <button onclick="setStatsMetric('pages')" class="px-2.5 py-1 rounded-lg text-xs font-extrabold ${metric === "pages" ? "bg-indigo-600 text-white shadow-sm" : "text-slate-600"}">쪽수</button>
              <button onclick="setStatsMetric('books')" class="px-2.5 py-1 rounded-lg text-xs font-extrabold ${metric === "books" ? "bg-indigo-600 text-white shadow-sm" : "text-slate-600"}">권수</button>
            </div>
            <div class="text-sm font-black text-indigo-600">누계 ${formatNumber(grandTotalPages)}${unit}</div>
          </div>
        </div>
        <div class="grid grid-cols-12 gap-1.5 items-end h-44 pt-6 px-2 border-b border-slate-200">
          ${monthTotals.map((val, i) => {
            const pct = Math.min(100, Math.round((val / maxMonthVal) * 100));
            const barColor = lang === "en" ? "bg-rose-500 hover:bg-rose-600" : "bg-emerald-500 hover:bg-emerald-600";
            return `
              <div onclick="drilldownStats('reading', '${lang}', '${months[i]}')" class="cursor-pointer flex flex-col items-center justify-end h-full group">
                <span class="text-[10px] font-bold text-slate-600 mb-1">${val > 0 ? formatNumber(val) : ""}</span>
                <div class="w-full max-w-[28px] rounded-t-lg transition-all ${barColor}" style="height: ${Math.max(val > 0 ? 8 : 2, pct)}%"></div>
              </div>
            `;
          }).join("")}
        </div>
        <div class="grid grid-cols-12 gap-1.5 text-center pt-2">
          ${monthLabels.map((ml, i) => `<button onclick="drilldownStats('reading', '${lang}', '${months[i]}')" class="text-xs font-bold text-slate-600 hover:text-indigo-600">${ml}</button>`).join("")}
        </div>
      </div>

      ${mobileSummaryCardsHtml}

      ${levelTableHtml}

      <!-- 영역별 보기 표 -->
      <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5 overflow-x-auto">
        <h3 class="text-sm sm:text-base font-extrabold text-slate-900 mb-3">${lang === "en" ? "📘 영어책 영역별 보기" : "📗 한글책 영역별 보기"}</h3>
        <table class="w-full jamsune-table">
          <thead>
            <tr>
              <th>영역</th>
              ${monthLabels.map((ml) => `<th>${ml}</th>`).join("")}
              <th>계 (${unit})</th>
            </tr>
          </thead>
          <tbody>
            ${catRows}
            <tr>
              <td class="font-black bg-slate-100">계</td>
              ${totalCells}
              <td class="font-black text-indigo-700 bg-slate-100">${formatNumber(grandTotalPages)}${unit}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  // 집중듣기 / 흘려듣기 통계 탭 (AR · 통합 비교표 레벨 구간 기준)
  if (STATE.statsCategory === "intensive" || STATE.statsCategory === "extensive") {
    const mode = STATE.statsCategory;
    const logs = STATE.listening_logs.filter((l) => l.child === child && l.mode === mode && months.includes((l.logged_date || "").slice(0, 7)));
    const arBuckets = AR_LEVEL_BUCKETS.map((t) => t.bucketLabel);

    const historicalMonths = (((STATE.study_note_history || {})[child] || {})[String(STATE.schoolYear)] || {}).months || {};
    const timeField = mode === "intensive" ? "int_min" : "ext_min";
    const monthTotals = months.map((m) => {
      const history = historicalMonths[m] || {};
      const hasHistory = Object.keys(history).length > 0;
      const monthLogs = logs.filter((l) => (l.logged_date || "").slice(0, 7) === m);
      const loggedBeforeCutoff = monthLogs
        .filter((l) => (l.logged_date || "") <= HISTORICAL_TIME_CUTOFF)
        .reduce((sum, l) => sum + (Number(l.total_minutes) || Number(l.duration_minutes) || 0), 0);
      const loggedAfterCutoff = monthLogs
        .filter((l) => (l.logged_date || "") > HISTORICAL_TIME_CUTOFF)
        .reduce((sum, l) => sum + (Number(l.total_minutes) || Number(l.duration_minutes) || 0), 0);
      const fullLoggedTotal = loggedBeforeCutoff + loggedAfterCutoff;
      return hasHistory
        ? Math.max(Number(history[timeField] || 0), loggedBeforeCutoff) + loggedAfterCutoff
        : fullLoggedTotal;
    });
    const grandTotalMin = monthTotals.reduce((a, b) => a + b, 0);

    const stageRows = arBuckets.map((bLabel) => {
      let rowSum = 0;
      const cells = months.map((m) => {
        const historicalStages = mode === "extensive" ? HISTORICAL_EXTENSIVE_STAGE_MINUTES[m] : null;
        const hasHistoricalStages = Boolean(historicalStages);
        const historicalBucketMinutes = hasHistoricalStages
          ? Object.entries(historicalStages)
              .filter(([legacyStage]) => getArBucketLabel(null, legacyStage) === bLabel)
              .reduce((sum, [, minutes]) => sum + minutes, 0)
          : 0;
        const loggedMinutes = logs
          .filter((l) => (l.logged_date || "").slice(0, 7) === m &&
            getArBucketLabel(l.ar_level, l.j_stage) === bLabel &&
            (!hasHistoricalStages || (l.logged_date || "") > HISTORICAL_TIME_CUTOFF))
          .reduce((acc, l) => acc + (Number(l.total_minutes) || Number(l.duration_minutes) || 0), 0);
        const val = historicalBucketMinutes + loggedMinutes;
        rowSum += val;
        return val > 0
          ? `<td onclick="drilldownStats('listening', '${mode}', '${m}', '', '', '${bLabel}')" class="clickable-cell">${formatMinutes(val)}</td>`
          : `<td class="text-slate-300">-</td>`;
      }).join("");
      return `<tr><td class="font-bold bg-slate-50">${bLabel}</td>${cells}<td class="font-black bg-slate-50">${rowSum > 0 ? formatMinutes(rowSum) : "-"}</td></tr>`;
    }).join("");

    area.innerHTML = `
      <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5 overflow-x-auto">
        <div class="flex items-center justify-between mb-3">
          <h3 class="text-base font-extrabold text-slate-900">
            ${mode === "intensive" ? "집중듣기" : "흘려듣기"}
          </h3>
          <span class="text-sm font-black text-indigo-600">누계 ${formatMinutes(grandTotalMin)}</span>
        </div>
        <p class="text-[11px] text-slate-500 mb-2">기존 흘려듣기 PDF의 월별·단계별 합계와 이후 개별 기록을 함께 표시합니다. PDF 합계는 월 단위 통계이며, 개별 제목으로 복원되지는 않습니다.</p>
        <table class="w-full jamsune-table">
          <thead>
            <tr>
              <th>AR 레벨 구간</th>
              ${monthLabels.map((ml) => `<th>${ml}</th>`).join("")}
              <th>계 (시간)</th>
            </tr>
          </thead>
          <tbody>
            ${stageRows}
            <tr>
              <td class="font-black bg-slate-100">총시간</td>
              ${monthTotals.map((v, i) => v > 0 ? `<td onclick="drilldownStats('listening', '${mode}', '${months[i]}')" class="clickable-cell font-black bg-slate-50">${formatMinutes(v)}</td>` : `<td class="bg-slate-50 text-slate-300">-</td>`).join("")}
              <td class="font-black text-indigo-700 bg-slate-100">${formatMinutes(grandTotalMin)}</td>
            </tr>
            <tr>
              <td class="font-bold bg-slate-50">일평균 시간</td>
              ${monthTotals.map((v) => `<td class="text-slate-600 bg-slate-50">${v > 0 ? formatMinutes(Math.round(v / 30)) : "-"}</td>`).join("")}
              <td class="font-bold text-slate-800 bg-slate-50">${grandTotalMin > 0 ? formatMinutes(Math.round(grandTotalMin / 300)) : "-"}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  // 분기별 책단계 분석 & 한글책:영어책 비율 (영어책은 AR 레벨 구간 기준)
  if (STATE.statsCategory === "quarter") {
    const unit = STATE.statsMetric === "books" ? "권" : "쪽";
    const getMetricValue = (r) => STATE.statsMetric === "books"
      ? (Number(r.repeat_count) || 1)
      : (Number(r.pages_read) || 0) * (Number(r.repeat_count) || 1);
    const quarters = [
      { label: "3월~5월", months: [months[0], months[1], months[2]] },
      { label: "6월~8월", months: [months[3], months[4], months[5]] },
      { label: "9월~11월", months: [months[6], months[7], months[8]] },
      { label: "12월~2월", months: [months[9], months[10], months[11]] }
    ];

    const koLogs = STATE.reading_logs.filter((r) => r.child === child && r.language === "ko");
    const enLogs = STATE.reading_logs.filter((r) => r.child === child && r.language === "en");

    const koStages = [
      { code: "JK7", label: "7단계+" },
      { code: "JK6", label: "6단계" },
      { code: "JK5", label: "5단계" },
      { code: "JK4", label: "4단계" },
      { code: "JK3", label: "3단계" },
      { code: "JK2", label: "2단계" },
      { code: "JK1", label: "1단계" },
      { code: "JK-", label: "0단계" }
    ];
    const arBuckets = AR_LEVEL_BUCKETS.map((t) => t.bucketLabel);

    const koQTotals = quarters.map((q) =>
      koLogs.filter((r) => q.months.includes((r.read_date || "").slice(0, 7))).reduce((a, r) => a + getMetricValue(r), 0)
    );
    const enQTotals = quarters.map((q) =>
      enLogs.filter((r) => q.months.includes((r.read_date || "").slice(0, 7))).reduce((a, r) => a + getMetricValue(r), 0)
    );

    const koQuarterRows = koStages.map((st) => {
      const cols = quarters.map((q, qi) => {
        const val = koLogs
          .filter((r) => q.months.includes((r.read_date || "").slice(0, 7)) && (r.j_stage || "") === st.code)
          .reduce((a, r) => a + getMetricValue(r), 0);
        const pct = koQTotals[qi] > 0 && val > 0 ? `${Math.round((val / koQTotals[qi]) * 100)}%` : "-";
        return `<td>${val > 0 ? formatNumber(val) : "-"}</td><td class="text-slate-500">${pct}</td>`;
      }).join("");
      return `<tr><td class="font-bold bg-slate-50">${st.label}</td>${cols}</tr>`;
    }).join("");

    const enQuarterRows = arBuckets.map((bLabel) => {
      const cols = quarters.map((q, qi) => {
        const val = enLogs
          .filter((r) => q.months.includes((r.read_date || "").slice(0, 7)) && getArBucketLabel(r.ar_level, r.j_stage) === bLabel)
          .reduce((a, r) => a + getMetricValue(r), 0);
        const pct = enQTotals[qi] > 0 && val > 0 ? `${Math.round((val / enQTotals[qi]) * 100)}%` : "-";
        return `<td>${val > 0 ? formatNumber(val) : "-"}</td><td class="text-slate-500">${pct}</td>`;
      }).join("");
      return `<tr><td class="font-bold bg-slate-50">${bLabel}</td>${cols}</tr>`;
    }).join("");

    area.innerHTML = `
      <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5 overflow-x-auto space-y-4">
        <h3 class="text-base font-extrabold text-slate-900">분기별 독서</h3>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <table class="w-full jamsune-table">
            <thead>
              <tr>
                <th>한글책 단계</th>
                <th colspan="2">3월~5월</th>
                <th colspan="2">6월~8월</th>
                <th colspan="2">9월~11월</th>
                <th colspan="2">12월~2월</th>
              </tr>
            </thead>
            <tbody>
              ${koQuarterRows}
              <tr class="font-black bg-slate-50">
                <td>총 ${unit}</td>
                ${koQTotals.map((t) => `<td>${t > 0 ? formatNumber(t) : "-"}</td><td>${t > 0 ? "100%" : "-"}</td>`).join("")}
              </tr>
              <tr class="font-extrabold bg-indigo-50/60 text-indigo-800">
                <td>한글책 : 영어책</td>
                ${koQTotals.map((kt, qi) => `<td colspan="2">${kt > 0 ? `1 : ${(enQTotals[qi] / kt).toFixed(1)}` : "-"}</td>`).join("")}
              </tr>
            </tbody>
          </table>

          <table class="w-full jamsune-table">
            <thead>
              <tr>
                <th>영어책 AR 레벨</th>
                <th colspan="2">3월~5월</th>
                <th colspan="2">6월~8월</th>
                <th colspan="2">9월~11월</th>
                <th colspan="2">12월~2월</th>
              </tr>
            </thead>
            <tbody>
              ${enQuarterRows}
              <tr class="font-black bg-slate-50">
                <td>총 ${unit}</td>
                ${enQTotals.map((t) => `<td>${t > 0 ? formatNumber(t) : "-"}</td><td>${t > 0 ? "100%" : "-"}</td>`).join("")}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
    return;
  }

  // 연간 학습노트 (연간 총시간 & 일평균 시간 - 잠수네 포트폴리오 연간레포트.pdf 재현)
  if (STATE.statsCategory === "studynote") {
    const histObj = (((STATE.study_note_history || {})[child] || {})[String(STATE.schoolYear)] || {}).months || {};
    if (!months.includes(STATE.studyJournalMonth)) {
      STATE.studyJournalMonth = months.includes(STATE.activeDate.slice(0, 7)) ? STATE.activeDate.slice(0, 7) : months[0];
    }
    const journalMonth = STATE.studyJournalMonth;

    const monthData = months.map((m) => {
      const h = histObj[m] || {};
      // PDF/Excel monthly totals cover records through the migration cutoff.
      // Add newly entered day totals and listening sessions after that date only.
      const hasHistoricalMonth = Boolean(h && Object.keys(h).length);
      const isNewDate = (date) => !hasHistoricalMonth || date > HISTORICAL_TIME_CUTOFF;
      const dailyRows = STATE.daily_study_logs.filter((x) => x.child === child && x.study_date.slice(0, 7) === m && isNewDate(x.study_date));
      const dailySum = (category) => dailyRows
        .filter((x) => x.category === category)
        .reduce((sum, x) => sum + (Number(x.minutes) || 0), 0);
      const liveListenSum = (mode, afterCutoff) => STATE.listening_logs
        .filter((l) => l.child === child && l.mode === mode && (l.logged_date || "").slice(0, 7) === m &&
          (hasHistoricalMonth ? ((l.logged_date > HISTORICAL_TIME_CUTOFF) === afterCutoff) : true))
        .reduce((sum, l) => sum + (Number(l.total_minutes) || Number(l.duration_minutes) || 0), 0);
      const oldInt = liveListenSum("intensive", false);
      const oldExt = liveListenSum("extensive", false);
      const newInt = hasHistoricalMonth ? liveListenSum("intensive", true) : 0;
      const newExt = hasHistoricalMonth ? liveListenSum("extensive", true) : 0;

      const newDays = new Set([
        ...STATE.reading_logs.filter((r) => r.child === child && (r.read_date || "").slice(0, 7) === m && isNewDate(r.read_date)).map((r) => r.read_date),
        ...STATE.listening_logs.filter((l) => l.child === child && (l.logged_date || "").slice(0, 7) === m && isNewDate(l.logged_date)).map((l) => l.logged_date),
        ...dailyRows.map((x) => x.study_date)
      ]);

      const days = Number(h.days || 0) + newDays.size;
      const ext_min = Math.max(Number(h.ext_min || 0), oldExt) + newExt;
      const int_min = Math.max(Number(h.int_min || 0), oldInt) + newInt;
      const en_read_min = Number(h.en_read_min || 0) + dailySum("en_reading");
      const etc_min = Number(h.etc_min || 0) + dailySum("other");
      const en_sub = ext_min + int_min + en_read_min + etc_min;
      const ko_read_min = Number(h.ko_read_min || 0) + dailySum("ko_reading");
      const math_min = Number(h.math_min || 0) + dailySum("math");
      const kor_min = Number(h.kor_min || 0) + dailySum("korean");
      const total_min = en_sub + ko_read_min + math_min + kor_min;

      return { m, days, ext_min, int_min, en_read_min, etc_min, en_sub, ko_read_min, math_min, kor_min, total_min };
    });

    const sumField = (f) => monthData.reduce((acc, x) => acc + (x[f] || 0), 0);
    const totalDays = sumField("days");

    const buildStudyRow = (label, field, isAvg = false, highlight = false) => {
      const sumVal = sumField(field);
      const cells = monthData.map((md) => {
        const v = isAvg ? (md.days > 0 ? Math.round(md[field] / md.days) : 0) : md[field];
        return `<td class="${highlight ? "font-extrabold text-amber-900 bg-amber-50/40" : ""}">${formatMinutes(v)}</td>`;
      }).join("");
      const totalCell = isAvg
        ? (totalDays > 0 ? formatMinutes(Math.round(sumVal / totalDays)) : "-")
        : formatMinutes(sumVal);
      return `<tr><td class="font-bold bg-slate-50">${label}</td>${cells}<td class="font-black bg-slate-50 text-amber-900">${totalCell}</td></tr>`;
    };

    const showAverage = STATE.studyNoteView === "average";
    const studyRows = showAverage
      ? `${buildStudyRow("흘려듣기", "ext_min", true)}
         ${buildStudyRow("집중듣기", "int_min", true)}
         ${buildStudyRow("영어책읽기", "en_read_min", true)}
         ${buildStudyRow("기타", "etc_min", true)}
         ${buildStudyRow("영어 소계", "en_sub", true, true)}
         ${buildStudyRow("한글책읽기", "ko_read_min", true)}
         ${buildStudyRow("수학", "math_min", true)}
         ${buildStudyRow("국어", "kor_min", true)}
         ${buildStudyRow("총시간", "total_min", true, true)}`
      : `${buildStudyRow("흘려듣기", "ext_min")}
         ${buildStudyRow("집중듣기", "int_min")}
         ${buildStudyRow("영어책읽기", "en_read_min")}
         ${buildStudyRow("기타", "etc_min")}
         ${buildStudyRow("영어 소계", "en_sub", false, true)}
         ${buildStudyRow("한글책읽기", "ko_read_min")}
         ${buildStudyRow("수학", "math_min")}
         ${buildStudyRow("국어", "kor_min")}
         ${buildStudyRow("총시간", "total_min", false, true)}`;

    area.innerHTML = `
      <!-- 통합 학습노트: 총시간 / 일평균을 같은 블록 안에서 전환 -->
      <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5 overflow-x-auto">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 class="text-base font-extrabold text-slate-900">학습노트</h3>
          <div class="flex p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button onclick="setStudyNoteView('total')" class="px-3 py-1.5 rounded-lg text-xs font-extrabold ${!showAverage ? "bg-indigo-600 text-white shadow-sm" : "text-slate-600"}">총시간</button>
            <button onclick="setStudyNoteView('average')" class="px-3 py-1.5 rounded-lg text-xs font-extrabold ${showAverage ? "bg-indigo-600 text-white shadow-sm" : "text-slate-600"}">일평균</button>
          </div>
        </div>
        <table class="w-full jamsune-table">
          <thead>
            <tr>
              <th>구분</th>
              ${monthLabels.map((ml) => `<th>${ml}</th>`).join("")}
              <th>${showAverage ? `연간 평균 (${totalDays}일)` : "연간 누계"}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="font-bold text-amber-800 bg-slate-50">기록일수</td>
              ${monthData.map((md) => `<td class="text-amber-800 font-bold">${md.days > 0 ? `${md.days}일` : "-"}</td>`).join("")}
              <td class="font-black text-amber-800 bg-slate-50">${showAverage ? `총 ${totalDays}일` : `${totalDays}일`}</td>
            </tr>
            ${studyRows}
          </tbody>
        </table>
      </div>

      <!-- 마지막 블록: 날짜별 독서·듣기·하루 총시간·메모를 월별로 모아보는 포트폴리오 일지 -->
      ${renderMonthlyPortfolioJournal(journalMonth)}
    `;
  }
}

function drilldownStats(type, langOrMode, yearMonth, stage = "", catToken = "", arBucket = "") {
  const child = getEffectiveChildForStats();
  const box = document.getElementById("stats-drilldown-box");
  const titleEl = document.getElementById("stats-drilldown-title");
  const listEl = document.getElementById("stats-drilldown-list");
  box.classList.remove("hidden");

  if (type === "reading") {
    const items = STATE.reading_logs.filter((r) => {
      if (r.child !== child || r.language !== langOrMode) return false;
      if (yearMonth && (r.read_date || "").slice(0, 7) !== yearMonth) return false;
      if (stage && (r.j_stage || "") !== stage) return false;
      if (catToken && !(r.category || "").includes(catToken)) return false;
      if (arBucket && getArBucketLabel(r.ar_level, r.j_stage) !== arBucket) return false;
      return true;
    });
    titleEl.textContent = `📖 ${yearMonth} ${arBucket || stage || catToken || "전체"} 읽은 책 목록 (${items.length}건)`;
    listEl.innerHTML = items.map((r) => `
      <div onclick="openBookDetailModal(${r.book_id}, ${r.id})" class="cursor-pointer p-2.5 rounded-xl border border-slate-200 hover:border-indigo-400 flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="text-xs font-extrabold text-slate-900 truncate">[${r.language === "en" ? `AR ${r.ar_level || J_TO_AR_DEFAULT[r.j_stage] || "-"}` : (r.j_stage || "")}] ${escapeHtml(r.title)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(r.series_name || r.publisher || "")} · ${r.read_date}</div>
        </div>
        <div class="text-xs font-black text-indigo-700 shrink-0">${r.pages_read}쪽</div>
      </div>
    `).join("");
  } else {
    const items = STATE.listening_logs.filter((l) => {
      if (l.child !== child || l.mode !== langOrMode) return false;
      if (yearMonth && (l.logged_date || "").slice(0, 7) !== yearMonth) return false;
      if (stage && (l.j_stage || "") !== stage) return false;
      if (arBucket && getArBucketLabel(l.ar_level, l.j_stage) !== arBucket) return false;
      return true;
    });
    titleEl.textContent = `🎧 ${yearMonth} ${arBucket || stage || "전체"} 듣기 목록 (${items.length}건)`;
    listEl.innerHTML = items.map((l) => `
      <div class="p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="text-xs font-extrabold text-slate-900 truncate">[AR~${l.ar_level || JD_TO_AR_DEFAULT[l.j_stage] || J_TO_AR_DEFAULT[l.j_stage] || "-"}] ${escapeHtml(l.title)}</div>
          <div class="text-[11px] text-slate-500">${l.logged_date}</div>
        </div>
        <div class="text-xs font-black text-violet-700 shrink-0">${formatMinutes(l.total_minutes || l.duration_minutes)}</div>
      </div>
    `).join("");
  }
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ============================================================================
// 10. 읽은 책 · 듣기 목록 & 시리즈 점검 탭
// ============================================================================
function setHistoryFilter(f) {
  STATE.historyFilter = f;
  STATE.historyLimit = 50;
  ["all", "ko", "en", "intensive", "extensive", "fav"].forEach((k) => {
    const btn = document.getElementById(`hfilter-${k}`);
    if (k === f) {
      btn.className = "px-3 py-1.5 rounded-xl text-xs font-extrabold bg-indigo-600 text-white shadow";
    } else {
      btn.className = "px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-700";
    }
  });
  renderHistoryList(false);
}

function loadMoreHistory() {
  STATE.historyLimit += 50;
  renderHistoryList(false);
}

function renderHistoryList(resetLimit = false) {
  if (resetLimit) STATE.historyLimit = 50;
  const child = getEffectiveChildForStats();
  const syMonths = new Set(getSchoolYearMonths(STATE.schoolYear));
  const monthFilter = document.getElementById("history-month-filter").value;
  const q = (document.getElementById("history-search-input").value || "").trim().toLowerCase();

  let combined = [];

  if (["all", "ko", "en", "fav"].includes(STATE.historyFilter)) {
    for (const r of STATE.reading_logs) {
      if (r.child !== child) continue;
      const ym = (r.read_date || "").slice(0, 7);
      if (!q && !syMonths.has(ym)) continue;
      if (monthFilter && ym.slice(5, 7) !== monthFilter) continue;
      if (STATE.historyFilter === "ko" && r.language !== "ko") continue;
      if (STATE.historyFilter === "en" && r.language !== "en") continue;
      if (STATE.historyFilter === "fav" && !r.reaction_tag && !r.memo) continue;
      if (q && !(
        (r.title || "").toLowerCase().includes(q) ||
        (r.series_name || "").toLowerCase().includes(q) ||
        (r.author || "").toLowerCase().includes(q) ||
        (r.publisher || "").toLowerCase().includes(q) ||
        (r.memo || "").toLowerCase().includes(q)
      )) continue;
      combined.push({ type: "reading", date: r.read_date, item: r });
    }
  }

  if (["all", "intensive", "extensive"].includes(STATE.historyFilter)) {
    for (const l of STATE.listening_logs) {
      if (l.child !== child) continue;
      const ym = (l.logged_date || "").slice(0, 7);
      if (!q && !syMonths.has(ym)) continue;
      if (monthFilter && ym.slice(5, 7) !== monthFilter) continue;
      if (STATE.historyFilter === "intensive" && l.mode !== "intensive") continue;
      if (STATE.historyFilter === "extensive" && l.mode !== "extensive") continue;
      if (q && !((l.title || "").toLowerCase().includes(q) || (l.series_name || "").toLowerCase().includes(q))) continue;
      combined.push({ type: "listening", date: l.logged_date, item: l });
    }
  }

  document.getElementById("history-total-count").textContent = formatNumber(combined.length);
  const slice = combined.slice(0, STATE.historyLimit);
  const moreBtn = document.getElementById("history-more-btn");
  if (combined.length > STATE.historyLimit) moreBtn.classList.remove("hidden");
  else moreBtn.classList.add("hidden");

  const container = document.getElementById("history-list-container");
  container.innerHTML = slice.map((entry) => {
    if (entry.type === "reading") {
      const r = entry.item;
      const badge = r.language === "ko"
        ? `<span class="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-extrabold text-[11px]">📗 한글책 ${getKoreanLevelLabel(r.j_stage).split(" ")[0]}</span>`
        : `<span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-extrabold text-[11px]">📘 ${getShortIntegratedBadge(r.ar_level, r.j_stage)}</span>`;
      return `
        <div onclick="openBookDetailModal(${r.book_id}, ${r.id})" class="cursor-pointer p-3 rounded-2xl border border-slate-200 hover:border-indigo-400 bg-white flex items-center justify-between gap-2 transition">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5">
              ${badge}
              <span class="text-[11px] text-slate-400 font-semibold">${r.read_date}</span>
              ${r.series_name ? `<span class="text-[11px] font-bold text-indigo-600">📚 ${escapeHtml(r.series_name)}</span>` : ""}
              ${r.reaction_tag ? `<span class="text-[11px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-bold">${escapeHtml(r.reaction_tag)}</span>` : ""}
            </div>
            <div class="text-sm font-extrabold text-slate-900 truncate mt-0.5">${escapeHtml(r.title)}</div>
            <div class="text-[11px] text-slate-500 truncate">${escapeHtml(r.author || "")} · ${escapeHtml(r.publisher || "")}</div>
            ${r.memo ? `<div class="text-xs text-indigo-700 font-semibold mt-0.5">💬 ${escapeHtml(r.memo)}</div>` : ""}
          </div>
          <div class="text-right shrink-0">
            <div class="text-xs font-black text-slate-900">${r.pages_read}쪽</div>
            ${normalizeSeriesName(r.series_name || r.series_raw) ? `<div class="text-[10px] text-indigo-600 font-bold mt-0.5">시리즈 보기 →</div>` : ""}
          </div>
        </div>
      `;
    } else {
      const l = entry.item;
      const badge = l.mode === "intensive"
        ? `<span class="px-2 py-0.5 rounded bg-violet-50 text-violet-700 font-extrabold text-[11px]">🎧 집중듣기 AR~${l.ar_level || J_TO_AR_DEFAULT[l.j_stage] || "-"}</span>`
        : `<span class="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-extrabold text-[11px]">📺 흘려듣기 AR~${l.ar_level || JD_TO_AR_DEFAULT[l.j_stage] || "-"}</span>`;
      return `
        <div class="p-3 rounded-2xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              ${badge}
              <span class="text-[11px] text-slate-400 font-semibold">${l.logged_date}</span>
            </div>
            <div class="text-sm font-extrabold text-slate-900 truncate mt-0.5">${escapeHtml(l.title)}</div>
          </div>
          <div class="text-xs font-black text-slate-800 shrink-0">${formatMinutes(l.total_minutes || l.duration_minutes)}</div>
        </div>
      `;
    }
  }).join("");
}

// ============================================================================
// 11. 공통 도서관 & 체크박스 일괄 완독 등록
// ============================================================================
function loadMoreLibrary() {
  STATE.libraryLimit += 50;
  renderLibraryList(false);
}

function renderLibraryList(resetLimit = false) {
  if (resetLimit) STATE.libraryLimit = 50;
  document.getElementById("lib-total-count").textContent = formatNumber(STATE.books.length);

  const q = (document.getElementById("lib-search-input").value || "").trim().toLowerCase();
  const langF = document.getElementById("lib-lang-filter").value;
  const readF = document.getElementById("lib-read-filter").value;

  const ruaReadSet = new Set(STATE.reading_logs.filter((r) => r.child === "rua").map((r) => r.book_id));
  const riaReadSet = new Set(STATE.reading_logs.filter((r) => r.child === "ria").map((r) => r.book_id));

  const filtered = STATE.books.filter((b) => {
    if (langF !== "all" && b.language !== langF) return false;
    if (readF === "unread_ria" && riaReadSet.has(b.id)) return false;
    if (readF === "unread_rua" && ruaReadSet.has(b.id)) return false;
    if (readF === "home" && !b.in_home_library) return false;
    if (q && !(
      (b.title || "").toLowerCase().includes(q) ||
      (b.series_name || "").toLowerCase().includes(q) ||
      (b.author || "").toLowerCase().includes(q) ||
      (b.publisher || "").toLowerCase().includes(q)
    )) return false;
    return true;
  });

  const slice = filtered.slice(0, STATE.libraryLimit);
  const moreBtn = document.getElementById("library-more-btn");
  if (filtered.length > STATE.libraryLimit) moreBtn.classList.remove("hidden");
  else moreBtn.classList.add("hidden");

  const container = document.getElementById("library-list-container");
  container.innerHTML = slice.map((b) => {
    const checked = STATE.selectedLibraryIds.has(b.id);
    const ruaRead = ruaReadSet.has(b.id);
    const riaRead = riaReadSet.has(b.id);
    return `
      <div class="p-3 rounded-2xl border ${checked ? "border-indigo-600 bg-indigo-50/40" : "border-slate-200 bg-white"} flex items-center justify-between gap-2.5">
        <input type="checkbox" ${checked ? "checked" : ""} onchange="toggleLibrarySelect(${b.id}, this.checked)" class="w-4 h-4 rounded text-indigo-600 cursor-pointer shrink-0" />
        <div onclick="openBookDetailModal(${b.id})" class="min-w-0 flex-1 cursor-pointer">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="px-1.5 py-0.5 rounded text-[10px] font-extrabold ${b.language === "ko" ? "bg-emerald-100 text-emerald-800" : "bg-blue-100 text-blue-800"}">
              ${b.language === "ko" ? getKoreanLevelLabel(b.j_stage).split(" ")[0] : getShortIntegratedBadge(b.ar_level, b.j_stage)}
            </span>
            ${b.series_name ? `<span class="text-[11px] font-bold text-indigo-600">📚 ${escapeHtml(b.series_name)}</span>` : ""}
            <span class="text-[10px] ${ruaRead ? "text-emerald-700 font-bold" : "text-slate-400"}">${ruaRead ? "🌙루아읽음✓" : "🌙미독"}</span>
            <span class="text-[10px] ${riaRead ? "text-emerald-700 font-bold" : "text-slate-400"}">${riaRead ? "⭐리아읽음✓" : "⭐미독"}</span>
          </div>
          <div class="text-sm font-extrabold text-slate-900 truncate mt-0.5">${escapeHtml(b.title)}</div>
          <div class="text-[11px] text-slate-500 truncate">${escapeHtml(b.author || "")} · ${escapeHtml(b.publisher || "")} · ${b.total_pages || 0}쪽</div>
        </div>
        <button onclick="enqueueExistingBook(${b.id}, true)" class="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-indigo-600 text-white text-xs font-extrabold shrink-0">
          ⚡ 오늘 완독
        </button>
      </div>
    `;
  }).join("");
}

function toggleLibrarySelect(bookId, isChecked) {
  if (isChecked) STATE.selectedLibraryIds.add(bookId);
  else STATE.selectedLibraryIds.delete(bookId);
  document.getElementById("batch-selected-count").textContent = String(STATE.selectedLibraryIds.size);
  renderLibraryList(false);
}

async function batchCompleteSelectedBooks() {
  if (STATE.selectedLibraryIds.size === 0) {
    showToast("먼저 도서관 목록 왼쪽의 체크박스(☑)를 선택해 주세요.");
    return;
  }
  const ids = Array.from(STATE.selectedLibraryIds);
  for (const id of ids) {
    const book = STATE.books.find((b) => b.id === id);
    if (book) {
      const qItem = createQueueItemFromBook(book);
      await saveQueueItem(qItem, true);
    }
  }
  STATE.selectedLibraryIds.clear();
  document.getElementById("batch-selected-count").textContent = "0";
  showToast(`🎉 선택한 ${ids.length}권이 ${STATE.activeDate} 완독으로 일괄 등록되었습니다!`);
  refreshAllViews();
}

// ============================================================================
// 12. 클라우드(Supabase) 연동 & 8,449건 일괄 업로드 & 백업/복원
// ============================================================================
function populateSettingsInputs() {
  document.getElementById("set-supabase-url").value = STATE.settings.supabase_url || "";
  document.getElementById("set-supabase-key").value = STATE.settings.supabase_anon_key || "";
  document.getElementById("set-aladin-key").value = STATE.settings.aladin_ttb_key || "";
  document.getElementById("set-kakao-key").value = STATE.settings.kakao_rest_key || "";
  document.getElementById("set-google-key").value = STATE.settings.google_books_key || "";
  document.getElementById("set-parent-pin").value = STATE.settings.parent_pin || "0000";
  document.getElementById("set-rua-pin").value = STATE.settings.rua_pin || "1111";
  document.getElementById("set-ria-pin").value = STATE.settings.ria_pin || "2222";
  renderExportRangeOptions();
}

function renderExportRangeOptions() {
  const select = document.getElementById("export-range-select");
  if (!select) return;
  const previous = select.value || "all";
  const years = new Set([STATE.schoolYear, getSchoolYearForDate(getTodayStr()), 2024, 2025, 2026, 2027]);
  Object.keys(STATE.study_note_history || {}).forEach((y) => {
    if (!isNaN(parseInt(y, 10))) years.add(parseInt(y, 10));
  });
  const sortedYears = Array.from(years).filter((y) => Number.isFinite(y)).sort((a, b) => b - a);
  const quarterLabels = ["1분기 (3~5월)", "2분기 (6~8월)", "3분기 (9~11월)", "4분기 (12~2월)"];
  let html = `<option value="all">전체 기록</option>`;
  for (const year of sortedYears) {
    html += `<option value="year:${year}">${year}학년도 1년치 (${year}.03 ~ ${year + 1}.02)</option>`;
    const months = getSchoolYearMonths(year);
    quarterLabels.forEach((label, qi) => {
      html += `<option value="quarter:${year}:${qi + 1}">${year}학년도 ${label}</option>`;
    });
    months.forEach((m) => {
      const yy = m.slice(0, 4);
      const mm = parseInt(m.slice(5, 7), 10);
      html += `<option value="month:${m}">${yy}년 ${mm}월</option>`;
    });
  }
  select.innerHTML = html;
  select.value = Array.from(select.options).some((o) => o.value === previous) ? previous : "all";
}

function getSelectedExportRange() {
  const value = document.getElementById("export-range-select")?.value || "all";
  if (value === "all") {
    return { key: "all", label: "전체 기록", includes: () => true };
  }
  const parts = value.split(":");
  if (parts[0] === "year") {
    const year = parseInt(parts[1], 10);
    const months = getSchoolYearMonths(year);
    return {
      key: `year-${year}`,
      label: `${year}학년도 1년치`,
      includes: (date) => months.includes(String(date || "").slice(0, 7))
    };
  }
  if (parts[0] === "quarter") {
    const year = parseInt(parts[1], 10);
    const qi = Math.max(0, Math.min(3, parseInt(parts[2], 10) - 1));
    const months = getSchoolYearMonths(year).slice(qi * 3, qi * 3 + 3);
    return {
      key: `quarter-${year}-${qi + 1}`,
      label: `${year}학년도 ${qi + 1}분기`,
      includes: (date) => months.includes(String(date || "").slice(0, 7))
    };
  }
  if (parts[0] === "month") {
    const month = parts[1];
    return {
      key: `month-${month}`,
      label: `${month.slice(0, 4)}년 ${parseInt(month.slice(5, 7), 10)}월`,
      includes: (date) => String(date || "").slice(0, 7) === month
    };
  }
  return { key: "all", label: "전체 기록", includes: () => true };
}

function buildExportData() {
  const range = getSelectedExportRange();
  return {
    exported_at: new Date().toISOString(),
    export_range: { key: range.key, label: range.label },
    books: STATE.books,
    reading_logs: STATE.reading_logs.filter((r) => range.includes(r.read_date)),
    listening_logs: STATE.listening_logs.filter((l) => range.includes(l.logged_date)),
    daily_study_logs: STATE.daily_study_logs.filter((x) => range.includes(x.study_date)),
    daily_study_notes: STATE.daily_study_notes.filter((x) => range.includes(x.study_date)),
    media_catalog: STATE.media_catalog,
    study_note_history: STATE.study_note_history
  };
}

async function saveCloudConfig() {
  const url = (document.getElementById("set-supabase-url").value || "").trim().replace(/\/$/, "");
  const key = (document.getElementById("set-supabase-key").value || "").trim();
  STATE.settings.supabase_url = url;
  STATE.settings.supabase_anon_key = key;
  localStorage.setItem("our_reading_supabase_url", url);
  localStorage.setItem("our_reading_supabase_key", key);

  if (STATE.hasLocalBackend) {
    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supabase_url: url, supabase_anon_key: key })
    });
  } else {
    persistCustomStateToBrowser();
  }

  if (!url || !key) {
    showToast("클라우드 설정이 초기화되었습니다 (로컬 모드로 작동).");
    return;
  }
  if (/sb_secret_/i.test(key) || /service_role/i.test(key) || /eyJ.*role.*service/i.test(key)) {
    document.getElementById("supabase-sync-status").textContent = "❌ 이 키는 관리자(secret/service_role) 키입니다. 웹사이트에는 넣을 수 없습니다. Supabase > API Keys에서 Publishable key(또는 anon key)를 복사해 주세요.";
    showToast("관리자 키는 사용할 수 없습니다. Publishable key를 넣어 주세요.");
    return;
  }

  const statusEl = document.getElementById("supabase-sync-status");
  statusEl.textContent = "⏳ Supabase 클라우드 DB 연결 및 테이블 확인 중...";
  try {
    const requiredTables = ["books", "reading_logs", "listening_logs", "daily_study_logs", "daily_study_notes", "media_catalog"];
    const checks = [];
    for (const table of requiredTables) {
      const res = await fetch(`${url}/rest/v1/${table}?select=id&limit=1`, {
        headers: supabaseHeaders(key)
      });
      let detail = "";
      try { detail = (await res.text()).slice(0, 160); } catch (e) {}
      checks.push({ table, status: res.status, ok: res.ok, detail });
    }
    const failed = checks.filter((c) => !c.ok);
    if (failed.length === 0) {
      statusEl.textContent = "✅ Supabase 연결 성공! 6개 테이블도 모두 확인했습니다. 이제 [2️⃣ 잠수네 백업 ... 클라우드 DB로 일괄 업로드]를 누르시면 됩니다.";
      document.getElementById("sync-badge").textContent = "☁️ 클라우드 연결됨";
      await pullFromSupabaseIfAvailable();
      refreshAllViews();
      showToast("☁️ Supabase 연결 및 테이블 확인 완료!");
      return;
    }
    const summary = failed.map((c) => `${c.table}: HTTP ${c.status}${c.detail ? ` (${c.detail})` : ""}`).join(" / ");
    const guess = failed.some((c) => c.detail && c.detail.includes("42501"))
      ? "42501은 테이블 권한(GRANT)이 없다는 뜻입니다. 아래 [📋 Supabase 테이블 생성 SQL 복사하기]를 다시 눌러 최신 SQL을 SQL Editor에서 한 번 더 Run 하세요. (GRANT 구문이 추가되었습니다)"
      : (failed.some((c) => c.status === 401 || c.status === 403)
      ? "401/403은 키 권한 또는 RLS 정책 문제입니다. Publishable(또는 anon) 키를 넣었는지 확인하세요."
      : (failed.some((c) => c.status === 404)
        ? "404는 테이블이 없다는 뜻입니다. SQL을 실행한 Supabase 프로젝트가 지금 연결한 프로젝트와 같은지 확인하세요."
        : "오류 코드를 확인해 주세요."));
    statusEl.textContent = `⚠️ 연결은 되었으나 일부 테이블을 못 읽었습니다 → ${summary} / ${guess}`;
  } catch (e) {
    statusEl.textContent = `❌ 연결 실패: Project URL과 Publishable/Anon Key를 확인해 주세요. (${e.message})`;
  }
}

async function copySupabaseSql() {
  let sql = "";
  try {
    const res = await fetch(new URL("schema.sql", document.baseURI));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    sql = await res.text();
    if (!sql || sql.length < 100) throw new Error("SQL 내용이 비어 있습니다.");
  } catch (e) {
    showToast(`schema.sql을 읽지 못했습니다 (${e.message}). 아래 [SQL 파일 직접 열기]를 눌러 주세요.`);
    return;
  }

  try {
    if (!navigator.clipboard || !window.isSecureContext) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(sql);
    showToast("📋 Supabase 테이블 생성 SQL이 복사되었습니다! Supabase > SQL Editor에 붙여넣고 Run을 누르세요.");
  } catch (e) {
    // Clipboard permission can be blocked by the browser. Fall back to select + copy.
    let copied = false;
    try {
      const textarea = document.createElement("textarea");
      textarea.value = sql;
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);
      copied = document.execCommand("copy");
      document.body.removeChild(textarea);
    } catch (e2) {
      copied = false;
    }
    if (copied) {
      showToast("📋 SQL을 복사했습니다! Supabase > SQL Editor에 붙여넣고 Run을 누르세요.");
    } else {
      window.open(new URL("schema.sql", document.baseURI).href, "_blank");
      showToast("클립보드를 사용할 수 없어 SQL 파일을 새 탭에 열었습니다. 내용을 모두 선택해 복사하세요.");
    }
  }
}

async function uploadAllSeedToSupabase() {
  const url = (STATE.settings.supabase_url || "").replace(/\/$/, "");
  const key = STATE.settings.supabase_anon_key || "";
  if (!url || !key) {
    showToast("먼저 Supabase Project URL과 Anon Key를 입력하고 저장해 주세요.");
    return;
  }

  const statusEl = document.getElementById("supabase-sync-status");
  const headers = supabaseHeaders(key, "resolution=merge-duplicates");

  try {
    // 1. Upload shared books in chunks of 400
    statusEl.textContent = `⏳ 1/7: 공통 도서관(${STATE.books.length}권) 클라우드 업로드 중...`;
    const bookRows = STATE.books.map((b) => ({
      id: b.id,
      isbn13: b.isbn13 || "",
      title: b.title,
      language: b.language,
      j_stage: b.j_stage || "",
      ar_level: b.ar_level,
      lexile: b.lexile || "",
      word_count: b.word_count || 0,
      total_pages: b.total_pages || 0,
      author: b.author || "",
      publisher: b.publisher || "",
      series_name: b.series_name || "",
      series_raw: b.series_raw || "",
      series_volume: b.series_volume || "",
      category: b.category || "창작/명작",
      in_home_library: Boolean(b.in_home_library),
      cover_url: b.cover_url || ""
    }));
    await postChunksToSupabase(`${url}/rest/v1/books`, bookRows, 400, headers, statusEl, "공통 도서관");

    // 2. Upload reading_logs in chunks of 400
    statusEl.textContent = `⏳ 2/7: 독서 기록(${STATE.reading_logs.length}건) 클라우드 업로드 중...`;
    const readRows = STATE.reading_logs.map((r) => ({
      id: r.id,
      child: r.child,
      book_id: r.book_id,
      language: r.language,
      title: r.title,
      author: r.author || "",
      publisher: r.publisher || "",
      series_name: r.series_name || "",
      series_raw: r.series_raw || "",
      j_stage: r.j_stage || "",
      ar_level: r.ar_level,
      word_count: r.word_count || 0,
      category: r.category || "",
      pages_read: r.pages_read || 0,
      total_pages: r.total_pages || 0,
      repeat_count: r.repeat_count || 1,
      status: r.status || "finished",
      read_date: r.read_date,
      finished_on: r.finished_on || r.read_date,
      evaluation: r.evaluation || "",
      reaction_tag: r.reaction_tag || "",
      memo: r.memo || ""
    }));
    await postChunksToSupabase(`${url}/rest/v1/reading_logs`, readRows, 400, headers, statusEl, "독서 기록");

    // 3. Upload listening_logs in chunks of 400
    statusEl.textContent = `⏳ 3/7: 집중·흘려듣기 기록(${STATE.listening_logs.length}건) 클라우드 업로드 중...`;
    const listRows = STATE.listening_logs.map((l) => ({
      id: l.id,
      child: l.child,
      mode: l.mode,
      book_id: l.book_id || null,
      title: l.title,
      series_name: l.series_name || "",
      j_stage: l.j_stage || "",
      ar_level: l.ar_level,
      category: l.category || "",
      rating_grade: l.rating_grade || "",
      duration_minutes: l.duration_minutes || 0,
      repeat_count: l.repeat_count || 1,
      total_minutes: l.total_minutes || l.duration_minutes || 0,
      pages: l.pages || 0,
      logged_date: l.logged_date,
      evaluation: l.evaluation || "",
      memo: l.memo || ""
    }));
    await postChunksToSupabase(`${url}/rest/v1/listening_logs`, listRows, 400, headers, statusEl, "듣기 기록");

    // 4. Upload new daily study time totals
    statusEl.textContent = `⏳ 4/7: 하루 학습시간(${STATE.daily_study_logs.length}건) 업로드 중...`;
    const dailyRows = STATE.daily_study_logs.map((x) => ({
      id: x.id,
      child: x.child,
      study_date: x.study_date,
      category: x.category,
      minutes: x.minutes || 0,
      updated_at: x.updated_at || new Date().toISOString()
    }));
    await postChunksToSupabase(`${url}/rest/v1/daily_study_logs?on_conflict=child,study_date,category`, dailyRows, 400, headers, statusEl, "하루 학습시간");

    // 5. Upload media_catalog
    statusEl.textContent = `⏳ 5/7: 추천 애니/영화 카탈로그(${STATE.media_catalog.length}건) 업로드 중...`;
    await postChunksToSupabase(`${url}/rest/v1/media_catalog`, STATE.media_catalog, 400, headers, statusEl, "미디어 카탈로그");

    // 6. Upload date-based notes
    statusEl.textContent = `⏳ 6/7: 일별 메모(${STATE.daily_study_notes.length}건) 업로드 중...`;
    const noteRows = STATE.daily_study_notes.map((note) => ({
      id: note.id,
      child: note.child,
      study_date: note.study_date,
      memo: note.memo || "",
      updated_at: note.updated_at || new Date().toISOString()
    }));
    await postChunksToSupabase(`${url}/rest/v1/daily_study_notes?on_conflict=child,study_date`, noteRows, 400, headers, statusEl, "일별 메모");

    // 7. Store historical monthly portfolio summaries that were imported from PDFs.
    statusEl.textContent = "⏳ 7/7: 기존 월별 포트폴리오 요약 업로드 중...";
    const settingRows = [{ key: "study_note_history", value: JSON.stringify(STATE.study_note_history || {}) }];
    await postChunksToSupabase(`${url}/rest/v1/app_settings?on_conflict=key`, settingRows, 400, headers, statusEl, "기존 월별 통계");

    statusEl.textContent = `🎉 업로드 완료! 도서 ${STATE.books.length}권, 독서기록 ${STATE.reading_logs.length}건, 듣기기록 ${STATE.listening_logs.length}건, 하루 학습시간 ${STATE.daily_study_logs.length}건, 일별 메모 ${STATE.daily_study_notes.length}건이 Supabase에 저장되었습니다!`;
    showToast("🎉 백업 기록, 하루 학습시간, 일별 메모를 클라우드 DB에 저장했습니다!");
  } catch (e) {
    statusEl.textContent = `❌ 업로드 중 오류 발생: ${e.message}`;
  }
}

async function postChunksToSupabase(endpoint, rows, chunkSize, headers, statusEl, label) {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    statusEl.textContent = `⏳ ${label} 업로드 중... (${Math.min(i + chunk.length, rows.length)} / ${rows.length})`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(chunk)
    });
    if (!res.ok) {
      const err = await res.text();
      throw new Error(`${label} 업로드 실패: ${err}`);
    }
  }
}

async function fetchAllSupabaseRows(table, order, key) {
  const rows = [];
  const pageSize = 1000;
  const maxRows = 100000;
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const params = new URLSearchParams({ select: "*", order, limit: String(pageSize), offset: String(offset) });
    const response = await fetch(`${(STATE.settings.supabase_url || "").replace(/\/$/, "")}/rest/v1/${table}?${params}`, {
      headers: supabaseHeaders(key)
    });
    if (!response.ok) throw new Error(`Supabase ${table} 조회 실패 (HTTP ${response.status})`);
    const page = await response.json();
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

async function pullFromSupabaseIfAvailable() {
  const url = (STATE.settings.supabase_url || "").replace(/\/$/, "");
  const key = STATE.settings.supabase_anon_key || "";
  if (!url || !key) return;
  try {
    const [bData, rData, lData, dData, nData, mData, settingsData] = await Promise.all([
      fetchAllSupabaseRows("books", "id.desc", key),
      fetchAllSupabaseRows("reading_logs", "read_date.desc,id.desc", key),
      fetchAllSupabaseRows("listening_logs", "logged_date.desc,id.desc", key),
      fetchAllSupabaseRows("daily_study_logs", "study_date.desc,id.desc", key),
      fetchAllSupabaseRows("daily_study_notes", "study_date.desc,id.desc", key),
      fetchAllSupabaseRows("media_catalog", "id.asc", key),
      (async () => {
        const params = new URLSearchParams({ select: "key,value", key: "eq.study_note_history", limit: "1" });
        const response = await fetch(`${url}/rest/v1/app_settings?${params}`, { headers: supabaseHeaders(key) });
        if (!response.ok) throw new Error(`Supabase app_settings 조회 실패 (HTTP ${response.status})`);
        return response.json();
      })()
    ]);
    const historySetting = settingsData.find((x) => x.key === "study_note_history");
    if (historySetting?.value) {
      try { STATE.study_note_history = JSON.parse(historySetting.value); } catch (e) {}
    }
    STATE.books = bData;
    STATE.reading_logs = rData;
    STATE.listening_logs = lData;
    STATE.daily_study_logs = dData;
    STATE.daily_study_notes = nData;
    STATE.media_catalog = mData;
    document.getElementById("sync-badge").textContent = "☁️ 클라우드 동기화됨";
  } catch (e) {}
}

async function syncDailyStudyToSupabase(entry) {
  const url = (STATE.settings.supabase_url || "").replace(/\/$/, "");
  const key = STATE.settings.supabase_anon_key || "";
  if (!url || !key || !entry) return;
  try {
    await fetch(`${url}/rest/v1/daily_study_logs?on_conflict=child,study_date,category`, {
      method: "POST",
      headers: supabaseHeaders(key, "resolution=merge-duplicates,return=minimal"),
      body: JSON.stringify({
        child: entry.child,
        study_date: entry.study_date,
        category: entry.category,
        minutes: entry.minutes,
        updated_at: entry.updated_at || new Date().toISOString()
      })
    });
  } catch (e) {}
}

async function deleteDailyStudyFromSupabase(entry) {
  const url = (STATE.settings.supabase_url || "").replace(/\/$/, "");
  const key = STATE.settings.supabase_anon_key || "";
  if (!url || !key || !entry) return;
  try {
    const params = new URLSearchParams({ child: `eq.${entry.child}`, study_date: `eq.${entry.study_date}`, category: `eq.${entry.category}` });
    await fetch(`${url}/rest/v1/daily_study_logs?${params.toString()}`, {
      method: "DELETE",
      headers: supabaseHeaders(key)
    });
  } catch (e) {}
}

async function syncDailyStudyNoteToSupabase(note) {
  const url = (STATE.settings.supabase_url || "").replace(/\/$/, "");
  const key = STATE.settings.supabase_anon_key || "";
  if (!url || !key || !note) return;
  try {
    await fetch(`${url}/rest/v1/daily_study_notes?on_conflict=child,study_date`, {
      method: "POST",
      headers: supabaseHeaders(key, "resolution=merge-duplicates,return=minimal"),
      body: JSON.stringify({
        child: note.child,
        study_date: note.study_date,
        memo: note.memo,
        updated_at: note.updated_at || new Date().toISOString()
      })
    });
  } catch (e) {}
}

async function deleteDailyStudyNoteFromSupabase(note) {
  const url = (STATE.settings.supabase_url || "").replace(/\/$/, "");
  const key = STATE.settings.supabase_anon_key || "";
  if (!url || !key || !note) return;
  try {
    const params = new URLSearchParams({ child: `eq.${note.child}`, study_date: `eq.${note.study_date}` });
    await fetch(`${url}/rest/v1/daily_study_notes?${params.toString()}`, {
      method: "DELETE",
      headers: supabaseHeaders(key)
    });
  } catch (e) {}
}

function getSupabaseAuth() {
  const url = (STATE.settings.supabase_url || "").replace(/\/$/, "");
  const key = STATE.settings.supabase_anon_key || "";
  return url && key ? { url, key } : null;
}

function supabaseHeaders(key, prefer = null) {
  // GET/DELETE에는 apikey만, POST/PATCH에는 Content-Type과 Prefer를 함께 보냅니다.
  const headers = { apikey: key };
  if (prefer) {
    headers["Content-Type"] = "application/json";
    headers.Prefer = prefer;
  }
  // 새 publishable 키(sb_...)는 Bearer로 보내면 안 되고, 기존 anon JWT(eyJ...)만 Bearer도 허용됩니다.
  if (String(key).startsWith("eyJ")) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function readingRowForSupabase(r) {
  return {
    id: r.id,
    child: r.child,
    book_id: r.book_id || null,
    language: r.language || "ko",
    title: r.title || "",
    author: r.author || "",
    publisher: r.publisher || "",
    series_name: r.series_name || "",
    j_stage: r.j_stage || "",
    ar_level: r.ar_level ?? null,
    word_count: r.word_count || 0,
    category: r.category || "창작/명작",
    pages_read: r.pages_read || 0,
    total_pages: r.total_pages || 0,
    repeat_count: r.repeat_count || 1,
    status: r.status || "finished",
    read_date: r.read_date,
    finished_on: r.finished_on || null,
    evaluation: r.evaluation || "",
    reaction_tag: r.reaction_tag || "",
    memo: r.memo || ""
  };
}

function listeningRowForSupabase(l) {
  return {
    id: l.id,
    child: l.child,
    mode: l.mode || "extensive",
    book_id: l.book_id || null,
    title: l.title || "",
    series_name: l.series_name || "",
    j_stage: l.j_stage || "",
    ar_level: l.ar_level ?? null,
    category: l.category || "",
    rating_grade: l.rating_grade || "",
    duration_minutes: l.duration_minutes || 0,
    repeat_count: l.repeat_count || 1,
    total_minutes: l.total_minutes || l.duration_minutes || 0,
    pages: l.pages || 0,
    logged_date: l.logged_date,
    evaluation: l.evaluation || "",
    memo: l.memo || ""
  };
}

async function syncBookToSupabase(book) {
  const config = getSupabaseAuth();
  if (!config || !book) return;
  try {
    await fetch(`${config.url}/rest/v1/books?on_conflict=id`, {
      method: "POST",
      headers: supabaseHeaders(config.key, "resolution=merge-duplicates,return=minimal"),
      body: JSON.stringify({
        id: book.id,
        isbn13: book.isbn13 || "",
        title: book.title || "",
        language: book.language || "ko",
        j_stage: book.j_stage || "",
        ar_level: book.ar_level ?? null,
        lexile: book.lexile || "",
        word_count: book.word_count || 0,
        total_pages: book.total_pages || 0,
        author: book.author || "",
        publisher: book.publisher || "",
        series_name: book.series_name || "",
        series_raw: book.series_raw || "",
        series_volume: book.series_volume || "",
        category: book.category || "창작/명작",
        in_home_library: Boolean(book.in_home_library),
        cover_url: book.cover_url || ""
      })
    });
  } catch (e) {}
}

async function syncReadingLogToSupabase(log) {
  const config = getSupabaseAuth();
  if (!config || !log) return;
  try {
    await fetch(`${config.url}/rest/v1/reading_logs?on_conflict=id`, {
      method: "POST",
      headers: supabaseHeaders(config.key, "resolution=merge-duplicates,return=minimal"),
      body: JSON.stringify(readingRowForSupabase(log))
    });
  } catch (e) {}
}

async function updateReadingInSupabase(log) {
  const config = getSupabaseAuth();
  if (!config || !log) return;
  const row = readingRowForSupabase(log);
  delete row.id;
  try {
    await fetch(`${config.url}/rest/v1/reading_logs?id=eq.${encodeURIComponent(log.id)}`, {
      method: "PATCH",
      headers: supabaseHeaders(config.key, "return=minimal"),
      body: JSON.stringify(row)
    });
  } catch (e) {}
}

async function deleteReadingFromSupabase(log) {
  const config = getSupabaseAuth();
  if (!config || !log) return;
  try {
    await fetch(`${config.url}/rest/v1/reading_logs?id=eq.${encodeURIComponent(log.id)}`, {
      method: "DELETE",
      headers: supabaseHeaders(config.key)
    });
  } catch (e) {}
}

async function syncListeningToSupabase(log) {
  const config = getSupabaseAuth();
  if (!config || !log) return;
  try {
    await fetch(`${config.url}/rest/v1/listening_logs?on_conflict=id`, {
      method: "POST",
      headers: supabaseHeaders(config.key, "resolution=merge-duplicates,return=minimal"),
      body: JSON.stringify(listeningRowForSupabase(log))
    });
  } catch (e) {}
}

async function deleteListeningFromSupabase(log) {
  const config = getSupabaseAuth();
  if (!config || !log) return;
  try {
    await fetch(`${config.url}/rest/v1/listening_logs?id=eq.${encodeURIComponent(log.id)}`, {
      method: "DELETE",
      headers: supabaseHeaders(config.key)
    });
  } catch (e) {}
}

async function syncNewReadingToSupabase(payload) {
  const url = (STATE.settings.supabase_url || "").replace(/\/$/, "");
  const key = STATE.settings.supabase_anon_key || "";
  if (!url || !key) return;
  try {
    const headers = supabaseHeaders(key, "return=representation");
    let bookId = payload.book_id;
    if (!bookId) {
      const bRes = await fetch(`${url}/rest/v1/books`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          isbn13: payload.book.isbn13,
          title: payload.book.title,
          language: payload.book.language,
          j_stage: payload.book.j_stage,
          ar_level: payload.book.ar_level,
          word_count: payload.book.word_count,
          total_pages: payload.book.total_pages,
          author: payload.book.author,
          publisher: payload.book.publisher,
          series_name: payload.book.series_name,
          category: payload.book.category,
          cover_url: payload.book.cover_url
        })
      });
      if (bRes.ok) {
        const createdBooks = await bRes.json();
        bookId = createdBooks[0]?.id;
      }
    }
    const targets = payload.child === "both" ? ["rua", "ria"] : [payload.child];
    for (const ch of targets) {
      await fetch(`${url}/rest/v1/reading_logs`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          child: ch,
          book_id: bookId,
          language: payload.book.language,
          title: payload.book.title,
          author: payload.book.author,
          publisher: payload.book.publisher,
          series_name: payload.book.series_name,
          j_stage: payload.book.j_stage,
          ar_level: payload.book.ar_level,
          word_count: payload.book.word_count,
          category: payload.book.category,
          pages_read: payload.pages_read,
          total_pages: payload.total_pages,
          repeat_count: 1,
          status: payload.status,
          read_date: payload.read_date,
          finished_on: payload.status === "finished" ? payload.read_date : null,
          reaction_tag: payload.reaction_tag,
          memo: payload.memo
        })
      });
    }
  } catch (e) {}
}

async function saveApiAndPinSettings() {
  const newSettings = {
    aladin_ttb_key: document.getElementById("set-aladin-key").value.trim(),
    kakao_rest_key: document.getElementById("set-kakao-key").value.trim(),
    google_books_key: document.getElementById("set-google-key").value.trim(),
    parent_pin: document.getElementById("set-parent-pin").value.trim() || "0000",
    rua_pin: document.getElementById("set-rua-pin").value.trim() || "1111",
    ria_pin: document.getElementById("set-ria-pin").value.trim() || "2222"
  };
  STATE.settings = { ...STATE.settings, ...newSettings };
  if (STATE.hasLocalBackend) {
    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newSettings)
    });
  } else {
    persistCustomStateToBrowser();
  }
  showToast("✅ API 및 PIN 번호 설정이 저장되었습니다!");
}

function exportAllDataJson() {
  const data = buildExportData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `our-reading-${data.export_range.key}-${getTodayStr()}.json`;
  a.click();
  showToast(`📥 ${data.export_range.label} JSON 백업을 내려받았습니다.`);
}

function exportReadingCsv() {
  const range = getSelectedExportRange();
  const header = ["아이", "영역", "언어", "단계", "AR지수", "WordCount", "책제목", "시리즈", "작가", "출판사", "쪽수", "횟수", "읽은날짜", "반응태그", "메모"];
  const logs = STATE.reading_logs.filter((r) => range.includes(r.read_date));
  const rows = logs.map((r) => [
    r.child === "rua" ? "달빛루아" : "별빛리아",
    r.category || "",
    r.language === "ko" ? "한글책" : "영어책",
    r.j_stage || "",
    r.ar_level || "",
    r.word_count || 0,
    `"${(r.title || "").replace(/"/g, '""')}"`,
    `"${(r.series_name || "").replace(/"/g, '""')}"`,
    `"${(r.author || "").replace(/"/g, '""')}"`,
    `"${(r.publisher || "").replace(/"/g, '""')}"`,
    r.pages_read || 0,
    r.repeat_count || 1,
    r.read_date || "",
    `"${(r.reaction_tag || "").replace(/"/g, '""')}"`,
    `"${(r.memo || "").replace(/"/g, '""')}"`
  ].join(","));
  const csv = "\uFEFF" + [header.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `루아리아_독서기록_${range.key}_${getTodayStr()}.csv`;
  a.click();
  showToast(`📊 ${range.label} 독서기록 CSV를 내려받았습니다.`);
}

function importJsonBackup(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target.result);
      if (data.books) STATE.books = data.books;
      if (data.reading_logs) STATE.reading_logs = data.reading_logs;
      if (data.listening_logs) STATE.listening_logs = data.listening_logs;
      if (data.daily_study_logs) STATE.daily_study_logs = data.daily_study_logs;
      if (data.daily_study_notes) STATE.daily_study_notes = data.daily_study_notes;
      persistCustomStateToBrowser();
      refreshAllViews();
      showToast("✅ 백업 파일을 성공적으로 불러왔습니다!");
    } catch (err) {
      showToast("유효한 JSON 백업 파일이 아닙니다.");
    }
  };
  reader.readAsText(file);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeJs(str) {
  return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, '\\"');
}
