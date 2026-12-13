// =========================================================
// CONFIGURATION
// =========================================================
// നിങ്ങളുടെ Google Apps Script Web App URL താഴെ പേസ്റ്റ് ചെയ്യുക:
const GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycby8yVXlQXWXs_m6U1r0Er0yvZWGaG16olXrv2Q8TXvFh2gTmgzCsW63-eL4c0ZDrYXhxg/exec";

const EXAM_DURATION_MINUTES = 30;
const MAX_SECTION_A = 10; // out of 13 (0.5 mark each = 5 marks)
const MAX_SECTION_B = 15; // out of 20 (1 mark each = 15 marks)
const SHOW_SECTION_A = 13;
const SHOW_SECTION_B = 20;

// =========================================================
// STATE
// =========================================================
let verifiedStudent = null;
let currentStudent = null;
let studentQuestionsA = [];
let studentQuestionsB = [];
let selectedAnswers = {};
let timerInterval = null;
let timeLeftSeconds = EXAM_DURATION_MINUTES * 60;
let examActive = false;
let isSubmitting = false;

// DOM References
const gateScreen = document.getElementById("gate-screen");
const lobbyScreen = document.getElementById("lobby-screen");
const examScreen = document.getElementById("exam-screen");
const resultScreen = document.getElementById("result-screen");
const gateError = document.getElementById("gate-error");
const toastEl = document.getElementById("toast");

let toastTimer = null;
function showToast(msg, duration = 3500) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), duration);
}

// =========================================================
// DETERMINISTIC SEEDED SHUFFLE PER ADMISSION NUMBER
// =========================================================
function hashString(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) + 1337;
}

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

function generateStudentPaper(admNo) {
  const rand = seededRandom(hashString(admNo.toUpperCase()));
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
// ON PAGE LOAD: DETECT TAB CLOSE & REOPEN
// =========================================================
window.addEventListener("DOMContentLoaded", () => {
  document.addEventListener("contextmenu", (e) => e.preventDefault());
  document.addEventListener("copy", (e) => e.preventDefault());

  const activeAdm = localStorage.getItem("exam_active_adm");
  if (activeAdm) {
    const savedRaw = localStorage.getItem("exam_state_" + activeAdm);
    if (savedRaw) {
      const saved = JSON.parse(savedRaw);
      if (saved.status === "IN_PROGRESS") {
        currentStudent = saved.student;
        const paper = generateStudentPaper(currentStudent.admNo);
        studentQuestionsA = paper.sectionA;
        studentQuestionsB = paper.sectionB;
        selectedAnswers = saved.answers || {};
        submitExam("Auto-Submitted: Exam tab was closed and reopened.");
      } else if (saved.status === "SUBMITTED") {
        currentStudent = saved.student;
        const paper = generateStudentPaper(currentStudent.admNo);
        studentQuestionsA = paper.sectionA;
        studentQuestionsB = paper.sectionB;
        selectedAnswers = saved.answers || {};
        renderResultScreen(saved.resultData, saved.reason, true);
      }
    }
  }
});

// =========================================================
// STEP 1: VERIFY ADMISSION NUMBER DIRECTLY FROM GOOGLE SHEET
// =========================================================
document.getElementById("gate-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  gateError.classList.add("hidden");

  const rawInput = document.getElementById("adm-input").value.trim().toUpperCase();
  const verifyBtn = document.getElementById("verify-btn");

  if (!rawInput) {
    showGateError("Please enter your Admission Number.");
    return;
  }

  if (!GOOGLE_SCRIPT_URL.startsWith("https://")) {
    showGateError("Setup Incomplete: Please paste your Google Apps Script URL in app.js.");
    return;
  }

  // ലോക്കൽ ബ്രൗസറിൽ നേരത്തെ സബ്മിറ്റ് ചെയ്തതാണോ എന്ന് പരിശോധിക്കുന്നു
  const localSaved = localStorage.getItem("exam_state_" + rawInput);
  if (localSaved) {
    const parsed = JSON.parse(localSaved);
    if (parsed.status === "SUBMITTED") {
      currentStudent = parsed.student;
      const paper = generateStudentPaper(currentStudent.admNo);
      studentQuestionsA = paper.sectionA;
      studentQuestionsB = paper.sectionB;
      selectedAnswers = parsed.answers || {};
      renderResultScreen(parsed.resultData, parsed.reason, true);
      return;
    }
    showGateError("This Admission Number has already used its single exam attempt.");
    return;
  }

  verifyBtn.disabled = true;
  verifyBtn.textContent = "Verifying with Google Sheet...";

  try {
    const res = await fetch(`${GOOGLE_SCRIPT_URL}?admNo=${encodeURIComponent(rawInput)}`);
    const data = await res.json();

    if (!data.valid) {
      showGateError("Invalid Admission Number. Please enter the exact number assigned by your teacher.");
      verifyBtn.disabled = false;
      verifyBtn.textContent = "Verify & Unlock Portal";
      return;
    }

    if (data.attempted) {
      showGateError("Access Denied: This Admission Number has already attempted the examination.");
      verifyBtn.disabled = false;
      verifyBtn.textContent = "Verify & Unlock Portal";
      return;
    }

    // വെരിഫിക്കേഷൻ വിജയിച്ചു -> ലോബി തുറക്കുന്നു
    verifiedStudent = {
      admNo: rawInput,
      name: data.name || "Student",
      email: data.email || ""
    };

    document.getElementById("lobby-student-name").textContent = verifiedStudent.name;
    document.getElementById("lobby-adm-no").textContent = verifiedStudent.admNo;
    document.getElementById("student-email").value = verifiedStudent.email;

    gateScreen.classList.add("hidden");
    lobbyScreen.classList.remove("hidden");
  } catch (err) {
    showGateError("Connection error. Please check your internet connection or Google Script deployment.");
  } finally {
    verifyBtn.disabled = false;
    verifyBtn.textContent = "Verify & Unlock Portal";
  }
});

function showGateError(msg) {
  gateError.textContent = msg;
  gateError.classList.remove("hidden");
}

document.getElementById("change-adm-btn").addEventListener("click", () => {
  verifiedStudent = null;
  document.getElementById("adm-input").value = "";
  lobbyScreen.classList.add("hidden");
  gateScreen.classList.remove("hidden");
});

// =========================================================
// STEP 2: START EXAMINATION
// =========================================================
document.getElementById("start-exam-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!verifiedStudent) return;

  const email = document.getElementById("student-email").value.trim();
  const startBtn = document.getElementById("start-btn");

  if (!email) {
    showToast("Please enter your email address to receive your score and answer key.");
    return;
  }

  startBtn.disabled = true;
  startBtn.textContent = "Preparing Your Question Paper...";

  currentStudent = {
    admNo: verifiedStudent.admNo,
    name: verifiedStudent.name,
    email
  };

  try {
    await fetch(GOOGLE_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "START",
        admNo: currentStudent.admNo,
        name: currentStudent.name,
        email: currentStudent.email
      })
    });
  } catch (err) {
    console.warn("Start logging warning:", err);
  }

  const paper = generateStudentPaper(currentStudent.admNo);
  studentQuestionsA = paper.sectionA;
  studentQuestionsB = paper.sectionB;
  selectedAnswers = {};

  saveLocalProgress("IN_PROGRESS");
  localStorage.setItem("exam_active_adm", currentStudent.admNo);

  launchExamUI();
});

function saveLocalProgress(status, resultData = null, reason = "") {
  if (!currentStudent) return;
  localStorage.setItem(
    "exam_state_" + currentStudent.admNo,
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
// RENDER EXAM WORKSPACE
// =========================================================
function launchExamUI() {
  lobbyScreen.classList.add("hidden");
  examScreen.classList.remove("hidden");

  document.getElementById("display-name").textContent = currentStudent.name;
  document.getElementById("display-adm").textContent = currentStudent.admNo;
  document.getElementById("student-initial").textContent = currentStudent.name.charAt(0).toUpperCase();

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
      <label class="option-item" id="opt-${item.id}-${optIdx}">
        <input type="radio" name="q_${item.id}" value="${optIdx}" data-qid="${item.id}" data-sec="${secType}">
        <span class="ml-text">${opt}</span>
      </label>`
      )
      .join("");

    card.innerHTML = `
      <div class="q-top">
        <div>
          <div class="q-badge-row">
            <span class="q-num-pill">Question ${index + 1}</span>
            <span class="q-mark-pill">${item.marks} Mark${item.marks === 1 ? "" : "s"}</span>
          </div>
          <div class="q-title ml-text">${item.q}</div>
        </div>
        <button type="button" class="clear-btn hidden" id="clear-${item.id}" data-qid="${item.id}">Clear</button>
      </div>
      <div class="options-grid">${optionsHtml}</div>
    `;

    container.appendChild(card);
  });

  container.querySelectorAll('input[type="radio"]').forEach((radio) => {
    radio.addEventListener("change", (e) => {
      const qid = e.target.dataset.qid;
      const sec = e.target.dataset.sec;
      const optIdx = parseInt(e.target.value, 10);

      if (!(qid in selectedAnswers)) {
        const currentCount = getSectionCount(sec);
        const maxLimit = sec === "A" ? MAX_SECTION_A : MAX_SECTION_B;
        if (currentCount >= maxLimit) {
          e.target.checked = false;
          showToast(`Section ${sec} limit reached (${maxLimit} questions max). Click "Clear" on another question to change.`);
          return;
        }
      }

      selectedAnswers[qid] = optIdx;
      const cardEl = document.getElementById(`card-${qid}`);
      cardEl.classList.add("answered");
      cardEl.querySelectorAll(".option-item").forEach((lbl) => lbl.classList.remove("selected"));
      document.getElementById(`opt-${qid}-${optIdx}`).classList.add("selected");
      document.getElementById(`clear-${qid}`).classList.remove("hidden");

      updateCounters();
      saveLocalProgress("IN_PROGRESS");
    });
  });

  container.querySelectorAll(".clear-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const qid = e.target.dataset.qid;
      delete selectedAnswers[qid];
      document.querySelectorAll(`input[name="q_${qid}"]`).forEach((r) => (r.checked = false));
      const cardEl = document.getElementById(`card-${qid}`);
      cardEl.classList.remove("answered");
      cardEl.querySelectorAll(".option-item").forEach((lbl) => lbl.classList.remove("selected"));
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
  const cA = getSectionCount("A");
  const cB = getSectionCount("B");
  document.getElementById("count-a").textContent = cA;
  document.getElementById("count-b").textContent = cB;

  const pct = Math.min(100, ((cA + cB) / (MAX_SECTION_A + MAX_SECTION_B)) * 100);
  document.getElementById("progress-fill").style.width = `${pct}%`;
}

// =========================================================
// COUNTDOWN TIMER
// =========================================================
function startTimer() {
  const timerEl = document.getElementById("timer");
  const timerPill = document.getElementById("timer-pill");

  timerInterval = setInterval(() => {
    timeLeftSeconds--;
    const mins = Math.floor(timeLeftSeconds / 60);
    const secs = timeLeftSeconds % 60;
    timerEl.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

    if (timeLeftSeconds <= 180) {
      timerPill.classList.add("urgent");
    }

    if (timeLeftSeconds <= 0) {
      clearInterval(timerInterval);
      submitExam("Auto-Submitted: Time limit expired.");
    }
  }, 1000);
}

// =========================================================
// ANTI-CHEATING PROCTORING
// =========================================================
function enableAntiCheat() {
  document.addEventListener("visibilitychange", () => {
    if (examActive && document.hidden) {
      submitExam("Auto-Submitted: Tab switched or browser minimized.");
    }
  });

  window.addEventListener("blur", () => {
    if (!examActive) return;
    setTimeout(() => {
      if (examActive && !document.hasFocus()) {
        submitExam("Auto-Submitted: Exam window lost focus / minimized.");
      }
    }, 300);
  });

  window.addEventListener("beforeunload", (e) => {
    if (examActive) {
      saveLocalProgress("IN_PROGRESS");
      e.preventDefault();
      e.returnValue = "";
    }
  });
}

// =========================================================
// MANUAL SUBMISSION MODAL
// =========================================================
const confirmModal = document.getElementById("confirm-modal");

document.getElementById("open-confirm-btn").addEventListener("click", () => {
  const cA = getSectionCount("A");
  const cB = getSectionCount("B");
  document.getElementById("confirm-summary").innerHTML =
    `Section A: <strong>${cA}/10</strong> &nbsp;|&nbsp; Section B: <strong>${cB}/15</strong><br>Total Answered: <strong>${cA + cB} / 25</strong> questions.`;
  confirmModal.classList.remove("hidden");
});

document.getElementById("cancel-submit-btn").addEventListener("click", () => {
  confirmModal.classList.add("hidden");
});

document.getElementById("confirm-submit-btn").addEventListener("click", () => {
  confirmModal.classList.add("hidden");
  submitExam("Submitted normally by student.");
});

// =========================================================
// SCORING, SUBMISSION & EMAIL DISPATCH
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
        section: isSecA ? "Section A (0.5m)" : "Section B (1m)",
        no: idx + 1,
        question: q.q,
        chosenText: chosenIdx !== null ? q.options[chosenIdx] : "Not Answered",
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

  const mailStatusEl = document.getElementById("mail-status");
  if (GOOGLE_SCRIPT_URL.startsWith("https://")) {
    try {
      await fetch(GOOGLE_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "SUBMIT",
          admNo: currentStudent.admNo,
          name: currentStudent.name,
          email: currentStudent.email,
          totalScore: resultData.totalScore,
          scoreA: resultData.scoreA,
          scoreB: resultData.scoreB,
          answeredCount: resultData.answeredCount,
          reason,
          reviewList: resultData.reviewList
        })
      });
      mailStatusEl.textContent = "✓ Your score and answer key have been emailed to your Teacher and your inbox.";
    } catch (err) {
      mailStatusEl.textContent = "Email dispatch encountered an issue, but your complete answer key is displayed below.";
    }
  } else {
    mailStatusEl.textContent = "(Note: Connect your Google Apps Script URL in app.js to enable automatic emails.)";
  }
}

function renderResultScreen(resultData, reason, alreadyDone) {
  gateScreen.classList.add("hidden");
  lobbyScreen.classList.add("hidden");
  examScreen.classList.add("hidden");
  confirmModal.classList.add("hidden");
  resultScreen.classList.remove("hidden");

  document.getElementById("result-student-name").textContent = currentStudent.name;
  document.getElementById("result-adm-info").textContent = `Admission No: ${currentStudent.admNo}`;
  document.getElementById("final-score").textContent = resultData.totalScore;
  document.getElementById("bd-sec-a").textContent = `${resultData.scoreA} / 5 (${resultData.correctA} right)`;
  document.getElementById("bd-sec-b").textContent = `${resultData.scoreB} / 15 (${resultData.correctB} right)`;
  document.getElementById("bd-attempted").textContent = `${resultData.answeredCount} / 25`;
  document.getElementById("submit-reason-text").textContent = reason;

  if (alreadyDone) {
    document.getElementById("mail-status").textContent =
      "You have already completed this examination. Re-attempts are disabled.";
  }

  const reviewContainer = document.getElementById("answer-review-container");
  reviewContainer.innerHTML = resultData.reviewList
    .map((item) => {
      const labelMap = {
        correct: { text: "✓ Correct", cls: "rev-status-correct" },
        wrong: { text: "✕ Incorrect", cls: "rev-status-wrong" },
        skipped: { text: "• Skipped", cls: "rev-status-skipped" }
      };
      const badge = labelMap[item.status];
      return `
      <div class="review-card ${item.status}">
        <div class="review-top">
          <span>${item.section} — Q${item.no}</span>
          <span class="${badge.cls}">${badge.text}</span>
        </div>
        <div class="review-q ml-text">${item.question}</div>
        <div class="review-meta">Your Answer: <strong class="ml-text">${item.chosenText}</strong></div>
        <div class="review-meta">Correct Answer: <strong class="ml-text" style="color:#059669;">${item.correctText}</strong></div>
      </div>`;
    })
    .join("");
}
