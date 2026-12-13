// =========================================================
// ക്രമീകരണങ്ങൾ (CONFIGURATION)
// =========================================================
// ഘട്ടം 2-ൽ ലഭിക്കുന്ന Google Apps Script Web App URL താഴെ നൽകുക:
const GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycby8yVXlQXWXs_m6U1r0Er0yvZWGaG16olXrv2Q8TXvFh2gTmgzCsW63-eL4c0ZDrYXhxg/exec";

const EXAM_DURATION_MINUTES = 25; // പരീക്ഷയുടെ സമയം (മിനിറ്റിൽ)
const MAX_SECTION_A = 10;         // വിഭാഗം A-ൽ എഴുതേണ്ട എണ്ണം (13-ൽ)
const MAX_SECTION_B = 15;         // വിഭാഗം B-ൽ എഴുതേണ്ട എണ്ണം (20-ൽ)
const SHOW_SECTION_A = 13;
const SHOW_SECTION_B = 20;

// =========================================================
// സ്റ്റേറ്റ് വേരിയബിളുകൾ
// =========================================================
let currentStudent = null;
let studentQuestionsA = [];
let studentQuestionsB = [];
let selectedAnswers = {}; // { questionId: selectedOptionIndex }
let timerInterval = null;
let timeLeftSeconds = EXAM_DURATION_MINUTES * 60;
let examActive = false;
let isSubmitting = false;

// DOM Elements
const loginScreen = document.getElementById("login-screen");
const examScreen = document.getElementById("exam-screen");
const resultScreen = document.getElementById("result-screen");
const toastEl = document.getElementById("toast");

// നോട്ടിഫിക്കേഷൻ കാണിക്കാൻ (alert() ഒഴിവാക്കാൻ)
function showToast(msg, duration = 3500) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  setTimeout(() => toastEl.classList.add("hidden"), duration);
}

// =========================================================
// റോൾ നമ്പർ അനുസരിച്ച് വ്യത്യസ്ത ചോദ്യങ്ങൾ തിരഞ്ഞെടുക്കൽ
// =========================================================
function seededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return function () {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function shuffleWithSeed(array, rand) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function generateStudentPaper(rollNumber) {
  const seed = Number(rollNumber) * 7919 + 104729;
  const rand = seededRandom(seed);

  const pickA = shuffleWithSeed(SECTION_A_POOL, rand).slice(0, SHOW_SECTION_A);
  const pickB = shuffleWithSeed(SECTION_B_POOL, rand).slice(0, SHOW_SECTION_B);

  const formatQ = (item) => {
    const mapped = item.options.map((text, idx) => ({ text, isCorrect: idx === item.ans }));
    const shuffledOpts = shuffleWithSeed(mapped, rand);
    return {
      id: item.id,
      marks: item.marks,
      q: item.q,
      options: shuffledOpts.map((o) => o.text),
      ans: shuffledOpts.findIndex((o) => o.isCorrect)
    };
  };

  return {
    sectionA: pickA.map(formatQ),
    sectionB: pickB.map(formatQ)
  };
}

// =========================================================
// പേജ് ലോഡ് ആകുമ്പോൾ: ടാബ് ക്ലോസ് ചെയ്ത് വീണ്ടും തുറന്നോ എന്ന് പരിശോധിക്കൽ
// =========================================================
window.addEventListener("DOMContentLoaded", () => {
  // റൈറ്റ് ക്ലിക്ക്, കോപ്പി തടയൽ
  document.addEventListener("contextmenu", (e) => e.preventDefault());
  document.addEventListener("copy", (e) => e.preventDefault());

  const activeRoll = localStorage.getItem("exam_active_roll");
  if (activeRoll) {
    const savedRaw = localStorage.getItem("exam_state_" + activeRoll);
    if (savedRaw) {
      const saved = JSON.parse(savedRaw);
      if (saved.status === "IN_PROGRESS") {
        // കുട്ടി പരീക്ഷയ്ക്കിടെ ടാബ് ക്ലോസ് ചെയ്ത് വീണ്ടും തുറന്നു -> ഉടൻ സബ്മിറ്റ്!
        currentStudent = saved.student;
        const paper = generateStudentPaper(currentStudent.roll);
        studentQuestionsA = paper.sectionA;
        studentQuestionsB = paper.sectionB;
        selectedAnswers = saved.answers || {};
        submitExam("പരീക്ഷയ്ക്കിടെ ടാബ് ക്ലോസ് ചെയ്ത് വീണ്ടും തുറന്നു (Auto-Submitted)");
      } else if (saved.status === "SUBMITTED") {
        // നേരത്തെ സബ്മിറ്റ് ചെയ്ത കുട്ടി -> പഴയ റിസൾട്ട് കാണിക്കുക
        currentStudent = saved.student;
        const paper = generateStudentPaper(currentStudent.roll);
        studentQuestionsA = paper.sectionA;
        studentQuestionsB = paper.sectionB;
        selectedAnswers = saved.answers || {};
        renderResultScreen(saved.resultData, saved.reason, true);
      }
    }
  }
});

// =========================================================
// ലോഗിൻ & പരീക്ഷ ആരംഭിക്കൽ (ഒരിക്കൽ മാത്രം എഴുതാനുള്ള പരിശോധന)
// =========================================================
document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("student-name").value.trim();
  const roll = parseInt(document.getElementById("roll-number").value, 10);
  const email = document.getElementById("student-email").value.trim();
  const startBtn = document.getElementById("start-btn");

  if (!name || !roll || roll < 1 || roll > 33 || !email) {
    showToast("ദയവായി കൃത്യമായ പേര്, റോൾ നമ്പർ (1-33), ഇ-മെയിൽ എന്നിവ നൽകുക.");
    return;
  }

  // 1. ലോക്കൽ ബ്രൗസർ പരിശോധന
  const localCheck = localStorage.getItem("exam_state_" + roll);
  if (localCheck) {
    showToast("ഈ റോൾ നമ്പർ ഉപയോഗിച്ച് പരീക്ഷ ഇതിനകം ആരംഭിച്ചിട്ടുണ്ട്/പൂർത്തിയായിട്ടുണ്ട്!");
    return;
  }

  startBtn.disabled = true;
  startBtn.textContent = "പരിശോധിക്കുന്നു...";

  // 2. സെർവർ (Google Sheet) പരിശോധന — മറ്റൊരു ഫോണിൽ നിന്ന് വീണ്ടും എഴുതുന്നത് തടയാൻ
  if (GOOGLE_SCRIPT_URL.startsWith("https://")) {
    try {
      const res = await fetch(`${GOOGLE_SCRIPT_URL}?roll=${roll}`);
      const data = await res.json();
      if (data.attempted) {
        showToast("ഈ റോൾ നമ്പർ ഇതിനകം പരീക്ഷയിൽ പങ്കെടുത്തു കഴിഞ്ഞു! വീണ്ടും എഴുതാൻ കഴിയില്ല.");
        startBtn.disabled = false;
        startBtn.textContent = "പരീക്ഷ ആരംഭിക്കുക";
        return;
      }

      // പരീക്ഷ ആരംഭിച്ചതായി സെർവറിൽ ഉടൻ രേഖപ്പെടുത്തുന്നു
      await fetch(GOOGLE_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "START", name, roll, email })
      });
    } catch (err) {
      console.warn("Server check warning:", err);
    }
  }

  // പരീക്ഷ തുടങ്ങുന്നു
  currentStudent = { name, roll, email };
  const paper = generateStudentPaper(roll);
  studentQuestionsA = paper.sectionA;
  studentQuestionsB = paper.sectionB;
  selectedAnswers = {};

  saveLocalProgress("IN_PROGRESS");
  localStorage.setItem("exam_active_roll", String(roll));

  startExamUI();
});

function saveLocalProgress(status, resultData = null, reason = "") {
  if (!currentStudent) return;
  localStorage.setItem(
    "exam_state_" + currentStudent.roll,
    JSON.stringify({
      status,
      student: currentStudent,
      answers: selectedAnswers,
      resultData,
      reason,
      updatedAt: Date.now()
    })
  );
}

// =========================================================
// പരീക്ഷാ സ്ക്രീൻ നിർമ്മിക്കലും ചോദ്യങ്ങളുടെ ലിമിറ്റും
// =========================================================
function startExamUI() {
  loginScreen.classList.add("hidden");
  examScreen.classList.remove("hidden");

  document.getElementById("display-name").textContent = currentStudent.name;
  document.getElementById("display-roll").textContent = currentStudent.roll;

  renderSection("section-a-container", studentQuestionsA, "A");
  renderSection("section-b-container", studentQuestionsB, "B");

  examActive = true;
  startTimer();
  enableAntiCheat();
}

function renderSection(containerId, questions, secType) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";

  questions.forEach((item, index) => {
    const card = document.createElement("div");
    card.className = "question-card";
    card.id = `card-${item.id}`;

    const optionsHtml = item.options
      .map(
        (opt, optIdx) => `
      <label class="option-label">
        <input type="radio" name="q_${item.id}" value="${optIdx}" data-qid="${item.id}" data-sec="${secType}">
        <span>${opt}</span>
      </label>`
      )
      .join("");

    card.innerHTML = `
      <div class="q-header">
        <div class="q-text">${index + 1}. ${item.q} <small>(${item.marks} മാർക്ക്)</small></div>
        <button type="button" class="clear-btn hidden" id="clear-${item.id}" data-qid="${item.id}" data-sec="${secType}">ഒഴിവാക്കുക</button>
      </div>
      <div class="options-list">${optionsHtml}</div>
    `;

    container.appendChild(card);
  });

  // റേഡിയോ ബട്ടൺ ക്ലിക്ക് കൈകാര്യം ചെയ്യൽ
  container.querySelectorAll('input[type="radio"]').forEach((radio) => {
    radio.addEventListener("change", (e) => {
      const qid = e.target.dataset.qid;
      const sec = e.target.dataset.sec;
      const optIdx = parseInt(e.target.value, 10);

      // ഇതിനകം ഈ ചോദ്യം സെലക്ട് ചെയ്തിട്ടില്ലെങ്കിൽ ലിമിറ്റ് പരിശോധിക്കുക
      if (!(qid in selectedAnswers)) {
        const currentCount = getSectionCount(sec);
        const maxLimit = sec === "A" ? MAX_SECTION_A : MAX_SECTION_B;
        if (currentCount >= maxLimit) {
          e.target.checked = false;
          showToast(`വിഭാഗം ${sec}-ൽ പരമാവധി ${maxLimit} ചോദ്യങ്ങൾക്ക് മാത്രമേ ഉത്തരം നൽകാനാകൂ! മറ്റൊന്ന് മാറ്റാൻ 'ഒഴിവാക്കുക' ക്ലിക്ക് ചെയ്യുക.`);
          return;
        }
      }

      selectedAnswers[qid] = optIdx;
      document.getElementById(`card-${qid}`).classList.add("answered");
      document.getElementById(`clear-${qid}`).classList.remove("hidden");
      updateCounters();
      saveLocalProgress("IN_PROGRESS");
    });
  });

  // 'ഒഴിവാക്കുക' ബട്ടൺ
  container.querySelectorAll(".clear-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const qid = e.target.dataset.qid;
      delete selectedAnswers[qid];
      document.querySelectorAll(`input[name="q_${qid}"]`).forEach((r) => (r.checked = false));
      document.getElementById(`card-${qid}`).classList.remove("answered");
      e.target.classList.add("hidden");
      updateCounters();
      saveLocalProgress("IN_PROGRESS");
    });
  });
}

function getSectionCount(sec) {
  const list = sec === "A" ? studentQuestionsA : studentQuestionsB;
  return list.filter((q) => q.id in selectedAnswers).length;
}

function updateCounters() {
  document.getElementById("count-a").textContent = getSectionCount("A");
  document.getElementById("count-b").textContent = getSectionCount("B");
}

// =========================================================
// ടൈമർ (സമയം കഴിഞ്ഞാൽ ഓട്ടോ-സബ്മിറ്റ്)
// =========================================================
function startTimer() {
  const timerEl = document.getElementById("timer");
  timerInterval = setInterval(() => {
    timeLeftSeconds--;
    const mins = Math.floor(timeLeftSeconds / 60);
    const secs = timeLeftSeconds % 60;
    timerEl.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

    if (timeLeftSeconds <= 0) {
      clearInterval(timerInterval);
      submitExam("നിശ്ചിത സമയം അവസാനിച്ചു (Time Expired)");
    }
  }, 1000);
}

// =========================================================
// ആന്റി-ചീറ്റിംഗ് (ടാബ് മാറ്റം / മിനിമൈസ് / വിൻഡോ ക്ലോസ്)
// =========================================================
function enableAntiCheat() {
  // 1. മറ്റൊരു ടാബ് തുറന്നാലോ ബ്രൗസർ മിനിമൈസ് ചെയ്താലോ
  document.addEventListener("visibilitychange", () => {
    if (examActive && document.hidden) {
      submitExam("മറ്റൊരു ടാബ് തുറന്നു / ബ്രൗസർ മിനിമൈസ് ചെയ്തു (Tab Switched/Minimized)");
    }
  });

  // 2. മറ്റൊരു ആപ്പിലേക്ക് മാറിയാലോ വിൻഡോ മിനിമൈസ് ചെയ്താലോ
  window.addEventListener("blur", () => {
    if (!examActive) return;
    setTimeout(() => {
      if (examActive && !document.hasFocus()) {
        submitExam("പരീക്ഷാ വിൻഡോയിൽ നിന്ന് പുറത്തുപോയി / മിനിമൈസ് ചെയ്തു (Window Blur)");
      }
    }, 300);
  });

  // 3. ടാബ് ക്ലോസ് ചെയ്യാൻ ശ്രമിക്കുമ്പോൾ മുന്നറിയിപ്പ്
  window.addEventListener("beforeunload", (e) => {
    if (examActive) {
      saveLocalProgress("IN_PROGRESS");
      e.preventDefault();
      e.returnValue = "";
    }
  });
}

// =========================================================
// മാനുവൽ സബ്മിറ്റ് മോഡൽ
// =========================================================
const confirmModal = document.getElementById("confirm-modal");

document.getElementById("open-confirm-btn").addEventListener("click", () => {
  const cA = getSectionCount("A");
  const cB = getSectionCount("B");
  document.getElementById("confirm-summary").innerHTML =
    `വിഭാഗം A: <b>${cA}/10</b> | വിഭാഗം B: <b>${cB}/15</b><br>ആകെ ഉത്തരം നൽകിയത്: <b>${cA + cB}/25</b> ചോദ്യങ്ങൾ.`;
  confirmModal.classList.remove("hidden");
});

document.getElementById("cancel-submit-btn").addEventListener("click", () => {
  confirmModal.classList.add("hidden");
});

document.getElementById("confirm-submit-btn").addEventListener("click", () => {
  confirmModal.classList.add("hidden");
  submitExam("വിദ്യാർത്ഥി സ്വയം സബ്മിറ്റ് ചെയ്തു (Normal Submission)");
});

// =========================================================
// മാർക്ക് കണക്കാക്കൽ, സബ്മിഷൻ, ഇ-മെയിൽ അയക്കൽ
// =========================================================
function calculateResult() {
  let scoreA = 0, correctA = 0;
  let scoreB = 0, correctB = 0;
  const reviewList = [];

  const evaluate = (questions, isSecA) => {
    questions.forEach((q, idx) => {
      const chosenIdx = q.id in selectedAnswers ? selectedAnswers[q.id] : null;
      const isCorrect = chosenIdx === q.ans;
      if (isCorrect) {
        if (isSecA) { scoreA += q.marks; correctA++; }
        else { scoreB += q.marks; correctB++; }
      }
      reviewList.push({
        section: isSecA ? "A (0.5 മാർക്ക്)" : "B (1 മാർക്ക്)",
        no: idx + 1,
        question: q.q,
        chosenText: chosenIdx !== null ? q.options[chosenIdx] : "ഉത്തരം നൽകിയില്ല",
        correctText: q.options[q.ans],
        status: chosenIdx === null ? "skipped" : isCorrect ? "correct" : "wrong"
      });
    });
  };

  evaluate(studentQuestionsA, true);
  evaluate(studentQuestionsB, false);

  return {
    totalScore: scoreA + scoreB,
    scoreA,
    correctA,
    scoreB,
    correctB,
    answeredCount: Object.keys(selectedAnswers).length,
    reviewList
  };
}

async function submitExam(reason) {
  if (isSubmitting) return;
  isSubmitting = true;
  examActive = false;
  clearInterval(timerInterval);

  const resultData = calculateResult();
  saveLocalProgress("SUBMITTED", resultData, reason);
  renderResultScreen(resultData, reason, false);

  // Google Apps Script വഴി ഉസ്താദിനും കുട്ടിക്കും മെയിൽ അയക്കുക & ഷീറ്റിൽ സേവ് ചെയ്യുക
  const mailStatusEl = document.getElementById("mail-status");
  if (GOOGLE_SCRIPT_URL.startsWith("https://")) {
    try {
      await fetch(GOOGLE_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "SUBMIT",
          name: currentStudent.name,
          roll: currentStudent.roll,
          email: currentStudent.email,
          totalScore: resultData.totalScore,
          scoreA: resultData.scoreA,
          scoreB: resultData.scoreB,
          answeredCount: resultData.answeredCount,
          reason,
          reviewList: resultData.reviewList
        })
      });
      mailStatusEl.textContent = "റിസൾട്ടും ശരി ഉത്തരങ്ങളും ഉസ്താദിന്റെയും നിങ്ങളുടെയും ഇ-മെയിലിലേക്ക് അയച്ചിട്ടുണ്ട്.";
    } catch (err) {
      mailStatusEl.textContent = "ഇ-മെയിൽ അയക്കുന്നതിൽ ചെറിയ തടസ്സം നേരിട്ടു. നിങ്ങളുടെ റിസൾട്ട് താഴെ കാണാം.";
    }
  } else {
    mailStatusEl.textContent = "(ശ്രദ്ധിക്കുക: Google Script URL ചേർത്തിട്ടില്ല — സ്ക്രീനിൽ റിസൾട്ട് കാണാം)";
  }
}

function renderResultScreen(resultData, reason, alreadyDone) {
  loginScreen.classList.add("hidden");
  examScreen.classList.add("hidden");
  confirmModal.classList.add("hidden");
  resultScreen.classList.remove("hidden");

  document.getElementById("result-student-info").textContent =
    `${currentStudent.name} (റോൾ നമ്പർ: ${currentStudent.roll})`;
  document.getElementById("final-score").textContent = resultData.totalScore;
  document.getElementById("score-breakdown").textContent =
    `വിഭാഗം A: ${resultData.scoreA}/5 (${resultData.correctA} ശരി) | വിഭാഗം B: ${resultData.scoreB}/15 (${resultData.correctB} ശരി)`;
  document.getElementById("submit-reason-text").textContent = reason;

  if (alreadyDone) {
    document.getElementById("mail-status").textContent =
      "നിങ്ങൾ ഈ പരീക്ഷ ഇതിനകം പൂർത്തിയാക്കിയിട്ടുണ്ട്. (ഒരിക്കൽ മാത്രമേ എഴുതാനാകൂ)";
  }

  const reviewContainer = document.getElementById("answer-review-container");
  reviewContainer.innerHTML = resultData.reviewList
    .map(
      (item) => `
    <div class="review-item ${item.status}">
      <div><b>[${item.section}] ${item.no}. ${item.question}</b></div>
      <div class="review-ans">നിങ്ങൾ നൽകിയ ഉത്തരം: <b>${item.chosenText}</b></div>
      <div class="review-ans">ശരിയായ ഉത്തരം: <b style="color:#15803d;">${item.correctText}</b></div>
    </div>`
    )
    .join("");
}