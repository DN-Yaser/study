(function () {
  const STORAGE_KEY = 'medpath_1407_state_v1';
  const {
    EXAM_DATES, SHIFT_TYPES, SUBJECTS, NAHAEE_BOOKS, PHASES, CURRICULUM, NAHAEE_EXAMS
  } = window.APP_DATA;
  const {
    toPersianDigits, toEnglishDigits, gregorianToJalali, formatJalaliISO,
    parseJalaliISO, daysBetweenJalali, getWeekDatesJalali, formatJalaliPretty
  } = window.Jalali;

  const DEFAULT_STATE = {
    theme: 'light',
    weeklyTargetSessions: 5,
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
  let deferredInstallPrompt = null;

  function loadState() {
    try {
      localStorage.removeItem('medpath_1407_timer_v1');
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredCloneSafe(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      delete parsed.weeklyTargetHours;
      const legacyMap = { work: 'morning', rest: 'off_full' };
      const shifts = parsed.dailyShifts || {};
      Object.keys(shifts).forEach((k) => {
        if (legacyMap[shifts[k]]) shifts[k] = legacyMap[shifts[k]];
      });
      return {
        ...structuredCloneSafe(DEFAULT_STATE),
        ...parsed,
        weeklyTargetSessions: Math.min(14, Math.max(1, Number(parsed.weeklyTargetSessions) || 5)),
        logs: (Array.isArray(parsed.logs) ? parsed.logs : []).map((log) => {
          const clean = { ...log };
          delete clean.minutes;
          return clean;
        }),
        examMode: parsed.examMode === 'nahaee1406' ? 'nahaee1406' : 'only1407',
        nahaee1406Targets: Array.isArray(parsed.nahaee1406Targets) ? parsed.nahaee1406Targets : [],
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
          actionBadge: '🧩 تست و مرور (بعد شبکاری)',
          headline: `${activeSubjLabel} — جلسه ${toPersianDigits(sessNum)} از ${toPersianDigits(stats.total)}`,
          topicText: ch ? `مبحث/فصل در نوبت کتاب: ${ch.name}` : 'تست مضرب ۳ و مرور نکات جزوه این جلسه',
          instruction: `خواب تا ۱۴:۳۰ | در پنجره ${shiftObj.studyWindow}: فیلم جلسه ${toPersianDigits(sessNum)} را دیده‌ای؛ الان فقط تست مضرب ۳ و کتاب درسی‌اش را ببند. تا ثبت نکنی جلسه بعدی باز نمی‌شود.`,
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
        actionBadge: '🏆 مرور جامع و تشریحی',
        headline: `${subjLabel} — همه ${toPersianDigits(stats.total)} جلسه کامل شده!`,
        topicText: ch ? `تشریحی باقیمانده کتاب: ${ch.name}` : 'آزمون جامع زمان‌دار و حل سؤالات نهایی',
        instruction: `در پنجره ${shiftObj.studyWindow}: روی تست‌های زمان‌دار باقیمانده و نمونه سؤالات تشریحی تمرکز کن.`,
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
      <strong>⏰ پنجره طلایی امروز: ${escapeHtml(shiftObj.studyWindow)}</strong><br>
      <span style="color: var(--text-muted)">💡 ${escapeHtml(shiftObj.tip)}</span>
    `;

    renderTodayMissionCard(todayISO, weekdayIndex, currentShift, todayJ);

    renderWeeklyProgress(weekDates);

  }

  function renderWeeklyProgress(weekDates) {
    const weekSet = new Set(weekDates.map((w) => w.iso));
    const weekLogs = state.logs.filter((log) => weekSet.has(log.dateISO));
    const videoSessions = new Set(weekLogs.filter((log => log.type === 'video') ).map((log) =>
      log.sessionNum ? `${log.subjectId}:${log.sessionNum}` : log.id
    )).size;
    const testSessions = new Set(weekLogs.filter((log) => ['test_m3', 'test_full', 'review'].includes(log.type)).map((log) =>
      log.sessionNum ? `${log.subjectId}:${log.sessionNum}` : log.id
    )).size;
    const chaptersDone = new Set(weekLogs.map((log) => log.chapterId).filter(Boolean)).size;
    const tests = weekLogs.reduce((sum, log) => sum + (Number(log.tests) || 0), 0);
    const target = Math.max(1, Number(state.weeklyTargetSessions) || 5);
    const videoKeys = new Set(weekLogs.filter((log) => log.type === 'video' && log.sessionNum).map((log) => `${log.subjectId}:${log.sessionNum}`));
    const testKeys = new Set(weekLogs.filter((log) => ['test_m3', 'test_full', 'review'].includes(log.type) && log.sessionNum).map((log) => `${log.subjectId}:${log.sessionNum}`));
    const completed = [...videoKeys].filter((key) => testKeys.has(key)).length;
    const pct = Math.min(100, Math.round((completed / target) * 100));
    const badge = document.getElementById('weekly-sessions-badge');
    const fill = document.getElementById('weekly-progress-fill');
    if (badge) badge.textContent = `${toPersianDigits(completed)} از ${toPersianDigits(target)} جلسه هدف هفتگی`;
    if (fill) fill.style.width = `${pct}%`;
    const metricsHtml = `
      <span>🎬 فیلم جلسه: <strong>${toPersianDigits(videoSessions)}</strong></span>
      <span>🧩 تست/مرور جلسه: <strong>${toPersianDigits(testSessions)}</strong></span>
      <span>📚 فصل ثبت‌شده: <strong>${toPersianDigits(chaptersDone)}</strong></span>
      <span>✍️ تست: <strong>${toPersianDigits(tests)}</strong></span>`;
    const metrics = document.getElementById('weekly-split-metrics');
    const plannerSummary = document.getElementById('weekly-summary-planner');
    if (metrics) metrics.innerHTML = metricsHtml;
    if (plannerSummary) plannerSummary.innerHTML = `
      <div class="card-header"><strong>پیشرفت هفته جاری</strong><span class="badge badge-neutral">${toPersianDigits(completed)} از ${toPersianDigits(target)} جلسه هدف</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      <div class="split-metrics">${metricsHtml}</div>`;
  }

  function getMissionChapter(task) {
    const stage = task.logType === 'video' ? 'video'
      : task.logType === 'nahaee' ? 'nahaee'
      : task.logType === 'test_full' ? 'test_full' : 'test_m3';
    return getNextChapterForSubject(task.subjectId, stage)
      || (CURRICULUM[task.subjectId] || [])[0]
      || null;
  }

  function renderTodayMissionCard(todayISO, weekdayIndex, shiftId, todayJ) {
    const task = computeLiveTaskForDay(todayISO, weekdayIndex, shiftId, todayJ);
    const n1406 = getNahaee1406NextTask(todayJ);
    const readyBooks = NAHAEE_BOOKS.filter((b) => getBookReadiness(b).isReady);
    const missionEl = document.getElementById('today-mission-card');
    const suggestedChapter = getMissionChapter(task);
    const chapters = CURRICULUM[task.subjectId] || [];
    const chapterOptions = `<option value="">بدون انتخاب مبحث</option>` + chapters.map((ch) =>
      `<option value="${ch.id}" ${suggestedChapter && ch.id === suggestedChapter.id ? 'selected' : ''}>${escapeHtml(ch.name)}</option>`
    ).join('');
    const testFieldsHtml = task.askTests ? `
      <div class="mission-inputs-row">
        <div class="form-group">
          <label for="mission-tests">تعداد تست</label>
          <input id="mission-tests" type="number" min="0" max="500" value="0" />
        </div>
        <div class="form-group">
          <label for="mission-correct">تعداد درست</label>
          <input id="mission-correct" type="number" min="0" max="500" value="0" />
        </div>
      </div>` : '';
    let n1406Html = '';
    if (n1406) {
      if (n1406.allReady) {
        n1406Html = `<div class="mission-block nahaee-block"><strong>🏆 تمام کتاب‌های هدف نهایی ۱۴۰۶ آماده امتحان هستند!</strong></div>`;
      } else if (n1406.chapter) {
        n1406Html = `
          <div class="mission-block nahaee-block">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong>🚀 پارت ویژه نهایی ۱۴۰۶: ${escapeHtml(n1406.book.title)}</strong>
              <span class="badge badge-accent">${escapeHtml(n1406.progressText)} | ریتم: ${toPersianDigits(n1406.pacePerWeek)} فصل/هفته</span>
            </div>
            <div style="margin-top:4px;font-size:0.82rem;">فصل در نوبت: <strong>${escapeHtml(n1406.chapter.name)}</strong> (مطالعه + حل تشریحی)</div>
            <button type="button" id="quick-complete-1406-btn" class="btn btn-accent btn-sm btn-block" style="margin-top:8px;">✅ تشریحی «${escapeHtml(n1406.chapter.name)}» انجام شد</button>
          </div>`;
      }
    }
    const readyBanner = readyBooks.length > 0
      ? `<div class="tip-box" style="margin-top:8px;border-right-color:var(--success);">🏆 <strong>کتاب‌های آماده امتحان نهایی ۱۴۰۶:</strong> ${readyBooks.map((b) => escapeHtml(b.title)).join('، ')}</div>`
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
        <div class="form-group" style="margin-top:10px;">
          <label for="mission-chapter">مبحث/فصل مرتبط از کتاب درسی (اختیاری)</label>
          <select id="mission-chapter">${chapterOptions}</select>
        </div>
        ${testFieldsHtml}
        <button type="button" id="mission-complete-btn" class="btn btn-primary btn-block" style="margin-top:10px;">✅ انجام شد و ثبت کن (سینک خودکار با نقشه راه)</button>
      </div>
      ${n1406Html}${readyBanner}`;
    document.getElementById('mission-complete-btn').addEventListener('click', () => {
      const testsEl = document.getElementById('mission-tests');
      const correctEl = document.getElementById('mission-correct');
      const tests = testsEl ? (parseInt(toEnglishDigits(testsEl.value || '0'), 10) || 0) : 0;
      const correct = correctEl ? (parseInt(toEnglishDigits(correctEl.value || '0'), 10) || 0) : 0;
      if (correct > tests) {
        showToast('تعداد درست نمی‌تواند از کل تست بیشتر باشد.');
        return;
      }
      const chapterId = document.getElementById('mission-chapter').value || null;
      const chapter = chapterId ? chapters.find((ch) => ch.id === chapterId) : null;
      if (task.canSyncSession && task.sessionNum && task.syncPart) {
        setSessionPart(task.subjectId, task.sessionNum, task.syncPart, true);
      }
      if (chapter) {
        if (!state.chapters[chapter.id]) state.chapters[chapter.id] = {};
        const stage = task.logType === 'video' ? 'video'
          : task.logType === 'nahaee' ? 'nahaee'
          : task.logType === 'test_full' ? 'test_full'
          : task.logType === 'review' ? 'test_m3' : 'test_m3';
        state.chapters[chapter.id][stage] = true;
      }
      state.logs.unshift({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        subjectId: task.subjectId,
        type: task.logType,
        sessionNum: task.sessionNum,
        chapterId,
        chapterName: chapter ? chapter.name : '',
        tests, correct,
        note: `${task.actionBadge} (مأموریت امروز)`,
        dateISO: todayISO,
        createdAt: new Date().toISOString()
      });
      saveState();
      syncSessionInputSuggestion();
      renderTodayAll();
      renderPlanner();
      renderRoadmap();
      renderAnalytics();
      showToast(`${task.headline} ثبت شد و سوابق جلسه و مبحث به‌روزرسانی شد.`);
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
          subjectId: n1406.book.subjectId, type: 'nahaee', sessionNum: null,
          chapterId: ch.id, chapterName: ch.name, tests: 0, correct: 0,
          note: `هدف ۱۴۰۶: ${ch.name}`, dateISO: todayISO, createdAt: new Date().toISOString()
        });
        saveState();
        renderTodayAll(); renderPlanner(); renderRoadmap(); renderAnalytics();
        const updatedR = getBookReadiness(n1406.book);
        showToast(updatedR.isReady ? `تبریک! کتاب «${n1406.book.title}» آماده امتحان نهایی شد!` : `فصل «${ch.name}» ثبت شد.`);
      });
    }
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

    const chapterSelect = document.getElementById('log-chapter');
    const refreshLogChapters = () => {
      const list = CURRICULUM[select.value] || [];
      chapterSelect.innerHTML = '<option value="">بدون انتخاب مبحث</option>' +
        list.map((ch) => `<option value="${ch.id}">${escapeHtml(ch.name)}</option>`).join('');
    };
    select.addEventListener('change', () => { syncSessionInputSuggestion(); refreshLogChapters(); });
    document.getElementById('log-type').addEventListener('change', syncSessionInputSuggestion);
    syncSessionInputSuggestion();
    refreshLogChapters();

    const dateInput = document.getElementById('log-date');
    dateInput.addEventListener('input', () => { dateInput.dataset.touched = '1'; });

    document.getElementById('study-log-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const subjectId = select.value;
      const type = document.getElementById('log-type').value;
      const sessionNum = parseInt(toEnglishDigits(document.getElementById('log-session-num').value || '0'), 10) || 0;
      const shouldSync = document.getElementById('log-session-sync').checked;
      const parsedDate = parseJalaliISO(dateInput.value);
      const tests = parseInt(toEnglishDigits(document.getElementById('log-tests').value || '0'), 10) || 0;
      const correct = parseInt(toEnglishDigits(document.getElementById('log-correct').value || '0'), 10) || 0;
      const note = document.getElementById('log-note').value.trim();

      if (!parsedDate || parsedDate.jm < 1 || parsedDate.jm > 12 || parsedDate.jd < 1 || parsedDate.jd > 31) {
        showToast('فرمت تاریخ شمسی معتبر نیست (مثال: ۱۴۰۵/۰۹/۱۸)');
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
        chapterId: document.getElementById('log-chapter').value || null,
        chapterName: (CURRICULUM[subjectId] || []).find((ch) => ch.id === document.getElementById('log-chapter').value)?.name || '',
        tests,
        correct,
        note,
        dateISO: formatJalaliISO(parsedDate),
        createdAt: new Date().toISOString()
      });

      const selectedChapterId = document.getElementById('log-chapter').value;
      if (selectedChapterId) {
        if (!state.chapters[selectedChapterId]) state.chapters[selectedChapterId] = {};
        const stage = type === 'video' ? 'video' : type === 'nahaee' ? 'nahaee' : type === 'test_full' ? 'test_full' : 'test_m3';
        state.chapters[selectedChapterId][stage] = true;
      }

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
      document.getElementById('log-chapter').value = '';
      document.getElementById('log-correct').value = '0';
      document.getElementById('log-note').value = '';
      document.getElementById('extra-log-details').open = false;
      syncSessionInputSuggestion();
      renderTodayAll();
      renderPlanner();
      renderRoadmap();
      renderAnalytics();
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

    const daysHtml = weekDates.map((day, idx) => {
      const prevIso = idx > 0
        ? weekDates[idx - 1].iso
        : getYesterdayISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() - getPersianSaturdayOffset(now)));
      const shiftId = resolveShiftForDay(day.iso, prevIso, day.weekdayIndex);
      const subjId = resolveSubjectForDay(day.iso, day.weekdayIndex, phaseIdx);
      const shiftObj = SHIFT_TYPES[shiftId];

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
              <div class="history-meta">⏰ پنجره مطالعه: ${shiftObj.studyWindow}</div>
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

    listEl.innerHTML = `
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
    const totalTests = state.logs.reduce((sum, log) => sum + (Number(log.tests) || 0), 0);
    const totalCorrect = state.logs.reduce((sum, log) => sum + (Number(log.correct) || 0), 0);
    const allSessionStats = SUBJECTS.map((subject) => getSubjectSessionStats(subject.id));
    const videoCount = allSessionStats.reduce((sum, stats) => sum + stats.videoDone, 0);
    const testActivityCount = allSessionStats.reduce((sum, stats) => sum + stats.testDone, 0);
    const completedSessions = allSessionStats.reduce((sum, stats) => sum + stats.fullyDone, 0);
    let chapterTotal = 0, chapterDone = 0;
    Object.values(CURRICULUM).forEach((list) => list.forEach((chapter) => {
      chapterTotal++;
      const status = state.chapters[chapter.id] || {};
      if (status.nahaee || (status.video && status.test_m3 && status.test_full)) chapterDone++;
    }));
    const chapterPct = chapterTotal ? Math.round(chapterDone / chapterTotal * 100) : 0;
    const avgPct = totalTests ? Math.round(totalCorrect / totalTests * 100) : 0;
    document.getElementById('analytics-kpis').innerHTML = `
      <div class="kpi-card"><span class="kpi-val">${toPersianDigits(completedSessions)}</span><span class="kpi-lbl">جلسات تکمیل‌شده کل</span></div>
      <div class="kpi-card"><span class="kpi-val">${toPersianDigits(videoCount)}</span><span class="kpi-lbl">فیلم‌های دیده‌شده</span></div>
      <div class="kpi-card"><span class="kpi-val">${toPersianDigits(chapterPct)}٪</span><span class="kpi-lbl">پیشرفت فصول کتاب درسی</span></div>
      <div class="kpi-card"><span class="kpi-val">${toPersianDigits(totalTests)} | ${toPersianDigits(avgPct)}٪</span><span class="kpi-lbl">تعداد تست‌ها | میانگین درصد</span></div>`;
    const insights = [];
    if (!state.logs.length) {
      insights.push({ cls: '', text: 'هنوز گزارشی ثبت نشده است. پس از انجام مأموریت، آن را ثبت کن تا تحلیل جلسه‌ای و مبحثی فعال شود.' });
    } else {
      if (videoCount >= 3 && videoCount > testActivityCount * 1.35) {
        insights.push({ cls: 'warn', text: `هشدار تله فیلم‌بینی: ${toPersianDigits(videoCount)} فعالیت فیلم در برابر ${toPersianDigits(testActivityCount)} فعالیت تست/مرور ثبت شده است. فیلم‌های دیده‌شده را با تست و مرور همان جلسه ببند.` });
      } else {
        insights.push({ cls: 'good', text: `تعادل فعالیت‌ها قابل قبول است: ${toPersianDigits(videoCount)} فعالیت فیلم در برابر ${toPersianDigits(testActivityCount)} فعالیت تست/مرور.` });
      }
      const core = SUBJECTS.filter((s) => s.group === 'تخصصی');
      const counts = core.map((s) => ({ name: cleanSubjName(s.id), done: getSubjectSessionStats(s.id).fullyDone }));
      const max = Math.max(0, ...counts.map((x) => x.done));
      const min = Math.min(...counts.map((x) => x.done));
      if (max - min >= 3) insights.push({ cls: 'warn', text: `تعادل چهار درس تخصصی مناسب نیست: اختلاف جلسات کامل‌شده بین بیشترین و کمترین درس ${toPersianDigits(max - min)} جلسه است. ${counts.map((x) => `${x.name}: ${toPersianDigits(x.done)}`).join('، ')}.` });
      else insights.push({ cls: 'good', text: `توزیع جلسات چهار درس تخصصی متعادل است: ${counts.map((x) => `${x.name} ${toPersianDigits(x.done)}`).join('، ')}.` });
    }
    document.getElementById('mentor-insights-list').innerHTML = insights.map((item) => `<div class="insight-item ${item.cls}">${item.text}</div>`).join('');
    document.getElementById('subject-stats-list').innerHTML = SUBJECTS.filter((s) => s.group === 'تخصصی').map((subject) => {
      const stats = getSubjectSessionStats(subject.id);
      const pct = stats.total ? Math.round(stats.fullyDone / stats.total * 100) : 0;
      return `<div class="stat-bar-item">
        <div class="stat-bar-head"><span>${subject.name}</span><strong>${toPersianDigits(stats.fullyDone)} از ${toPersianDigits(stats.total)} جلسه (${toPersianDigits(pct)}٪)</strong></div>
        <div class="progress-track" style="height:8px;margin-bottom:4px;"><div class="progress-fill" style="width:${pct}%;background:${subject.color};"></div></div>
      </div>`;
    }).join('');
    const filterEl = document.getElementById('history-filter');
    const prevFilter = filterEl.value || 'all';
    filterEl.innerHTML = `<option value="all">همه درس‌ها</option>` + SUBJECTS.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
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
      const testPct = Number(l.tests) > 0 ? Math.round((Number(l.correct) || 0) / Number(l.tests) * 100) : 0;
      const testText = Number(l.tests) > 0
        ? ` | ${toPersianDigits(l.tests)} تست، ${toPersianDigits(testPct)}٪ (${toPersianDigits(l.correct || 0)} درست)`
        : '';
      return `
        <div class="history-item">
          <div>
            <strong>${subj ? subj.name : l.subjectId}</strong>
            <span class="badge badge-neutral">${typeLabels[l.type] || l.type}</span>
            <div class="history-meta">${toPersianDigits(l.dateISO)}${sessText}${l.chapterName ? ` • ${escapeHtml(l.chapterName)}` : ''}${testText}</div>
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
    const targetInput = document.getElementById('weekly-session-target-input');
    if (targetInput) targetInput.value = state.weeklyTargetSessions || 5;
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
    document.getElementById('save-session-target-btn').addEventListener('click', () => {
      const value = parseInt(toEnglishDigits(document.getElementById('weekly-session-target-input').value), 10);
      if (!Number.isInteger(value) || value < 1 || value > 14) {
        showToast('هدف هفتگی باید عددی بین ۱ تا ۱۴ جلسه باشد.');
        return;
      }
      state.weeklyTargetSessions = value;
      saveState();
      renderTodayAll();
      renderPlanner();
      showToast(`هدف هفتگی روی ${toPersianDigits(value)} جلسه تنظیم شد.`);
    });

    document.getElementById('export-json-btn').addEventListener('click', () => {
      const todayISO = formatJalaliISO(gregorianToJalali(new Date())).replace(/\//g, '-');
      state.lastBackupAt = toPersianDigits(formatJalaliISO(gregorianToJalali(new Date())));
      saveState();
      const payload = {
        app: 'MedPath-1407-PWA',
        version: 5,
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
          state = {
            ...structuredCloneSafe(DEFAULT_STATE),
            ...incoming,
            weeklyTargetSessions: Math.min(14, Math.max(1, Number(incoming.weeklyTargetSessions) || 5)),
            logs: incoming.logs.map((log) => {
              const clean = { ...log };
              delete clean.minutes;
              return clean;
            }),
            chapters: incoming.chapters && typeof incoming.chapters === 'object' ? incoming.chapters : {},
            sessions: incoming.sessions && typeof incoming.sessions === 'object' ? incoming.sessions : {},
            dailyShifts: incoming.dailyShifts && typeof incoming.dailyShifts === 'object' ? incoming.dailyShifts : {}
          };
          delete state.weeklyTargetHours;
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
    initLogForm();
    initRoadmapEvents();
    initBackupAndSettingsEvents();
    renderAll();
  });
})();
