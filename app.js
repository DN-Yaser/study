(function () {
  const STORAGE_KEY = 'medpath_1407_state_v1';
  const TIMER_KEY = 'medpath_1407_timer_v1';
  const {
    EXAM_DATES, SHIFT_TYPES, SUBJECTS, PHASES, CURRICULUM, NAHAEE_EXAMS
  } = window.APP_DATA;
  const {
    toPersianDigits, toEnglishDigits, gregorianToJalali, formatJalaliISO,
    parseJalaliISO, daysBetweenJalali, getWeekDatesJalali, formatJalaliPretty, formatMinutesFa
  } = window.Jalali;

  const DEFAULT_STATE = {
    theme: 'light',
    weeklyTargetHours: 20,
    logs: [],
    chapters: {},
    sessions: {},
    subjectSessionCounts: {},
    milestones: {},
    dailyShifts: {},
    dailyPlans: {},
    nahaeeScores: {},
    lastBackupAt: null
  };

  let state = loadState();
  let activeSubjectTab = 'zist';
  let activeSessionSubjectTab = 'zist';
  let activeRoadmapView = 'sessions';
  let timerState = loadTimerState();
  let deferredInstallPrompt = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredCloneSafe(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      const legacyMap = { work: 'morning', rest: 'off_full' };
      const shifts = parsed.dailyShifts || {};
      Object.keys(shifts).forEach((k) => {
        if (legacyMap[shifts[k]]) shifts[k] = legacyMap[shifts[k]];
      });
      return {
        ...structuredCloneSafe(DEFAULT_STATE),
        ...parsed,
        logs: Array.isArray(parsed.logs) ? parsed.logs : [],
        chapters: parsed.chapters || {},
        sessions: parsed.sessions || {},
        subjectSessionCounts: parsed.subjectSessionCounts || {},
        milestones: parsed.milestones || {},
        dailyShifts: shifts,
        dailyPlans: parsed.dailyPlans || {},
        nahaeeScores: parsed.nahaeeScores || {}
      };
    } catch (e) {
      return structuredCloneSafe(DEFAULT_STATE);
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function structuredCloneSafe(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function getCurrentPhase(todayJ) {
    const todayDays = daysBetweenJalali({ jy: 1405, jm: 1, jd: 1 }, todayJ);
    for (let i = 0; i < PHASES.length; i++) {
      const p = PHASES[i];
      const s = daysBetweenJalali({ jy: 1405, jm: 1, jd: 1 }, p.start);
      const e = daysBetweenJalali({ jy: 1405, jm: 1, jd: 1 }, p.end);
      if (todayDays >= s && todayDays <= e) return { index: i + 1, phase: p };
    }
    if (todayDays < 0) return { index: 1, phase: PHASES[0] };
    return { index: 4, phase: PHASES[3] };
  }

  function getSessionTotal(subjId) {
    const subj = SUBJECTS.find((s) => s.id === subjId);
    return Number(state.subjectSessionCounts[subjId]) || (subj ? subj.totalSessions : 40);
  }

  function getSessionEntry(subjId, num) {
    return (state.sessions[subjId] && state.sessions[subjId][num]) || { video: false, test: false };
  }

  function setSessionPart(subjId, num, part, value) {
    if (!state.sessions[subjId]) state.sessions[subjId] = {};
    const prev = state.sessions[subjId][num] || { video: false, test: false };
    state.sessions[subjId][num] = { ...prev, [part]: value };
  }

  function getSubjectSessionStats(subjId) {
    const total = getSessionTotal(subjId);
    let videoDone = 0;
    let testDone = 0;
    let fullyDone = 0;
    let nextVideo = null;
    let pendingTest = null;
    let nextIncomplete = null;

    for (let i = 1; i <= total; i++) {
      const st = getSessionEntry(subjId, i);
      if (st.video) videoDone++;
      if (st.test) testDone++;
      if (st.video && st.test) fullyDone++;
      if (!st.video && nextVideo === null) nextVideo = i;
      if (st.video && !st.test && pendingTest === null) pendingTest = i;
      if (!(st.video && st.test) && nextIncomplete === null) nextIncomplete = i;
    }

    return {
      total,
      videoDone,
      testDone,
      fullyDone,
      nextVideo,
      pendingTest,
      nextIncomplete: nextIncomplete || total
    };
  }

  function getYesterdayISO(date = new Date()) {
    const y = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
    return formatJalaliISO(gregorianToJalali(y));
  }

  function getPersianSaturdayOffset(date) {
    return (date.getDay() + 1) % 7;
  }

  function resolveShiftForDay(iso, prevDayIso, weekdayIndex) {
    if (state.dailyShifts[iso] && SHIFT_TYPES[state.dailyShifts[iso]]) {
      return state.dailyShifts[iso];
    }
    if (prevDayIso && state.dailyShifts[prevDayIso] === 'night') {
      return 'after_night';
    }
    return weekdayIndex === 6 ? 'off_full' : 'morning';
  }

  function initPWA() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      const btn = document.getElementById('install-pwa-btn');
      if (btn) btn.hidden = false;
    });
    const installBtn = document.getElementById('install-pwa-btn');
    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        installBtn.hidden = true;
      });
    }
  }

  function applyTheme() {
    const isDark = state.theme === 'dark';
    document.body.classList.toggle('dark', isDark);
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.textContent = isDark ? '☀️' : '🌙';
  }

  function initNavigation() {
    const navButtons = document.querySelectorAll('.bottom-nav .nav-item');
    const panels = document.querySelectorAll('.panel');
    navButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.target;
        navButtons.forEach((b) => b.classList.toggle('active', b === btn));
        panels.forEach((p) => p.classList.toggle('active', p.id === targetId));
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (targetId === 'panel-analytics') renderAnalytics();
        if (targetId === 'panel-roadmap') renderRoadmap();
        if (targetId === 'panel-planner') renderPlanner();
      });
    });
  }

  function renderHeaderAndCountdowns() {
    const now = new Date();
    const todayJ = gregorianToJalali(now);
    const todayISO = formatJalaliISO(todayJ);
    document.getElementById('header-date').textContent = formatJalaliPretty(todayJ, now);

    const { index } = getCurrentPhase(todayJ);
    document.getElementById('phase-pill').textContent = `فاز ${toPersianDigits(index)} از ۴`;

    const dPhase1 = Math.max(0, daysBetweenJalali(todayJ, EXAM_DATES.phase1End));
    const dNahaee = Math.max(0, daysBetweenJalali(todayJ, EXAM_DATES.nahaee1407));
    const dKonkoor = Math.max(0, daysBetweenJalali(todayJ, EXAM_DATES.konkoor1407));

    document.getElementById('countdown-cards').innerHTML = `
      <div class="countdown-box">
        <span class="countdown-num">${toPersianDigits(dPhase1)}</span>
        <span class="countdown-label">روز تا اتمام ۴ دوره</span>
      </div>
      <div class="countdown-box">
        <span class="countdown-num">${toPersianDigits(dNahaee)}</span>
        <span class="countdown-label">روز تا نهایی ۱۴۰۷</span>
      </div>
      <div class="countdown-box">
        <span class="countdown-num">${toPersianDigits(dKonkoor)}</span>
        <span class="countdown-label">روز تا کنکور ۱۴۰۷</span>
      </div>
    `;

    const dateInput = document.getElementById('log-date');
    if (dateInput && !dateInput.dataset.touched) {
      dateInput.value = toPersianDigits(todayISO);
    }
  }

  function renderTodayShiftAndWeekly() {
    const now = new Date();
    const todayJ = gregorianToJalali(now);
    const todayISO = formatJalaliISO(todayJ);
    const yesterdayISO = getYesterdayISO(now);
    const weekDates = getWeekDatesJalali(now);
    const todayInfo = weekDates.find((d) => d.isToday);
    const currentShift = resolveShiftForDay(todayISO, yesterdayISO, todayInfo ? todayInfo.weekdayIndex : 0);

    document.getElementById('today-weekday-badge').textContent = todayInfo ? todayInfo.display : 'امروز';

    const selector = document.getElementById('today-shift-selector');
    selector.innerHTML = Object.values(SHIFT_TYPES).map((s) => `
      <button type="button" class="shift-btn ${s.id === currentShift ? 'active' : ''}" data-shift="${s.id}">
        <strong>${s.title}</strong>
        <span>⏱ ${s.studyWindow}</span>
      </button>
    `).join('');

    selector.querySelectorAll('.shift-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosen = btn.dataset.shift;
        state.dailyShifts[todayISO] = chosen;
        if (chosen === 'night') {
          const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
          const tomorrowISO = formatJalaliISO(gregorianToJalali(tomorrow));
          state.dailyShifts[tomorrowISO] = 'after_night';
          showToast('شیفت امشب ثبت شد و فردا خودکار «استراحت بعد شبکاری» شد 🛌');
        }
        saveState();
        renderTodayShiftAndWeekly();
        renderPlanner();
      });
    });

    const shiftObj = SHIFT_TYPES[currentShift];
    const customPlan = state.dailyPlans[todayISO];
    document.getElementById('shift-mentor-tip').innerHTML = `
      <strong>⏰ پنجره طلایی مطالعه: ${escapeHtml(shiftObj.studyWindow)}</strong> (هدف: ${escapeHtml(shiftObj.shortTarget)})<br>
      <strong>پیشنهاد امروز:</strong> ${escapeHtml(customPlan || shiftObj.defaultPlan)}<br>
      <span style="color: var(--text-muted)">💡 ${escapeHtml(shiftObj.tip)}</span>
    `;

    const weekSet = new Set(weekDates.map((w) => w.iso));
    let weekMinutes = 0;
    let videoMinutes = 0;
    let practiceMinutes = 0;
    let weekTests = 0;

    state.logs.forEach((log) => {
      if (weekSet.has(log.dateISO)) {
        weekMinutes += Number(log.minutes) || 0;
        weekTests += Number(log.tests) || 0;
        if (log.type === 'video') videoMinutes += Number(log.minutes) || 0;
        else practiceMinutes += Number(log.minutes) || 0;
      }
    });

    const targetMins = (Number(state.weeklyTargetHours) || 20) * 60;
    const pct = Math.min(100, Math.round((weekMinutes / targetMins) * 100));
    const hoursNum = (weekMinutes / 60).toFixed(1).replace(/\.0$/, '');

    document.getElementById('weekly-hours-badge').textContent =
      `${toPersianDigits(hoursNum)} از ${toPersianDigits(state.weeklyTargetHours)} ساعت (${toPersianDigits(pct)}٪)`;
    document.getElementById('weekly-progress-fill').style.width = `${pct}%`;

    document.getElementById('weekly-split-metrics').innerHTML = `
      <span>🎬 فیلم: <strong>${formatMinutesFa(videoMinutes)}</strong></span>
      <span>✍️ تست و مرور: <strong>${formatMinutesFa(practiceMinutes)}</strong></span>
      <span>🧩 تست هفته: <strong>${toPersianDigits(weekTests)}</strong></span>
    `;
  }

  function loadTimerState() {
    try {
      const raw = localStorage.getItem(TIMER_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return { mode: 'stopwatch', running: false, startedAt: null, accumulatedMs: 0 };
  }

  function saveTimerState() {
    localStorage.setItem(TIMER_KEY, JSON.stringify(timerState));
  }

  function getElapsedMs() {
    if (!timerState.running || !timerState.startedAt) return timerState.accumulatedMs;
    return timerState.accumulatedMs + (Date.now() - timerState.startedAt);
  }

  function formatTimerClock(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = String(Math.floor(totalSec / 3600)).padStart(2, '0');
    const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
    const s = String(totalSec % 60).padStart(2, '0');
    return toPersianDigits(`${h}:${m}:${s}`);
  }

  function updateTimerUI() {
    const elapsed = getElapsedMs();
    let displayMs = elapsed;
    if (timerState.mode === 'pomodoro') {
      const target = 25 * 60 * 1000;
      displayMs = Math.max(0, target - elapsed);
      if (timerState.running && displayMs === 0) {
        timerState.accumulatedMs = target;
        timerState.running = false;
        timerState.startedAt = null;
        saveTimerState();
        showToast('آفرین! ۲۵ دقیقه پومودورو تمام شد 🎉');
      }
    }
    document.getElementById('timer-display').textContent = formatTimerClock(displayMs);
    document.getElementById('timer-start-btn').hidden = timerState.running;
    document.getElementById('timer-pause-btn').hidden = !timerState.running;
    document.getElementById('timer-save-btn').hidden = elapsed < 60000;
  }

  function initTimer() {
    const modeBtns = document.querySelectorAll('[data-timer-mode]');
    modeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.timerMode === timerState.mode);
      btn.addEventListener('click', () => {
        if (timerState.running) {
          showToast('ابتدا تایمر را متوقف کن.');
          return;
        }
        timerState.mode = btn.dataset.timerMode;
        timerState.accumulatedMs = 0;
        saveTimerState();
        modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
        updateTimerUI();
      });
    });

    document.getElementById('timer-start-btn').addEventListener('click', () => {
      timerState.running = true;
      timerState.startedAt = Date.now();
      saveTimerState();
      updateTimerUI();
    });

    document.getElementById('timer-pause-btn').addEventListener('click', () => {
      timerState.accumulatedMs = getElapsedMs();
      timerState.running = false;
      timerState.startedAt = null;
      saveTimerState();
      updateTimerUI();
    });

    document.getElementById('timer-reset-btn').addEventListener('click', () => {
      timerState.running = false;
      timerState.startedAt = null;
      timerState.accumulatedMs = 0;
      saveTimerState();
      updateTimerUI();
    });

    document.getElementById('timer-save-btn').addEventListener('click', () => {
      const mins = Math.max(1, Math.round(getElapsedMs() / 60000));
      document.getElementById('log-minutes').value = mins;
      timerState.running = false;
      timerState.startedAt = null;
      timerState.accumulatedMs = 0;
      saveTimerState();
      updateTimerUI();
      document.getElementById('log-subject').focus();
      showToast(`${toPersianDigits(mins)} دقیقه به فرم ثبت اضافه شد؛ درس را انتخاب و ثبت کن.`);
    });

    updateTimerUI();
    setInterval(updateTimerUI, 1000);
  }

  function syncSessionInputSuggestion() {
    const subjId = document.getElementById('log-subject').value;
    const type = document.getElementById('log-type').value;
    const stats = getSubjectSessionStats(subjId);
    const numInput = document.getElementById('log-session-num');
    if (type === 'video') {
      numInput.value = stats.nextVideo || stats.nextIncomplete;
    } else {
      numInput.value = stats.pendingTest || stats.nextIncomplete;
    }
  }

  function initLogForm() {
    const select = document.getElementById('log-subject');
    select.innerHTML = SUBJECTS.map(
      (s) => `<option value="${s.id}">${s.name} — ${s.teacher}</option>`
    ).join('');

    select.addEventListener('change', syncSessionInputSuggestion);
    document.getElementById('log-type').addEventListener('change', syncSessionInputSuggestion);
    syncSessionInputSuggestion();

    const dateInput = document.getElementById('log-date');
    dateInput.addEventListener('input', () => { dateInput.dataset.touched = '1'; });

    document.getElementById('study-log-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const subjectId = select.value;
      const type = document.getElementById('log-type').value;
      const sessionNum = parseInt(toEnglishDigits(document.getElementById('log-session-num').value || '0'), 10) || 0;
      const shouldSync = document.getElementById('log-session-sync').checked;
      const minutes = parseInt(toEnglishDigits(document.getElementById('log-minutes').value), 10);
      const parsedDate = parseJalaliISO(dateInput.value);
      const tests = parseInt(toEnglishDigits(document.getElementById('log-tests').value || '0'), 10) || 0;
      const correct = parseInt(toEnglishDigits(document.getElementById('log-correct').value || '0'), 10) || 0;
      const note = document.getElementById('log-note').value.trim();

      if (!parsedDate || parsedDate.jm < 1 || parsedDate.jm > 12 || parsedDate.jd < 1 || parsedDate.jd > 31) {
        showToast('فرمت تاریخ شمسی معتبر نیست (مثال: ۱۴۰۵/۰۹/۱۷)');
        return;
      }
      if (!minutes || minutes < 1) {
        showToast('مدت زمان مطالعه را درست وارد کن.');
        return;
      }
      if (correct > tests && tests > 0) {
        showToast('تعداد درست نمی‌تواند از کل تست بیشتر باشد.');
        return;
      }

      const logEntry = {
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        subjectId,
        type,
        sessionNum: sessionNum > 0 ? sessionNum : null,
        minutes,
        tests,
        correct,
        note,
        dateISO: formatJalaliISO(parsedDate),
        createdAt: new Date().toISOString()
      };

      state.logs.unshift(logEntry);

      let syncedMsg = '';
      if (shouldSync && sessionNum > 0 && sessionNum <= getSessionTotal(subjectId)) {
        if (type === 'video') {
          setSessionPart(subjectId, sessionNum, 'video', true);
          syncedMsg = ` (فیلم جلسه ${toPersianDigits(sessionNum)} تیک خورد)`;
        } else {
          setSessionPart(subjectId, sessionNum, 'test', true);
          syncedMsg = ` (تست/مرور جلسه ${toPersianDigits(sessionNum)} تیک خورد)`;
        }
      }

      saveState();
      document.getElementById('log-tests').value = '0';
      document.getElementById('log-correct').value = '0';
      document.getElementById('log-note').value = '';
      syncSessionInputSuggestion();
      renderTodayShiftAndWeekly();
      renderRoadmap();
      showToast(`مطالعه ثبت شد${syncedMsg} ✅`);
    });
  }

  function renderRoadmap() {
    const todayJ = gregorianToJalali(new Date());
    const { phase: currentPhase } = getCurrentPhase(todayJ);

    const phasesContainer = document.getElementById('phases-container');
    phasesContainer.innerHTML = PHASES.map((p) => {
      const isCurrent = p.id === currentPhase.id;
      const doneCount = p.milestones.filter((m) => state.milestones[m.id]).length;
      return `
        <div class="phase-card ${isCurrent ? 'current' : ''}">
          <div class="phase-head">
            <h3>${p.title}</h3>
            <span class="badge ${isCurrent ? 'badge-teal' : 'badge-neutral'}">${isCurrent ? 'فاز فعلی' : p.range}</span>
          </div>
          <p class="phase-desc"><strong>بازه:</strong> ${p.range} — ${p.desc}</p>
          <div>
            ${p.milestones.map((m) => {
              const checked = !!state.milestones[m.id];
              return `
                <label class="milestone-item ${checked ? 'done' : ''}">
                  <input type="checkbox" data-milestone="${m.id}" ${checked ? 'checked' : ''} />
                  <span>${m.text}</span>
                </label>
              `;
            }).join('')}
          </div>
          <div class="muted-text" style="margin-top:6px;margin-bottom:0;">تکمیل‌شده: ${toPersianDigits(doneCount)} از ${toPersianDigits(p.milestones.length)}</div>
        </div>
      `;
    }).join('');

    phasesContainer.querySelectorAll('input[data-milestone]').forEach((cb) => {
      cb.addEventListener('change', () => {
        state.milestones[cb.dataset.milestone] = cb.checked;
        saveState();
        renderRoadmap();
      });
    });

    document.querySelectorAll('#roadmap-view-tabs .subview-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.roadmapView === activeRoadmapView);
    });
    document.getElementById('roadmap-sessions-view').hidden = activeRoadmapView !== 'sessions';
    document.getElementById('roadmap-chapters-view').hidden = activeRoadmapView !== 'chapters';

    if (activeRoadmapView === 'sessions') {
      renderSessionsView(todayJ);
    } else {
      renderChaptersView();
    }
  }

  function renderSessionsView(todayJ) {
    let specTotal = 0;
    let specDone = 0;
    let specVideos = 0;
    SUBJECTS.filter((s) => s.group === 'تخصصی').forEach((s) => {
      const st = getSubjectSessionStats(s.id);
      specTotal += st.total;
      specDone += st.fullyDone;
      specVideos += st.videoDone;
    });

    const specPct = specTotal ? Math.round((specDone / specTotal) * 100) : 0;
    document.getElementById('roadmap-main-badge').textContent = `تخصصی: ${toPersianDigits(specDone)} از ${toPersianDigits(specTotal)} جلسه (${toPersianDigits(specPct)}٪)`;

    const daysLeftPhase1 = Math.max(7, daysBetweenJalali(todayJ, EXAM_DATES.phase1End));
    const weeksLeft = daysLeftPhase1 / 7;
    const remainingSpec = Math.max(0, specTotal - specDone);
    const paceNeeded = (remainingSpec / weeksLeft).toFixed(1);

    document.getElementById('sessions-pace-summary').innerHTML = `
      <strong>📌 ریتم مورد نیاز تا پایان مرداد ۱۴۰۶:</strong> از <strong>${toPersianDigits(specTotal)} جلسه تخصصی</strong>، تا الان <strong>${toPersianDigits(specDone)} جلسه</strong> کامل (و ${toPersianDigits(specVideos)} فیلم) زده شده.<br>
      برای اتمام در ${toPersianDigits(Math.round(weeksLeft))} هفته باقی‌مانده: میانگین <strong>${toPersianDigits(paceNeeded)} جلسه در هفته</strong> لازم است.
    `;

    const tabsEl = document.getElementById('session-subject-tabs');
    tabsEl.innerHTML = SUBJECTS.map((s) => {
      const st = getSubjectSessionStats(s.id);
      return `
        <button type="button" class="chip-tab ${s.id === activeSessionSubjectTab ? 'active' : ''}" data-sess-subj="${s.id}">
          ${s.name.replace(' (نهایی)', '').replace(' (شروع از مهر)', '')} (${toPersianDigits(st.fullyDone)}/${toPersianDigits(st.total)})
        </button>
      `;
    }).join('');

    tabsEl.querySelectorAll('.chip-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSessionSubjectTab = btn.dataset.sessSubj;
        renderRoadmap();
      });
    });

    const subjObj = SUBJECTS.find((s) => s.id === activeSessionSubjectTab);
    const stats = getSubjectSessionStats(activeSessionSubjectTab);
    document.getElementById('session-count-input').value = stats.total;

    const currentNum = stats.nextIncomplete;
    const curState = getSessionEntry(activeSessionSubjectTab, currentNum);

    document.getElementById('session-current-card').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong>${subjObj.name} — جلسه در نوبت: ${toPersianDigits(currentNum)} از ${toPersianDigits(stats.total)}</strong>
        <span class="badge badge-teal">${subjObj.teacher}</span>
      </div>
      <div class="current-session-actions">
        <button type="button" class="btn ${curState.video ? 'btn-primary' : 'btn-secondary'}" data-toggle-cur="video">
          ${curState.video ? '✓ فیلم دیده شد' : '🎬 فیلم را دیدم'}
        </button>
        <button type="button" class="btn ${curState.test ? 'btn-primary' : 'btn-secondary'}" data-toggle-cur="test">
          ${curState.test ? '✓ تست/مرور کامل' : '🧩 تست و مرور زدم'}
        </button>
      </div>
    `;

    document.querySelectorAll('[data-toggle-cur]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const part = btn.dataset.toggleCur;
        const cur = getSessionEntry(activeSessionSubjectTab, currentNum);
        setSessionPart(activeSessionSubjectTab, currentNum, part, !cur[part]);
        saveState();
        syncSessionInputSuggestion();
        renderRoadmap();
      });
    });

    const gridEl = document.getElementById('session-grid');
    let tiles = '';
    for (let i = 1; i <= stats.total; i++) {
      const st = getSessionEntry(activeSessionSubjectTab, i);
      let cls = '';
      let subLabel = 'نمانده';
      if (st.video && st.test) {
        cls = 'is-done';
        subLabel = 'کامل ✓';
      } else if (st.video) {
        cls = 'has-video';
        subLabel = 'فیلم';
      } else if (st.test) {
        cls = 'has-video';
        subLabel = 'تست';
      }
      tiles += `
        <button type="button" class="session-tile ${cls}" data-tile-num="${i}">
          <span>${toPersianDigits(i)}</span>
          <small>${subLabel}</small>
        </button>
      `;
    }
    gridEl.innerHTML = tiles;

    gridEl.querySelectorAll('.session-tile').forEach((tile) => {
      tile.addEventListener('click', () => {
        const num = Number(tile.dataset.tileNum);
        const st = getSessionEntry(activeSessionSubjectTab, num);
        if (!st.video && !st.test) {
          setSessionPart(activeSessionSubjectTab, num, 'video', true);
          setSessionPart(activeSessionSubjectTab, num, 'test', false);
        } else if (st.video && !st.test) {
          setSessionPart(activeSessionSubjectTab, num, 'video', true);
          setSessionPart(activeSessionSubjectTab, num, 'test', true);
        } else {
          setSessionPart(activeSessionSubjectTab, num, 'video', false);
          setSessionPart(activeSessionSubjectTab, num, 'test', false);
        }
        saveState();
        syncSessionInputSuggestion();
        renderRoadmap();
      });
    });
  }

  function renderChaptersView() {
    let totalChecks = 0;
    let doneChecks = 0;
    Object.values(CURRICULUM).forEach((chapters) => {
      chapters.forEach((ch) => {
        totalChecks += 4;
        const st = state.chapters[ch.id] || {};
        if (st.video) doneChecks++;
        if (st.test_m3) doneChecks++;
        if (st.test_full) doneChecks++;
        if (st.nahaee) doneChecks++;
      });
    });
    const totalPct = totalChecks ? Math.round((doneChecks / totalChecks) * 100) : 0;
    document.getElementById('roadmap-main-badge').textContent = `فصول: ${toPersianDigits(totalPct)}٪`;

    const tabsEl = document.getElementById('subject-tabs');
    tabsEl.innerHTML = SUBJECTS.map((s) => `
      <button type="button" class="chip-tab ${s.id === activeSubjectTab ? 'active' : ''}" data-subj="${s.id}">
        ${s.name.replace(' (نهایی)', '').replace(' (شروع از مهر)', '')}
      </button>
    `).join('');

    tabsEl.querySelectorAll('.chip-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSubjectTab = btn.dataset.subj;
        renderRoadmap();
      });
    });

    const chapters = CURRICULUM[activeSubjectTab] || [];
    const stageLabels = [
      { key: 'video', label: 'فیلم' },
      { key: 'test_m3', label: 'تست مضرب۳' },
      { key: 'test_full', label: 'تست کامل' },
      { key: 'nahaee', label: 'تشریحی' }
    ];

    const listEl = document.getElementById('chapter-list');
    listEl.innerHTML = chapters.map((ch) => {
      const st = state.chapters[ch.id] || {};
      return `
        <div class="chapter-row">
          <div class="chapter-title-row">
            <span class="chapter-name">${ch.name}</span>
            ${ch.tag ? `<span class="badge ${ch.tag === 'اولویت اول' ? 'badge-warn' : 'badge-accent'}">${ch.tag}</span>` : ''}
          </div>
          <div class="chapter-stages">
            ${stageLabels.map((stg) => `
              <button type="button" class="stage-btn ${st[stg.key] ? 'done' : ''}"
                data-ch="${ch.id}" data-stage="${stg.key}">
                ${st[stg.key] ? '✓ ' : ''}${stg.label}
              </button>
            `).join('')}
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.stage-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chId = btn.dataset.ch;
        const stage = btn.dataset.stage;
        if (!state.chapters[chId]) state.chapters[chId] = {};
        state.chapters[chId][stage] = !state.chapters[chId][stage];
        saveState();
        renderRoadmap();
      });
    });
  }

  function initRoadmapEvents() {
    document.querySelectorAll('#roadmap-view-tabs .subview-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeRoadmapView = btn.dataset.roadmapView;
        renderRoadmap();
      });
    });

    document.getElementById('save-session-count-btn').addEventListener('click', () => {
      const val = parseInt(toEnglishDigits(document.getElementById('session-count-input').value), 10);
      if (!val || val < 1 || val > 100) {
        showToast('عدد معتبر بین ۱ تا ۱۰۰ وارد کن.');
        return;
      }
      state.subjectSessionCounts[activeSessionSubjectTab] = val;
      saveState();
      syncSessionInputSuggestion();
      renderRoadmap();
      showToast(`تعداد کل جلسات روی ${toPersianDigits(val)} تنظیم شد.`);
    });
  }

  function renderPlanner() {
    const now = new Date();
    const weekDates = getWeekDatesJalali(now);
    const listEl = document.getElementById('weekly-planner-list');
    let plannedHoursSum = 0;

    const daysHtml = weekDates.map((day, idx) => {
      const prevIso = idx > 0 ? weekDates[idx - 1].iso : getYesterdayISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() - getPersianSaturdayOffset(now)));
      const shiftId = resolveShiftForDay(day.iso, prevIso, day.weekdayIndex);
      const shiftObj = SHIFT_TYPES[shiftId];
      plannedHoursSum += shiftObj.avgHours;
      const planText = state.dailyPlans[day.iso] ?? shiftObj.defaultPlan;

      return `
        <div class="planner-day ${day.isToday ? 'today' : ''}">
          <div class="planner-day-top">
            <div>
              <strong>${day.display}</strong>
              ${day.isToday ? '<span class="badge badge-teal">امروز</span>' : ''}
              <div class="history-meta">⏰ ${shiftObj.studyWindow} • ${shiftObj.shortTarget}</div>
            </div>
            <select data-plan-shift="${day.iso}" data-day-idx="${idx}">
              ${Object.values(SHIFT_TYPES).map((s) =>
                `<option value="${s.id}" ${s.id === shiftId ? 'selected' : ''}>${s.title}</option>`
              ).join('')}
            </select>
          </div>
          <input type="text" class="planner-note-input" data-plan-note="${day.iso}"
            value="${escapeHtml(planText)}" placeholder="برنامه امروزت را بنویس..." />
        </div>
      `;
    }).join('');

    const roundedSum = plannedHoursSum.toFixed(1).replace(/\.0$/, '');
    const targetH = Number(state.weeklyTargetHours) || 20;
    const summaryClass = plannedHoursSum >= targetH - 2 ? 'badge-teal' : 'badge-warn';

    listEl.innerHTML = `
      <div class="planner-summary-bar">
        <span>جمع ساعات پیش‌بینی‌شده با این شیفت‌ها:</span>
        <span class="badge ${summaryClass}">${toPersianDigits(roundedSum)} ساعت (هدف: ${toPersianDigits(targetH)})</span>
      </div>
      ${daysHtml}
    `;

    listEl.querySelectorAll('select[data-plan-shift]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const iso = sel.dataset.planShift;
        const idx = Number(sel.dataset.dayIdx);
        const chosen = sel.value;
        state.dailyShifts[iso] = chosen;
        state.dailyPlans[iso] = SHIFT_TYPES[chosen].defaultPlan;

        if (chosen === 'night' && idx < 6) {
          const nextIso = weekDates[idx + 1].iso;
          state.dailyShifts[nextIso] = 'after_night';
          state.dailyPlans[nextIso] = SHIFT_TYPES.after_night.defaultPlan;
          showToast('چون شبکاری انتخاب شد، روز بعد خودکار «بعد شبکاری» تنظیم شد 🛌');
        }
        saveState();
        renderPlanner();
        renderTodayShiftAndWeekly();
      });
    });

    listEl.querySelectorAll('input[data-plan-note]').forEach((inp) => {
      inp.addEventListener('change', () => {
        state.dailyPlans[inp.dataset.planNote] = inp.value;
        saveState();
        if (inp.dataset.planNote === formatJalaliISO(gregorianToJalali(new Date()))) {
          renderTodayShiftAndWeekly();
        }
        showToast('برنامه روز ذخیره شد.');
      });
    });
  }

  function autoPlanCurrentWeek() {
    const now = new Date();
    const weekDates = getWeekDatesJalali(now);
    const todayJ = gregorianToJalali(now);
    const { index: phaseIdx } = getCurrentPhase(todayJ);

    const virtualSessions = {};
    const activeOrder = phaseIdx === 1
      ? ['zist', 'shimi', 'fizik', 'riazi']
      : (phaseIdx === 2
        ? ['adabiat', 'arabi', 'dini', 'zist', 'shimi', 'fizik', 'riazi']
        : ['salamat_hoviat', 'zaban', 'adabiat', 'arabi', 'dini', 'zist', 'shimi', 'fizik', 'riazi']);

    SUBJECTS.forEach((s) => {
      const total = getSessionTotal(s.id);
      virtualSessions[s.id] = { total, items: {} };
      for (let i = 1; i <= total; i++) {
        virtualSessions[s.id].items[i] = { ...getSessionEntry(s.id, i) };
      }
    });

    const cleanName = (id) => SUBJECTS.find((s) => s.id === id).name
      .replace(' (شروع از مهر)', '').replace(' (نهایی)', '');

    const pickNextVideo = (preferredIds) => {
      for (const id of preferredIds) {
        const vs = virtualSessions[id];
        if (!vs) continue;
        for (let i = 1; i <= vs.total; i++) {
          if (!vs.items[i].video) {
            vs.items[i].video = true;
            return { subjId: id, sessionNum: i, name: cleanName(id) };
          }
        }
      }
      return null;
    };

    const pickPendingTest = (preferredIds) => {
      for (const id of preferredIds) {
        const vs = virtualSessions[id];
        if (!vs) continue;
        for (let i = 1; i <= vs.total; i++) {
          if (vs.items[i].video && !vs.items[i].test) {
            vs.items[i].test = true;
            return { subjId: id, sessionNum: i, name: cleanName(id) };
          }
        }
      }
      return null;
    };

    const heavyList = ['riazi', 'fizik', 'shimi', 'zist'];
    const lightList = phaseIdx === 1 ? ['zist', 'shimi', 'fizik', 'riazi'] : ['adabiat', 'arabi', 'dini', 'salamat_hoviat', 'zaban'];

    weekDates.forEach((day, idx) => {
      const prevIso = idx > 0 ? weekDates[idx - 1].iso : getYesterdayISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() - getPersianSaturdayOffset(now)));
      const shiftId = resolveShiftForDay(day.iso, prevIso, day.weekdayIndex);

      const rotatedHeavy = heavyList.slice(idx % heavyList.length).concat(heavyList.slice(0, idx % heavyList.length));
      const rotatedLight = lightList.slice(idx % lightList.length).concat(lightList.slice(0, idx % lightList.length));
      const rotatedAll = activeOrder.slice(idx % activeOrder.length).concat(activeOrder.slice(0, idx % activeOrder.length));

      if (shiftId === 'morning') {
        const v = pickNextVideo(rotatedLight) || pickNextVideo(rotatedAll);
        state.dailyPlans[day.iso] = v
          ? `۱۶:۰۰ تا ۱۸:۳۰: فیلم ${v.name} — جلسه ${toPersianDigits(v.sessionNum)} (دور ۱.۳۵x) + مرور جزوه`
          : `۱۶:۰۰ تا ۱۸:۳۰: مرور و تست تشریحی مباحث کلیدی هفته`;
      } else if (shiftId === 'evening') {
        const v = pickNextVideo(rotatedHeavy) || pickNextVideo(rotatedAll);
        const t = pickPendingTest(rotatedHeavy) || pickPendingTest(rotatedAll);
        const vStr = v ? `فیلم ${v.name} جلسه ${toPersianDigits(v.sessionNum)}` : 'مرور فرمول‌ها و جزوه';
        const tStr = t ? `تست جلسه ${toPersianDigits(t.sessionNum)} ${t.name}` : 'حل تمرین جزوه و کتاب درسی';
        state.dailyPlans[day.iso] = `۸:۳۰ تا ۱۱:۳۰ صبح: ${vStr} + ${tStr}`;
      } else if (shiftId === 'night') {
        const v = pickNextVideo(rotatedAll);
        if (v && virtualSessions[v.subjId] && virtualSessions[v.subjId].items[v.sessionNum]) {
          virtualSessions[v.subjId].items[v.sessionNum].test = true;
        }
        state.dailyPlans[day.iso] = v
          ? `۹:۳۰ تا ۱۶:۰۰: تکمیل جلسه ${toPersianDigits(v.sessionNum)} ${v.name} (فیلم + تست مضرب ۳) | ۱۶ تا ۱۷:۳۰ چرت`
          : `۹:۳۰ تا ۱۶:۰۰: آزمون زمان‌دار و تست مروری | ۱۶ تا ۱۷:۳۰ چرت`;
      } else if (shiftId === 'after_night') {
        const t = pickPendingTest(rotatedAll);
        state.dailyPlans[day.iso] = t
          ? `خواب تا ۱۴:۳۰ | ۱۶:۳۰ تا ۱۹:۰۰: فقط تست مضرب ۳ و مرورِ جلسه ${toPersianDigits(t.sessionNum)} ${t.name}`
          : `خواب تا ۱۴:۳۰ | ۱۶:۳۰ تا ۱۹:۰۰: مرور سبک کتاب درسی و تست‌های قبلی (فیلم جدید ممنوع)`;
      } else {
        const v = pickNextVideo(rotatedHeavy) || pickNextVideo(rotatedAll);
        const t = pickPendingTest(rotatedLight) || pickPendingTest(rotatedAll);
        const b1 = v ? `فیلم و تمرین جلسه ${toPersianDigits(v.sessionNum)} ${v.name}` : 'جمع‌بندی و آزمون تخصصی';
        const b2 = t ? `تست و تکمیل جلسه ${toPersianDigits(t.sessionNum)} ${t.name}` : 'مرور کتاب درسی و نکات هایلایت‌شده';
        state.dailyPlans[day.iso] = `صبح ۹ تا ۱۱:۳۰: ${b1} | عصر ۱۶:۳۰ تا ۱۹: ${b2} | شب: وقت خانواده`;
      }
    });

    saveState();
    renderPlanner();
    renderTodayShiftAndWeekly();
    showToast('برنامه هفتگی دقیقاً بر اساس جلسات باقی‌مانده چیده شد 🎯');
  }

  function renderAnalytics() {
    let totalMins = 0;
    let totalTests = 0;
    let totalCorrect = 0;
    let videoMins = 0;
    const bySubject = {};
    SUBJECTS.forEach((s) => { bySubject[s.id] = 0; });

    state.logs.forEach((l) => {
      const m = Number(l.minutes) || 0;
      totalMins += m;
      totalTests += Number(l.tests) || 0;
      totalCorrect += Number(l.correct) || 0;
      if (l.type === 'video') videoMins += m;
      bySubject[l.subjectId] = (bySubject[l.subjectId] || 0) + m;
    });

    const totalHours = (totalMins / 60).toFixed(1).replace(/\.0$/, '');
    const avgPct = totalTests > 0 ? Math.round((totalCorrect / totalTests) * 100) : 0;
    const videoRatio = totalMins > 0 ? Math.round((videoMins / totalMins) * 100) : 0;

    document.getElementById('analytics-kpis').innerHTML = `
      <div class="kpi-card">
        <span class="kpi-val">${toPersianDigits(totalHours)} ساعت</span>
        <span class="kpi-lbl">مجموع کل مطالعه تا امروز</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-val">${toPersianDigits(totalTests)}</span>
        <span class="kpi-lbl">کل تست‌های زده‌شده</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-val">${toPersianDigits(avgPct)}٪</span>
        <span class="kpi-lbl">میانگین درصد کل تست‌ها</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-val">${toPersianDigits(videoRatio)}٪ فیلم</span>
        <span class="kpi-lbl">سهم فیلم در برابر تست/مرور</span>
      </div>
    `;

    const insights = [];
    if (totalMins === 0) {
      insights.push({
        cls: '',
        text: 'هنوز گزارشی ثبت نکرده‌ای! امروز حتی اگر یک پارت ۳۰ دقیقه‌ای فیلم یا تست زدی، ثبتش کن تا موتور سوابق مطالعاتی‌ات روشن شود.'
      });
    } else {
      if (videoRatio > 58) {
        insights.push({
          cls: 'warn',
          text: `هشدار تله فیلم‌بینی: ${toPersianDigits(videoRatio)}٪ وقتت صرف دیدن فیلم شده! در روزهای بعد شبکاری و آف کامل، جلساتی که فیلمشان دیده شده را با تست ببند.`
        });
      } else {
        insights.push({
          cls: 'good',
          text: `تعادل عالی بین فیلم (${toPersianDigits(videoRatio)}٪) و تست/مرور (${toPersianDigits(100 - videoRatio)}٪)! دقیقاً روی ریل استاندارد هستی.`
        });
      }
      if ((bySubject.zist || 0) < totalMins * 0.22 && totalMins > 300) {
        insights.push({
          cls: 'warn',
          text: 'سهم زیست‌شناسی کمتر از حد استاندارد تجربی است؛ مدار مهر عظیمی و مرور کتاب درسی را اولویت اول بگذار.'
        });
      }
    }
    document.getElementById('mentor-insights-list').innerHTML = insights.map((i) => `
      <div class="insight-item ${i.cls}">${i.text}</div>
    `).join('');

    const maxSubjMins = Math.max(60, ...Object.values(bySubject));
    document.getElementById('subject-stats-list').innerHTML = SUBJECTS.map((s) => {
      const m = bySubject[s.id] || 0;
      const pct = Math.round((m / maxSubjMins) * 100);
      return `
        <div class="stat-bar-item">
          <div class="stat-bar-head">
            <span>${s.name}</span>
            <strong>${formatMinutesFa(m)}</strong>
          </div>
          <div class="progress-track" style="height:8px;margin-bottom:4px;">
            <div class="progress-fill" style="width:${pct}%;background:${s.color};"></div>
          </div>
        </div>
      `;
    }).join('');

    const filterEl = document.getElementById('history-filter');
    const prevFilter = filterEl.value || 'all';
    filterEl.innerHTML = `<option value="all">همه درس‌ها</option>` +
      SUBJECTS.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
    filterEl.value = prevFilter;
    renderHistoryList(prevFilter);
  }

  function renderHistoryList(subjectFilter) {
    const typeLabels = {
      video: '🎬 فیلم',
      test_m3: '🧩 تست مضرب ۳',
      test_full: '⚡ تست کامل',
      nahaee: '✍️ تشریحی نهایی',
      review: '🔁 مرور'
    };
    const filtered = subjectFilter === 'all'
      ? state.logs
      : state.logs.filter((l) => l.subjectId === subjectFilter);

    const listEl = document.getElementById('study-history-list');
    if (filtered.length === 0) {
      listEl.innerHTML = `<p class="muted-text">موردی برای نمایش وجود ندارد.</p>`;
      return;
    }

    listEl.innerHTML = filtered.slice(0, 80).map((l) => {
      const subj = SUBJECTS.find((s) => s.id === l.subjectId);
      const sessText = l.sessionNum ? ` • جلسه ${toPersianDigits(l.sessionNum)}` : '';
      const testText = l.tests > 0
        ? ` | ${toPersianDigits(l.tests)} تست (${toPersianDigits(l.correct)} درست)`
        : '';
      return `
        <div class="history-item">
          <div>
            <strong>${subj ? subj.name : l.subjectId}</strong>
            <span class="badge badge-neutral">${typeLabels[l.type] || l.type}</span>
            <div class="history-meta">${toPersianDigits(l.dateISO)}${sessText} • ${formatMinutesFa(l.minutes)}${testText}</div>
            ${l.note ? `<div class="history-meta">${escapeHtml(l.note)}</div>` : ''}
          </div>
          <button type="button" class="delete-log-btn" data-del-log="${l.id}">حذف</button>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('button[data-del-log]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.logs = state.logs.filter((x) => x.id !== btn.dataset.delLog);
        saveState();
        renderAnalytics();
        renderTodayShiftAndWeekly();
        showToast('رکورد حذف شد.');
      });
    });
  }

  function renderBackupAndSettings() {
    document.getElementById('weekly-target-input').value = state.weeklyTargetHours;
    const infoEl = document.getElementById('last-backup-info');
    infoEl.textContent = state.lastBackupAt
      ? `آخرین خروجی بکاپ: ${state.lastBackupAt}`
      : 'هنوز خروجی JSON نگرفته‌ای.';

    const nahaeeEl = document.getElementById('nahaee-scores-list');
    nahaeeEl.innerHTML = NAHAEE_EXAMS.map((ex) => {
      const val = state.nahaeeScores[ex.id] ?? '';
      return `
        <div class="nahaee-row">
          <label for="${ex.id}">${ex.label}</label>
          <input id="${ex.id}" type="number" step="0.25" min="0" max="20" placeholder="۲۰"
            value="${escapeHtml(val)}" data-nahaee-id="${ex.id}" />
        </div>
      `;
    }).join('');

    const updateNahaeeAvg = () => {
      const vals = Object.values(state.nahaeeScores).map(Number).filter((n) => !isNaN(n) && n > 0);
      const avgEl = document.getElementById('nahaee-avg-badge');
      if (vals.length === 0) {
        avgEl.textContent = 'میانگین: -';
      } else {
        const avg = (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2);
        avgEl.textContent = `میانگین (${toPersianDigits(vals.length)} درس): ${toPersianDigits(avg)}`;
      }
    };
    updateNahaeeAvg();

    nahaeeEl.querySelectorAll('input[data-nahaee-id]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const v = parseFloat(toEnglishDigits(inp.value));
        if (isNaN(v) || v < 0 || v > 20) {
          delete state.nahaeeScores[inp.dataset.nahaeeId];
          inp.value = '';
        } else {
          state.nahaeeScores[inp.dataset.nahaeeId] = v;
        }
        saveState();
        updateNahaeeAvg();
      });
    });
  }

  function initBackupAndSettingsEvents() {
    document.getElementById('save-target-btn').addEventListener('click', () => {
      const val = parseInt(toEnglishDigits(document.getElementById('weekly-target-input').value), 10);
      if (!val || val < 5 || val > 60) {
        showToast('عدد معتبر بین ۵ تا ۶۰ وارد کن.');
        return;
      }
      state.weeklyTargetHours = val;
      saveState();
      renderTodayShiftAndWeekly();
      renderPlanner();
      showToast(`هدف هفتگی روی ${toPersianDigits(val)} ساعت تنظیم شد.`);
    });

    document.getElementById('export-json-btn').addEventListener('click', () => {
      const todayISO = formatJalaliISO(gregorianToJalali(new Date())).replace(/\//g, '-');
      state.lastBackupAt = toPersianDigits(formatJalaliISO(gregorianToJalali(new Date())));
      saveState();
      const payload = {
        app: 'MedPath-1407-PWA',
        version: 3,
        exportedAtJalali: state.lastBackupAt,
        exportedAtISO: new Date().toISOString(),
        data: state
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sabeghe-motaleati-${todayISO}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      renderBackupAndSettings();
      showToast('فایل سابقه مطالعاتی (JSON) دانلود شد ✅');
    });

    document.getElementById('import-json-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          const incoming = parsed.data ? parsed.data : parsed;
          if (!incoming || !Array.isArray(incoming.logs)) {
            throw new Error('Invalid format');
          }
          if (!confirm(`آیا مطمئنی می‌خواهی ${toPersianDigits(incoming.logs.length)} رکورد مطالعه از فایل جایگزین شود؟`)) {
            return;
          }
          state = { ...structuredCloneSafe(DEFAULT_STATE), ...incoming };
          saveState();
          applyTheme();
          syncSessionInputSuggestion();
          renderAll();
          showToast('سوابق مطالعاتی با موفقیت بازیابی شد ✅');
        } catch (err) {
          showToast('فایل JSON معتبر نیست!');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    document.getElementById('reset-all-btn').addEventListener('click', () => {
      if (!confirm('هشدار: کل سوابق مطالعاتی، جلسات، فصل‌ها و نمرات پاک می‌شوند! قبلش بکاپ JSON گرفته‌ای؟')) return;
      if (!confirm('آیا کاملاً مطمئن هستی؟ این کار قابل بازگشت نیست.')) return;
      state = structuredCloneSafe(DEFAULT_STATE);
      saveState();
      applyTheme();
      syncSessionInputSuggestion();
      renderAll();
      showToast('همه داده‌ها پاک شد.');
    });
  }

  function renderAll() {
    renderHeaderAndCountdowns();
    renderTodayShiftAndWeekly();
    renderRoadmap();
    renderPlanner();
    renderAnalytics();
    renderBackupAndSettings();
  }

  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();
    document.getElementById('theme-toggle').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      saveState();
      applyTheme();
    });

    document.getElementById('auto-plan-btn').addEventListener('click', autoPlanCurrentWeek);
    document.getElementById('history-filter').addEventListener('change', (e) => renderHistoryList(e.target.value));

    initPWA();
    initNavigation();
    initTimer();
    initLogForm();
    initRoadmapEvents();
    initBackupAndSettingsEvents();
    renderAll();
  });
})();