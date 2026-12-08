(function () {
  const STORAGE_KEY = 'medpath_1407_state_v1';
  const TIMER_KEY = 'medpath_1407_timer_v1';
  const {
    EXAM_DATES, SHIFT_TYPES, SUBJECTS, NAHAEE_BOOKS, PHASES, CURRICULUM, NAHAEE_EXAMS
  } = window.APP_DATA;
  const {
    toPersianDigits, toEnglishDigits, gregorianToJalali, formatJalaliISO,
    parseJalaliISO, daysBetweenJalali, getWeekDatesJalali, formatJalaliPretty, formatMinutesFa
  } = window.Jalali;

  const DEFAULT_STATE = {
    theme: 'light',
    weeklyTargetHours: 20,
    examMode: 'only1407',
    nahaee1406Targets: [],
    logs: [],
    chapters: {},
    sessions: {},
    subjectSessionCounts: {},
    milestones: {},
    dailyShifts: {},
    dailySubjects: {},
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
        examMode: parsed.examMode === 'nahaee1406' ? 'nahaee1406' : 'only1407',
        nahaee1406Targets: Array.isArray(parsed.nahaee1406Targets) ? parsed.nahaee1406Targets : [],
        logs: Array.isArray(parsed.logs) ? parsed.logs : [],
        chapters: parsed.chapters || {},
        sessions: parsed.sessions || {},
        subjectSessionCounts: parsed.subjectSessionCounts || {},
        milestones: parsed.milestones || {},
        dailyShifts: shifts,
        dailySubjects: parsed.dailySubjects || {},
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
    showToast._t = setTimeout(() => el.classList.remove('show'), 2900);
  }

  function cleanSubjName(id) {
    const s = SUBJECTS.find((x) => x.id === id);
    if (!s) return id;
    return s.name.replace(' (شروع از مهر)', '').replace(' (نهایی)', '');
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
      allDone: fullyDone === total,
      nextVideo,
      pendingTest,
      nextIncomplete: nextIncomplete || total
    };
  }

  function getNextChapterForSubject(subjId, stageKey = 'video') {
    const list = CURRICULUM[subjId] || [];
    for (const ch of list) {
      const st = state.chapters[ch.id] || {};
      if (!st[stageKey]) return ch;
    }
    return null;
  }

  function getBookReadiness(book) {
    const chapters = (CURRICULUM[book.subjectId] || []).filter((c) => c.id.startsWith(book.prefix));
    const total = chapters.length;
    let videoCount = 0;
    let nahaeeCount = 0;
    let nextChapter = null;

    chapters.forEach((c) => {
      const st = state.chapters[c.id] || {};
      if (st.video) videoCount++;
      if (st.nahaee) nahaeeCount++;
      if (!st.nahaee && !nextChapter) nextChapter = c;
    });

    const isReady = total > 0 && nahaeeCount === total;
    const isVideoReady = total > 0 && videoCount === total && !isReady;
    return {
      book,
      total,
      videoCount,
      nahaeeCount,
      remaining: Math.max(0, total - nahaeeCount),
      isReady,
      isVideoReady,
      nextChapter
    };
  }

  function getNahaee1406NextTask(todayJ) {
    if (state.examMode !== 'nahaee1406' || state.nahaee1406Targets.length === 0) return null;
    const daysLeft = Math.max(1, daysBetweenJalali(todayJ, EXAM_DATES.nahaee1406));
    const weeksLeft = Math.max(1, daysLeft / 7);
    let totalRemaining = 0;
    let chosenReadiness = null;

    state.nahaee1406Targets.forEach((bId) => {
      const book = NAHAEE_BOOKS.find((b) => b.id === bId);
      if (!book) return;
      const r = getBookReadiness(book);
      totalRemaining += r.remaining;
      if (!r.isReady && !chosenReadiness) chosenReadiness = r;
    });

    if (!chosenReadiness) {
      return { allReady: true, daysLeft, totalRemaining: 0 };
    }

    return {
      allReady: false,
      daysLeft,
      totalRemaining,
      pacePerWeek: (totalRemaining / weeksLeft).toFixed(1),
      book: chosenReadiness.book,
      chapter: chosenReadiness.nextChapter,
      progressText: `${toPersianDigits(chosenReadiness.nahaeeCount)} از ${toPersianDigits(chosenReadiness.total)} فصل`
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

  function getDefaultSubjectForDay(weekdayIndex, phaseIdx) {
    if (phaseIdx === 1) {
      const map1 = ['zist', 'shimi', 'fizik', 'riazi', 'zist', 'shimi', 'fizik'];
      return map1[weekdayIndex % 7];
    }
    if (phaseIdx === 2) {
      const map2 = ['zist', 'adabiat', 'shimi', 'arabi', 'fizik', 'riazi', 'dini'];
      return map2[weekdayIndex % 7];
    }
    const map3 = ['zist', 'shimi', 'fizik', 'riazi', 'adabiat', 'arabi', 'salamat_hoviat'];
    return map3[weekdayIndex % 7];
  }

  function resolveSubjectForDay(iso, weekdayIndex, phaseIdx) {
    if (state.dailySubjects[iso] && SUBJECTS.some((s) => s.id === state.dailySubjects[iso])) {
      return state.dailySubjects[iso];
    }
    return getDefaultSubjectForDay(weekdayIndex, phaseIdx);
  }

  function computeLiveTaskForDay(iso, weekdayIndex, shiftId, todayJ) {
    const { index: phaseIdx } = getCurrentPhase(todayJ);
    const subjId = resolveSubjectForDay(iso, weekdayIndex, phaseIdx);
    const subjObj = SUBJECTS.find((s) => s.id === subjId);
    const subjLabel = cleanSubjName(subjId);
    const shiftObj = SHIFT_TYPES[shiftId];

    let targetSubjId = subjId;
    let stats = getSubjectSessionStats(targetSubjId);

    if (shiftId === 'after_night' && !stats.pendingTest) {
      const activePool = phaseIdx === 1
        ? ['zist', 'shimi', 'fizik', 'riazi']
        : SUBJECTS.map((s) => s.id);
      for (const candidateId of activePool) {
        const cStats = getSubjectSessionStats(candidateId);
        if (cStats.pendingTest) {
          targetSubjId = candidateId;
          stats = cStats;
          break;
        }
      }
    }

    const activeSubjLabel = cleanSubjName(targetSubjId);
    const activeTeacher = (SUBJECTS.find((s) => s.id === targetSubjId) || subjObj).teacher;

    if (shiftId === 'after_night') {
      if (stats.pendingTest) {
        const sessNum = stats.pendingTest;
        const ch = getNextChapterForSubject(targetSubjId, 'test_m3');
        return {
          subjectId: targetSubjId,
          subjectLabel: activeSubjLabel,
          teacher: activeTeacher,
          sessionNum: sessNum,
          syncPart: 'test',
          logType: 'test_m3',
          askTests: true,
          defaultMinutes: 90,
          actionBadge: '🧩 تست و مرور (بعد شبکاری)',
          headline: `${activeSubjLabel} — جلسه ${toPersianDigits(sessNum)} از ${toPersianDigits(stats.total)}`,
          topicText: ch ? `مبحث/فصل در نوبت کتاب: ${ch.name}` : 'تست مضرب ۳ و مرور نکات جزوه این جلسه',
          instruction: `خواب تا ۱۴:۳۰ | ساعت ${shiftObj.studyWindow}: فیلم جلسه ${toPersianDigits(sessNum)} را دیده‌ای؛ الان فقط تست مضرب ۳ و کتاب درسی‌اش را ببند. تا ثبت نکنی جلسه بعدی باز نمی‌شود.`,
          canSyncSession: true
        };
      }
      const ch = getNextChapterForSubject(subjId, 'test_m3') || getNextChapterForSubject(subjId, 'video');
      return {
        subjectId: subjId,
        subjectLabel: subjLabel,
        teacher: subjObj.teacher,
        sessionNum: null,
        syncPart: null,
        logType: 'review',
        askTests: true,
        defaultMinutes: 75,
        actionBadge: '🔁 مرور سبک (بعد شبکاری)',
        headline: `${subjLabel} — مرور کتاب درسی و تثبیت`,
        topicText: ch ? `فصل پیشنهادی کتاب برای مرور: ${ch.name}` : 'مرور خلاصه‌ها و هایلایت‌های جزوه',
        instruction: `خواب تا ۱۴:۳۰ | هنوز فیلمِ تست‌نشده‌ای در صف نیست؛ عصر ۱۶:۳۰ تا ۱۹ خط‌به‌خط کتاب درسی یا تست‌های قبلی را سبک مرور کن.`,
        canSyncSession: false
      };
    }

    if (stats.allDone) {
      const ch = getNextChapterForSubject(subjId, 'nahaee');
      return {
        subjectId: subjId,
        subjectLabel: subjLabel,
        teacher: subjObj.teacher,
        sessionNum: null,
        syncPart: null,
        logType: 'nahaee',
        askTests: true,
        defaultMinutes: 90,
        actionBadge: '🏆 مرور جامع و تشریحی',
        headline: `${subjLabel} — همه ${toPersianDigits(stats.total)} جلسه کامل شده!`,
        topicText: ch ? `تشریحی باقیمانده کتاب: ${ch.name}` : 'آزمون جامع زمان‌دار و حل سؤالات نهایی',
        instruction: `تایم ${shiftObj.studyWindow}: روی تست‌های زمان‌دار باقیمانده و نمونه سؤالات تشریحی تمرکز کن.`,
        canSyncSession: false
      };
    }

    const curNum = stats.nextIncomplete;
    const curSt = getSessionEntry(targetSubjId, curNum);

    if (!curSt.video) {
      const ch = getNextChapterForSubject(targetSubjId, 'video');
      const speedNote = shiftId === 'night'
        ? `۹:۳۰ تا ۱۶:۰۰: فیلم جلسه ${toPersianDigits(curNum)} را کامل ببین (+ چرت ۱۶ تا ۱۷:۳۰).`
        : shiftId === 'off_full'
          ? `بلوک صبح ۹ تا ۱۱:۳۰: فیلم جلسه ${toPersianDigits(curNum)} را روی دور ۱.۳۵x ببین و عصر تستش را بزن.`
          : `پنجره ${shiftObj.studyWindow}: فیلم جلسه ${toPersianDigits(curNum)} را روی دور تند ۱.۳۵x ببین و همزمان در جزوه و کتاب درسی علامت بزن.`;
      return {
        subjectId: targetSubjId,
        subjectLabel: activeSubjLabel,
        teacher: activeTeacher,
        sessionNum: curNum,
        syncPart: 'video',
        logType: 'video',
        askTests: false,
        defaultMinutes: 90,
        actionBadge: '🎬 دیدن فیلم جلسه',
        headline: `${activeSubjLabel} — جلسه ${toPersianDigits(curNum)} از ${toPersianDigits(stats.total)}`,
        topicText: ch ? `مبحث/فصل کتاب برای همگام‌سازی: ${ch.name}` : 'تمام فصل‌های کتاب تیک خورده؛ ادامه فیلم دوره',
        instruction: `${speedNote} (تا فیلم جلسه ${toPersianDigits(curNum)} را ثبت نکنی، جلسه بعد باز نمی‌شود).`,
        canSyncSession: true
      };
    }

    const ch = getNextChapterForSubject(targetSubjId, 'test_m3') || getNextChapterForSubject(targetSubjId, 'nahaee');
    return {
      subjectId: targetSubjId,
      subjectLabel: activeSubjLabel,
      teacher: activeTeacher,
      sessionNum: curNum,
      syncPart: 'test',
      logType: 'test_m3',
      askTests: true,
      defaultMinutes: 90,
      actionBadge: '🧩 تست و مرور همین جلسه',
      headline: `${activeSubjLabel} — جلسه ${toPersianDigits(curNum)} از ${toPersianDigits(stats.total)}`,
      topicText: ch ? `فصل کتاب جهت تیک تست/نهایی: ${ch.name}` : 'زدن تست مضرب ۳ جزوه و کتاب تست',
      instruction: `پنجره ${shiftObj.studyWindow}: فیلم جلسه ${toPersianDigits(curNum)} دیده شده! الان تست مضرب ۳ و مرور کتابش را انجام بده تا جلسه ${toPersianDigits(Math.min(stats.total, curNum + 1))} باز شود.`,
      canSyncSession: true
    };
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
        if (targetId === 'panel-today') renderTodayAll();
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

    const dNahaee1406 = Math.max(0, daysBetweenJalali(todayJ, EXAM_DATES.nahaee1406));
    const dPhase1 = Math.max(0, daysBetweenJalali(todayJ, EXAM_DATES.phase1End));
    const dNahaee1407 = Math.max(0, daysBetweenJalali(todayJ, EXAM_DATES.nahaee1407));
    const dKonkoor = Math.max(0, daysBetweenJalali(todayJ, EXAM_DATES.konkoor1407));

    const firstBox = state.examMode === 'nahaee1406'
      ? { num: dNahaee1406, label: 'روز تا نهایی خرداد ۱۴۰۶' }
      : { num: dPhase1, label: 'روز تا اتمام ۴ دوره' };

    document.getElementById('countdown-cards').innerHTML = `
      <div class="countdown-box">
        <span class="countdown-num">${toPersianDigits(firstBox.num)}</span>
        <span class="countdown-label">${firstBox.label}</span>
      </div>
      <div class="countdown-box">
        <span class="countdown-num">${toPersianDigits(dNahaee1407)}</span>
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

  function renderTodayAll() {
    const now = new Date();
    const todayJ = gregorianToJalali(now);
    const todayISO = formatJalaliISO(todayJ);
    const yesterdayISO = getYesterdayISO(now);
    const weekDates = getWeekDatesJalali(now);
    const todayInfo = weekDates.find((d) => d.isToday);
    const weekdayIndex = todayInfo ? todayInfo.weekdayIndex : 0;
    const currentShift = resolveShiftForDay(todayISO, yesterdayISO, weekdayIndex);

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
        renderTodayAll();
        renderPlanner();
      });
    });

    const shiftObj = SHIFT_TYPES[currentShift];
    document.getElementById('shift-mentor-tip').innerHTML = `
      <strong>⏰ پنجره مطالعه امروز: ${escapeHtml(shiftObj.studyWindow)}</strong> (${escapeHtml(shiftObj.shortTarget)})<br>
      <span style="color: var(--text-muted)">💡 ${escapeHtml(shiftObj.tip)}</span>
    `;

    renderTodayMissionCard(todayISO, weekdayIndex, currentShift, todayJ);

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

  function renderTodayMissionCard(todayISO, weekdayIndex, shiftId, todayJ) {
    const task = computeLiveTaskForDay(todayISO, weekdayIndex, shiftId, todayJ);
    const n1406 = getNahaee1406NextTask(todayJ);
    const readyBooks = NAHAEE_BOOKS.filter((b) => getBookReadiness(b).isReady);
    const missionEl = document.getElementById('today-mission-card');

    const elapsedMins = Math.round(getElapsedMs() / 60000);
    const timerHintText = elapsedMins >= 1
      ? `⏱️ زمان تایمر (${toPersianDigits(elapsedMins)} دقیقه) خودکار ثبت می‌شود`
      : `یا تایمر بالا را بزن، یا با زمان پیش‌فرض (${toPersianDigits(task.defaultMinutes)} دقیقه) ثبت کن`;

    const testFieldsHtml = task.askTests
      ? `
        <div class="mission-inputs-row">
          <div class="form-group">
            <label for="mission-mins">مدت (دقیقه)</label>
            <input id="mission-mins" type="number" min="5" max="600" value="${task.defaultMinutes}" />
          </div>
          <div class="form-group">
            <label for="mission-tests">تعداد تست</label>
            <input id="mission-tests" type="number" min="0" max="500" value="0" />
          </div>
          <div class="form-group">
            <label for="mission-correct">تعداد درست</label>
            <input id="mission-correct" type="number" min="0" max="500" value="0" />
          </div>
        </div>
      `
      : `
        <div class="mission-inputs-row" style="grid-template-columns: 1fr;">
          <div class="form-group">
            <label for="mission-mins">مدت زمان مطالعه (دقیقه — در صورت استفاده از تایمر نادیده گرفته می‌شود)</label>
            <input id="mission-mins" type="number" min="5" max="600" value="${task.defaultMinutes}" />
          </div>
        </div>
      `;

    let n1406Html = '';
    if (n1406) {
      if (n1406.allReady) {
        n1406Html = `
          <div class="mission-block nahaee-block">
            <strong>🏆 تمام کتاب‌های هدف نهایی ۱۴۰۶ آماده امتحان هستند!</strong>
          </div>
        `;
      } else if (n1406.chapter) {
        n1406Html = `
          <div class="mission-block nahaee-block">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong>🚀 پارت ویژه نهایی ۱۴۰۶: ${escapeHtml(n1406.book.title)}</strong>
              <span class="badge badge-accent">${escapeHtml(n1406.progressText)} | ریتم: ${toPersianDigits(n1406.pacePerWeek)} فصل/هفته</span>
            </div>
            <div style="margin-top:4px;font-size:0.82rem;">فصل در نوبت: <strong>${escapeHtml(n1406.chapter.name)}</strong> (مطالعه + حل تشریحی)</div>
            <button type="button" id="quick-complete-1406-btn" class="btn btn-accent btn-sm btn-block" style="margin-top:8px;">
              ✅ تشریحی «${escapeHtml(n1406.chapter.name)}» انجام شد
            </button>
          </div>
        `;
      }
    }

    const readyBanner = readyBooks.length > 0
      ? `<div class="tip-box" style="margin-top:8px;border-right-color:var(--success);">
          🏆 <strong>کتاب‌های آماده امتحان نهایی ۱۴۰۶:</strong> ${readyBooks.map((b) => escapeHtml(b.title)).join('، ')}
        </div>`
      : '';

    missionEl.innerHTML = `
      <div class="card-header" style="margin-bottom:6px;">
        <h2 class="card-title">🎯 مأموریت دقیق امروز (از نقشه راه)</h2>
        <span class="badge badge-teal">${task.actionBadge}</span>
      </div>
      <div class="mission-block">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
          <strong style="font-size:0.95rem;">${escapeHtml(task.headline)}</strong>
          <span class="badge badge-neutral">${escapeHtml(task.teacher)}</span>
        </div>
        <div style="margin-top:6px;font-size:0.82rem;color:var(--accent);font-weight:700;">📌 ${escapeHtml(task.topicText)}</div>
        <div style="margin-top:4px;font-size:0.81rem;color:var(--text-muted);">${escapeHtml(task.instruction)}</div>

        ${testFieldsHtml}

        <div id="mission-timer-hint" class="mission-timer-hint" data-default-mins="${task.defaultMinutes}">${timerHintText}</div>

        <button type="button" id="mission-complete-btn" class="btn btn-primary btn-block" style="margin-top:10px;">
          ✅ انجام شد و ثبت کن (سینک خودکار با نقشه راه)
        </button>
      </div>
      ${n1406Html}
      ${readyBanner}
    `;

    document.getElementById('mission-complete-btn').addEventListener('click', () => {
      const liveElapsedMins = Math.round(getElapsedMs() / 60000);
      const manualMins = parseInt(toEnglishDigits(document.getElementById('mission-mins').value || ''), 10);
      const minsToLog = liveElapsedMins >= 1 ? liveElapsedMins : (manualMins > 0 ? manualMins : task.defaultMinutes);

      const testsEl = document.getElementById('mission-tests');
      const correctEl = document.getElementById('mission-correct');
      const tests = testsEl ? (parseInt(toEnglishDigits(testsEl.value || '0'), 10) || 0) : 0;
      const correct = correctEl ? (parseInt(toEnglishDigits(correctEl.value || '0'), 10) || 0) : 0;

      if (correct > tests && tests > 0) {
        showToast('تعداد درست نمی‌تواند از کل تست بیشتر باشد.');
        return;
      }

      if (task.canSyncSession && task.sessionNum && task.syncPart) {
        setSessionPart(task.subjectId, task.sessionNum, task.syncPart, true);
      }

      state.logs.unshift({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        subjectId: task.subjectId,
        type: task.logType,
        sessionNum: task.sessionNum,
        minutes: minsToLog,
        tests,
        correct,
        note: `${task.actionBadge} (مأموریت امروز)`,
        dateISO: todayISO,
        createdAt: new Date().toISOString()
      });

      if (liveElapsedMins >= 1) {
        timerState.running = false;
        timerState.startedAt = null;
        timerState.accumulatedMs = 0;
        saveTimerState();
        updateTimerUI();
      }

      saveState();
      syncSessionInputSuggestion();
      renderTodayAll();
      renderPlanner();
      renderRoadmap();
      showToast(`${task.headline} ثبت شد و برنامه جلو رفت ✅ (${toPersianDigits(minsToLog)} دقیقه)`);
    });

    const quick1406Btn = document.getElementById('quick-complete-1406-btn');
    if (quick1406Btn && n1406 && n1406.chapter) {
      quick1406Btn.addEventListener('click', () => {
        const ch = n1406.chapter;
        if (!state.chapters[ch.id]) state.chapters[ch.id] = {};
        state.chapters[ch.id].video = true;
        state.chapters[ch.id].nahaee = true;
        state.logs.unshift({
          id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          subjectId: n1406.book.subjectId,
          type: 'nahaee',
          sessionNum: null,
          minutes: 60,
          tests: 0,
          correct: 0,
          note: `هدف ۱۴۰۶: ${ch.name}`,
          dateISO: todayISO,
          createdAt: new Date().toISOString()
        });
        saveState();
        renderTodayAll();
        renderPlanner();
        renderRoadmap();
        const updatedR = getBookReadiness(n1406.book);
        if (updatedR.isReady) {
          showToast(`تبریک! 🏆 کتاب «${n1406.book.title}» کاملاً آماده امتحان نهایی ۱۴۰۶ شد!`);
        } else {
          showToast(`فصل «${ch.name}» تیک خورد و در سوابق ثبت شد ✅`);
        }
      });
    }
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

    const hintEl = document.getElementById('mission-timer-hint');
    if (hintEl) {
      const mins = Math.round(elapsed / 60000);
      hintEl.textContent = mins >= 1
        ? `⏱️ زمان تایمر (${toPersianDigits(mins)} دقیقه) خودکار ثبت می‌شود`
        : `یا تایمر بالا را بزن، یا با زمان پیش‌فرض (${toPersianDigits(hintEl.dataset.defaultMins || 90)} دقیقه) ثبت کن`;
    }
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

    updateTimerUI();
    setInterval(updateTimerUI, 1000);
  }

  function syncSessionInputSuggestion() {
    const subjEl = document.getElementById('log-subject');
    const typeEl = document.getElementById('log-type');
    const numInput = document.getElementById('log-session-num');
    if (!subjEl || !typeEl || !numInput) return;
    const stats = getSubjectSessionStats(subjEl.value);
    if (typeEl.value === 'video') {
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
        showToast('فرمت تاریخ شمسی معتبر نیست (مثال: ۱۴۰۵/۰۹/۱۸)');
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

      state.logs.unshift({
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
      });

      let syncedMsg = '';
      if (shouldSync && sessionNum > 0 && sessionNum <= getSessionTotal(subjectId)) {
        if (type === 'video') {
          setSessionPart(subjectId, sessionNum, 'video', true);
          syncedMsg = ` (فیلم جلسه ${toPersianDigits(sessionNum)} در نقشه راه تیک خورد)`;
        } else {
          setSessionPart(subjectId, sessionNum, 'test', true);
          syncedMsg = ` (تست/مرور جلسه ${toPersianDigits(sessionNum)} در نقشه راه تیک خورد)`;
        }
      }

      saveState();
      document.getElementById('log-tests').value = '0';
      document.getElementById('log-correct').value = '0';
      document.getElementById('log-note').value = '';
      document.getElementById('extra-log-details').open = false;
      syncSessionInputSuggestion();
      renderTodayAll();
      renderPlanner();
      renderRoadmap();
      showToast(`مطالعه ثبت شد${syncedMsg} ✅`);
    });
  }

  function renderRoadmap() {
    const todayJ = gregorianToJalali(new Date());
    renderExamModeSection(todayJ);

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

  function renderExamModeSection(todayJ) {
    const daysLeft1406 = Math.max(0, daysBetweenJalali(todayJ, EXAM_DATES.nahaee1406));
    document.getElementById('nahaee1406-countdown-badge').textContent = `${toPersianDigits(daysLeft1406)} روز تا خرداد ۱۴۰۶`;

    document.querySelectorAll('#exam-mode-switch .subview-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.examMode === state.examMode);
    });

    const bodyEl = document.getElementById('exam-mode-body');
    if (state.examMode === 'only1407') {
      bodyEl.innerHTML = `
        <div class="tip-box">
          در این حالت کل انرژی روی ۴ دوره جامع ۱۴۰۷ است؛ <strong>اما</strong> هر زمان در بخش «فصول کتاب درسی» تمام فصل‌های یک کتاب را با تیک تشریحی کامل کنی، سیستم خودکار پایین همین بخش خبر می‌دهد که آن کتاب برای امتحان نهایی خرداد ۱۴۰۶ آماده است!
        </div>
      `;
    } else {
      bodyEl.innerHTML = `
        <p class="muted-text" style="margin-bottom:6px;">کتاب‌هایی که می‌خواهی برای خرداد ۱۴۰۶ برسانی را انتخاب کن تا در «برنامه هفته» و «امروز» اولویت بگیرند:</p>
        <div class="book-picker-grid">
          ${NAHAEE_BOOKS.map((b) => {
            const selected = state.nahaee1406Targets.includes(b.id);
            return `
              <button type="button" class="book-pick-chip ${selected ? 'selected' : ''}" data-pick-book="${b.id}">
                <span>${b.title}</span>
                <span>${selected ? '✓' : '+'}</span>
              </button>
            `;
          }).join('')}
        </div>
      `;

      bodyEl.querySelectorAll('[data-pick-book]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const bId = btn.dataset.pickBook;
          if (state.nahaee1406Targets.includes(bId)) {
            state.nahaee1406Targets = state.nahaee1406Targets.filter((x) => x !== bId);
          } else {
            state.nahaee1406Targets.push(bId);
          }
          saveState();
          renderHeaderAndCountdowns();
          renderRoadmap();
          renderPlanner();
          renderTodayAll();
        });
      });
    }

    const summaryEl = document.getElementById('book-readiness-summary');
    const allReadiness = NAHAEE_BOOKS.map(getBookReadiness);
    const itemsToShow = allReadiness.filter((r) =>
      r.isReady || r.isVideoReady || state.nahaee1406Targets.includes(r.book.id) || r.nahaeeCount > 0
    );

    if (itemsToShow.length === 0) {
      summaryEl.innerHTML = '';
      return;
    }

    summaryEl.innerHTML = itemsToShow.map((r) => {
      let badgeHtml = `<span class="badge badge-neutral">${toPersianDigits(r.nahaeeCount)} از ${toPersianDigits(r.total)} فصل</span>`;
      if (r.isReady) {
        badgeHtml = `<span class="badge badge-success">🏆 آماده امتحان نهایی ۱۴۰۶!</span>`;
      } else if (r.isVideoReady) {
        badgeHtml = `<span class="badge badge-warn">📝 فیلم کامل؛ تشریحی مانده</span>`;
      }
      return `
        <div class="readiness-item ${r.isReady ? 'ready' : ''}">
          <strong>${r.book.title}</strong>
          ${badgeHtml}
        </div>
      `;
    }).join('');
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
      <strong>📌 ریتم لازم تا ۳۱ مرداد ۱۴۰۶:</strong> از <strong>${toPersianDigits(specTotal)} جلسه تخصصی</strong>، تا الان <strong>${toPersianDigits(specDone)} جلسه</strong> کامل (و ${toPersianDigits(specVideos)} فیلم) زده شده.<br>
      با ${toPersianDigits(Math.round(weeksLeft))} هفته باقی‌مانده: میانگین <strong>${toPersianDigits(paceNeeded)} جلسه در هفته</strong> لازم است.
    `;

    const tabsEl = document.getElementById('session-subject-tabs');
    tabsEl.innerHTML = SUBJECTS.map((s) => {
      const st = getSubjectSessionStats(s.id);
      return `
        <button type="button" class="chip-tab ${s.id === activeSessionSubjectTab ? 'active' : ''}" data-sess-subj="${s.id}">
          ${cleanSubjName(s.id)} (${toPersianDigits(st.fullyDone)}/${toPersianDigits(st.total)})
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
        <strong>${subjObj.name} — جلسه در صف برنامه: ${toPersianDigits(currentNum)} از ${toPersianDigits(stats.total)}</strong>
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
        renderPlanner();
        renderTodayAll();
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
        renderPlanner();
        renderTodayAll();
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
        ${cleanSubjName(s.id)}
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
        renderPlanner();
        renderTodayAll();
      });
    });
  }

  function initRoadmapEvents() {
    document.querySelectorAll('#exam-mode-switch .subview-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.examMode = btn.dataset.examMode;
        saveState();
        renderHeaderAndCountdowns();
        renderRoadmap();
        renderPlanner();
        renderTodayAll();
      });
    });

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
      renderPlanner();
      renderTodayAll();
      showToast(`تعداد کل جلسات روی ${toPersianDigits(val)} تنظیم شد.`);
    });
  }

  function renderPlanner() {
    const now = new Date();
    const todayJ = gregorianToJalali(now);
    const { index: phaseIdx } = getCurrentPhase(todayJ);
    const weekDates = getWeekDatesJalali(now);
    const listEl = document.getElementById('weekly-planner-list');
    const n1406 = getNahaee1406NextTask(todayJ);
    let plannedHoursSum = 0;

    const daysHtml = weekDates.map((day, idx) => {
      const prevIso = idx > 0
        ? weekDates[idx - 1].iso
        : getYesterdayISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() - getPersianSaturdayOffset(now)));
      const shiftId = resolveShiftForDay(day.iso, prevIso, day.weekdayIndex);
      const subjId = resolveSubjectForDay(day.iso, day.weekdayIndex, phaseIdx);
      const shiftObj = SHIFT_TYPES[shiftId];
      plannedHoursSum += shiftObj.avgHours;

      const liveTask = computeLiveTaskForDay(day.iso, day.weekdayIndex, shiftId, todayJ);
      const customNote = state.dailyPlans[day.iso] || '';

      let nahaeeSubHtml = '';
      if (n1406 && !n1406.allReady && n1406.chapter && (shiftId === 'off_full' || shiftId === 'after_night' || subjId === n1406.book.subjectId)) {
        nahaeeSubHtml = `
          <div class="planner-nahaee-sub">
            🚀 <strong>هدف ۱۴۰۶ (${escapeHtml(n1406.book.title)}):</strong> مطالعه و تشریحی «${escapeHtml(n1406.chapter.name)}»
          </div>
        `;
      }

      return `
        <div class="planner-day ${day.isToday ? 'today' : ''}">
          <div class="planner-day-top">
            <div>
              <strong>${day.display}</strong>
              ${day.isToday ? '<span class="badge badge-teal">امروز</span>' : ''}
              <div class="history-meta">⏰ ${shiftObj.studyWindow} • ${shiftObj.shortTarget}</div>
            </div>
          </div>

          <div class="planner-controls-row">
            <select data-plan-shift="${day.iso}" data-day-idx="${idx}" aria-label="شیفت روز">
              ${Object.values(SHIFT_TYPES).map((s) =>
                `<option value="${s.id}" ${s.id === shiftId ? 'selected' : ''}>${s.title}</option>`
              ).join('')}
            </select>
            <select data-plan-subj="${day.iso}" aria-label="درس روز">
              ${SUBJECTS.map((s) =>
                `<option value="${s.id}" ${s.id === subjId ? 'selected' : ''}>📚 ${cleanSubjName(s.id)}</option>`
              ).join('')}
            </select>
          </div>

          <div class="planner-live-task">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong>${escapeHtml(liveTask.headline)}</strong>
              <span class="badge badge-teal">${liveTask.actionBadge}</span>
            </div>
            <div style="color:var(--accent);font-weight:700;font-size:0.77rem;">${escapeHtml(liveTask.topicText)}</div>
            <div style="color:var(--text-muted);font-size:0.76rem;">${escapeHtml(liveTask.instruction)}</div>
            ${nahaeeSubHtml}
          </div>

          <input type="text" class="planner-note-input" data-plan-note="${day.iso}"
            value="${escapeHtml(customNote)}" placeholder="یادداشت شخصی اختیاری (مثلاً: رفتن به خرید بعد شیفت)..." />
        </div>
      `;
    }).join('');

    const roundedSum = plannedHoursSum.toFixed(1).replace(/\.0$/, '');
    const targetH = Number(state.weeklyTargetHours) || 20;
    const summaryClass = plannedHoursSum >= targetH - 2 ? 'badge-teal' : 'badge-warn';

    listEl.innerHTML = `
      <div class="planner-summary-bar">
        <span>جمع ساعات با این شیفت‌ها:</span>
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
        if (chosen === 'night' && idx < 6) {
          const nextIso = weekDates[idx + 1].iso;
          state.dailyShifts[nextIso] = 'after_night';
          showToast('چون شبکاری انتخاب شد، روز بعد خودکار «بعد شبکاری» تنظیم شد 🛌');
        }
        saveState();
        renderPlanner();
        renderTodayAll();
      });
    });

    listEl.querySelectorAll('select[data-plan-subj]').forEach((sel) => {
      sel.addEventListener('change', () => {
        state.dailySubjects[sel.dataset.planSubj] = sel.value;
        saveState();
        renderPlanner();
        renderTodayAll();
      });
    });

    listEl.querySelectorAll('input[data-plan-note]').forEach((inp) => {
      inp.addEventListener('change', () => {
        state.dailyPlans[inp.dataset.planNote] = inp.value;
        saveState();
        showToast('یادداشت شخصی ذخیره شد.');
      });
    });
  }

  function resetWeekSubjectsBalanced() {
    const now = new Date();
    const todayJ = gregorianToJalali(now);
    const { index: phaseIdx } = getCurrentPhase(todayJ);
    const weekDates = getWeekDatesJalali(now);

    let extraSubjs = [];
    if (state.examMode === 'nahaee1406' && state.nahaee1406Targets.length > 0) {
      extraSubjs = state.nahaee1406Targets
        .map((id) => NAHAEE_BOOKS.find((b) => b.id === id))
        .filter((b) => b && !getBookReadiness(b).isReady)
        .map((b) => b.subjectId);
    }

    weekDates.forEach((day) => {
      let subj = getDefaultSubjectForDay(day.weekdayIndex, phaseIdx);
      if (day.weekdayIndex === 6 && extraSubjs.length > 0) {
        subj = extraSubjs[0];
      }
      state.dailySubjects[day.iso] = subj;
    });

    saveState();
    renderPlanner();
    renderTodayAll();
    showToast('درس‌های هفته متعادل (و هماهنگ با فاز فعلی) چیده شد 🎯');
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
        text: 'هنوز گزارشی ثبت نکرده‌ای! در تب «امروز» بعد از تمام کردن مأموریت روزانه، دکمه «انجام شد» را بزن تا سابقه مطالعاتی‌ات شروع شود.'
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
        renderTodayAll();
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
      renderTodayAll();
      renderPlanner();
      showToast(`هدف هفتگی روی ${toPersianDigits(val)} ساعت تنظیم شد.`);
    });

    document.getElementById('export-json-btn').addEventListener('click', () => {
      const todayISO = formatJalaliISO(gregorianToJalali(new Date())).replace(/\//g, '-');
      state.lastBackupAt = toPersianDigits(formatJalaliISO(gregorianToJalali(new Date())));
      saveState();
      const payload = {
        app: 'MedPath-1407-PWA',
        version: 4,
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
    renderTodayAll();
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

    document.getElementById('reset-week-subjects-btn').addEventListener('click', resetWeekSubjectsBalanced);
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
