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
    milestones: {},
    dailyShifts: {},
    dailyPlans: {},
    nahaeeScores: {},
    lastBackupAt: null
  };

  let state = loadState();
  let activeSubjectTab = 'zist';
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

  function getYesterdayISO(date = new Date()) {
    const y = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
    return formatJalaliISO(gregorianToJalali(y));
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
    const dNahaee = Math.max(0, daysBetweenJalali(todayJ, finalDate()));
    const dKonkoor = Math.max(0, daysBetweenJalali(todayJ, EXAM_DATES.konkoor1407));

    document.getElementById('countdown-cards').innerHTML = `
      <div class="countdown-box">
        <span class="countdown-num">${toPersianDigits(dPhase1)}</span>
        <span class="countdown-label">روز تا اتمام ۴ دوره</span>
      </div>
      <div class="countdown-box">
        <span class="countdown-num">${toPersianDigits(dNahaee)}</span>
        <span class="countdown-label">روز تا نهایی ${toPersianDigits(finalYear())}</span>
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
      <strong>🎬 جلسه‌های امروز:</strong> ${todaySessionsHtml(todayISO)}<strong>🧩 تست و مرور:</strong> ${escapeHtml(customPlan || PRACTICE_TXT[currentShift])}<br>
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

  function initLogForm() {
    const select = document.getElementById('log-subject');
    select.innerHTML = SUBJECTS.map(
      (s) => `<option value="${s.id}">${s.name} — ${s.teacher}</option>`
    ).join('');

    const dateInput = document.getElementById('log-date');
    dateInput.addEventListener('input', () => { dateInput.dataset.touched = '1'; });

    document.getElementById('study-log-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const subjectId = select.value;
      const type = document.getElementById('log-type').value;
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
        minutes,
        tests,
        correct,
        note,
        dateISO: formatJalaliISO(parsedDate),
        createdAt: new Date().toISOString()
      };

      state.logs.unshift(logEntry);
      saveState();

      document.getElementById('log-tests').value = '0';
      document.getElementById('log-correct').value = '0';
      document.getElementById('log-note').value = '';
      renderTodayShiftAndWeekly();
      showToast('مطالعه در سوابق تو ثبت شد ✅');
    });
  }

  function renderRoadmap() {
    renderFinalCard();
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
    document.getElementById('curriculum-total-badge').textContent = `پیشرفت کل: ${toPersianDigits(totalPct)}٪`;

    const tabsEl = document.getElementById('subject-tabs');
    tabsEl.innerHTML = SUBJECTS.map((s) => `
      <button type="button" class="chip-tab ${s.id === activeSubjectTab ? 'active' : ''}" data-subj="${s.id}">
        ${s.name.replace(' (نهایی)', '')}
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
    renderSessionGrid();
    listEl.innerHTML = chapters.map((ch) => {
      const st = state.chapters[ch.id] || {};
      return `
        <div class="chapter-row">
          <div class="chapter-title-row">
            <span class="chapter-name">${ch.name}${sessLabel(activeSubjectTab, ch.id)}</span>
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
        if (stage === 'video') setChapterVideo(activeSubjectTab, chId, state.chapters[chId].video);
        saveState();
        renderRoadmap();
      });
    });
  }

  /* ===================== موتور برنامه‌ریزی جلسه‌ای ===================== */
  const fa = toPersianDigits;
  const VIDEO_MIN = { morning: 100, evening: 110, night: 130, after_night: 0, off_full: 200 };
  const PRACTICE_MIN = { morning: 45, evening: 70, night: 75, after_night: 135, off_full: 105 };
  const PRACTICE_TXT = {
    morning: '۴۵ دقیقه مرور جزوه و کتاب درسی',
    evening: 'حدود ۱ ساعت تست آموزشی همان مبحث',
    night: '۱.۵ ساعت تست مضرب ۳ | چرت ۱۶ تا ۱۷:۳۰',
    after_night: 'خواب تا ۱۴:۳۰ | عصر فقط تست مضرب ۳ و مرور (یادگیری سنگین ممنوع)',
    off_full: 'بلوک عصر (۱۶:۳۰ تا ۱۹): تست مروری | شب: وقت خانواده'
  };
  const BUFFER_DAYS = 10;
  const CRIT = 'نهایی ۶۰٪';
  const sbj = (id) => SUBJECTS.find((s) => s.id === id);
  const cfgN = (id) => Math.max(1, parseInt(state.cfg.sessions[id], 10) || sbj(id).sessions);
  const cfgSpeed = (id) => Number(state.cfg.speed[id]) || sbj(id).speed;
  const sessLen = (id) => Math.max(20, Math.round(((Number(state.cfg.sessionHours) || 3.5) * 60) / cfgSpeed(id)));
  const doneSet = (id) => new Set(state.sessions[id] || []);
  const finalYear = () => (state.finalTarget === '1406' ? '1406' : '1407');

  function finalDate() {
    const y = finalYear();
    return parseJalaliISO(state.nahaeeDates[y] || '') || (y === '1406' ? EXAM_DATES.nahaee1406 : EXAM_DATES.nahaee1407);
  }

  function ensureStateShape() {
    state.cfg = state.cfg || {};
    if (!state.cfg.sessionHours) state.cfg.sessionHours = 3.5;
    state.cfg.sessions = state.cfg.sessions || {};
    state.cfg.speed = state.cfg.speed || {};
    state.nahaeeDates = state.nahaeeDates || {};
    if (!Array.isArray(state.finals1406)) state.finals1406 = [];
    if (!state.finalTarget) state.finalTarget = '1407';
    if (!state.sessions) {
      state.sessions = {};
      SUBJECTS.forEach((s) => {
        const set = new Set();
        chapterRanges(s.id).forEach((r) => {
          if ((state.chapters[r.ch.id] || {}).video) for (let i = r.from; i <= r.to; i++) set.add(i);
        });
        state.sessions[s.id] = [...set];
      });
      state.dailyPlans = {};
      state.weekPlan = null;
    }
  }

  function chapterRanges(id) {
    const chs = CURRICULUM[id] || [];
    const n = cfgN(id);
    const k = chs.length || 1;
    const base = Math.floor(n / k);
    const extra = n % k;
    let cur = 1;
    return chs.map((ch, i) => {
      const cnt = base + (i < extra ? 1 : 0);
      const r = { ch, from: cur, to: cur + cnt - 1, cnt };
      cur += cnt;
      return r;
    });
  }

  function syncChapters(id) {
    const s = doneSet(id);
    chapterRanges(id).forEach((r) => {
      if (r.cnt === 0) return;
      let all = true;
      for (let i = r.from; i <= r.to; i++) if (!s.has(i)) { all = false; break; }
      (state.chapters[r.ch.id] = state.chapters[r.ch.id] || {}).video = all;
    });
  }

  function setSession(id, num, val) {
    const s = doneSet(id);
    if (val) s.add(num); else s.delete(num);
    state.sessions[id] = [...s].sort((a, b) => a - b);
    syncChapters(id);
  }

  function setChapterVideo(id, chId, val) {
    const r = chapterRanges(id).find((x) => x.ch.id === chId);
    if (!r || r.cnt === 0) return;
    const s = doneSet(id);
    for (let i = r.from; i <= r.to; i++) { if (val) s.add(i); else s.delete(i); }
    state.sessions[id] = [...s].sort((a, b) => a - b);
    syncChapters(id);
  }

  function sessLabel(id, chId) {
    const r = chapterRanges(id).find((x) => x.ch.id === chId);
    if (!r || r.cnt === 0) return '';
    const t = r.cnt === 1 ? `جلسه ${fa(r.from)}` : `جلسه ${fa(r.from)} تا ${fa(r.to)}`;
    return ` <small class="sess-range">(${t})</small>`;
  }

  // پنجره زمانی و ترتیب جلسات هر درس (ترتیب نسبت به امروز بر حسب «روز»)
  function subjectPlan(id, todayJ, weekEndOff) {
    const n = cfgN(id);
    const done = doneSet(id);
    const P = {};
    PHASES.forEach((p) => { P[p.id] = p; });
    const win = (a, b) => ({ s: daysBetweenJalali(todayJ, a), e: daysBetweenJalali(todayJ, b) });
    let w;
    if (sbj(id).group === 'تخصصی') w = win(P.phase1.start, P.phase1.end);
    else if (id === 'salamat_hoviat') w = win(P.phase3.start, P.phase3.end);
    else w = win(P.phase2.start, P.phase2.end);
    let order = Array.from({ length: n }, (_, i) => i + 1);
    if (finalYear() === '1406' && state.finals1406.includes(id)) {
      const crit = [];
      const rest = [];
      chapterRanges(id).forEach((r) => {
        for (let i = r.from; i <= r.to; i++) (r.ch.tag === CRIT ? crit : rest).push(i);
      });
      if (crit.some((i) => !done.has(i))) {
        order = crit;
        w = { s: daysBetweenJalali(todayJ, P.phase1.start), e: daysBetweenJalali(todayJ, finalDate()) - BUFFER_DAYS };
      } else {
        order = rest;
      }
    }
    const pending = order.filter((i) => !done.has(i));
    const weeksLeft = Math.max(1, Math.ceil((w.e - (weekEndOff - 6) + 1) / 7));
    let quota;
    if (weekEndOff < w.s) quota = 0;
    else if (weekEndOff >= w.e) quota = pending.length;
    else quota = Math.floor(pending.length / weeksLeft + 0.7);
    return { order, pending, quota: Math.min(quota, pending.length), win: w };
  }

  function weekShiftIds(now, weekDates) {
    return weekDates.map((day, idx) => {
      const prevIso = idx > 0 ? weekDates[idx - 1].iso
        : getYesterdayISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() - getPersianSaturdayOffset(now)));
      return resolveShiftForDay(day.iso, prevIso, day.weekdayIndex);
    });
  }

  function getWeekPlan(weekDates, todayJ, todayIdx) {
    const key = weekDates[0].iso;
    const sig = JSON.stringify([state.finalTarget, [...state.finals1406].sort(), state.cfg, state.nahaeeDates]);
    if (state.weekPlan && state.weekPlan.key === key && state.weekPlan.sig === sig) return state.weekPlan;
    const byId = {};
    SUBJECTS.forEach((s) => {
      const p = subjectPlan(s.id, todayJ, 6 - todayIdx);
      byId[s.id] = p.pending.slice(0, p.quota);
    });
    state.weekPlan = { key, sig, byId };
    saveState();
    return state.weekPlan;
  }

  // چیدن جلسات هفته روی روزها بر اساس دقایق فیلمِ هر شیفت (جلسه بلند بین چند روز «بخش‌بخش» می‌شود)
  function getSchedule(now) {
    const weekDates = getWeekDatesJalali(now);
    const todayJ = gregorianToJalali(now);
    const todayIdx = (weekDates.find((d) => d.isToday) || { weekdayIndex: 0 }).weekdayIndex;
    const wp = getWeekPlan(weekDates, todayJ, todayIdx);
    const shifts = weekShiftIds(now, weekDates);
    const ids = SUBJECTS.map((s) => s.id).filter((id) => (wp.byId[id] || []).length);
    const seq = [];
    for (let r = 0, more = true; more; r++) {
      more = false;
      ids.forEach((id) => {
        const num = wp.byId[id][r];
        if (num) { seq.push({ id, num, left: sessLen(id), parts: [] }); more = true; }
      });
    }
    const days = weekDates.map((d, i) => ({ day: d, shiftId: shifts[i], items: [] }));
    let qi = 0;
    days.forEach((d) => {
      let cap = VIDEO_MIN[d.shiftId];
      while (cap > 0 && qi < seq.length) {
        const it = seq[qi];
        const take = Math.min(cap, it.left);
        const entry = { id: it.id, num: it.num, min: take };
        it.parts.push(entry);
        d.items.push(entry);
        it.left -= take;
        cap -= take;
        if (it.left <= 0) qi++;
      }
    });
    seq.forEach((it) => it.parts.forEach((p, i) => { p.k = i + 1; p.parts = it.parts.length; }));
    const overflow = seq.filter((it) => it.left > 0);
    const capMin = shifts.reduce((a, s) => a + VIDEO_MIN[s], 0);
    return { days, overflow, quotaTotal: seq.length, capMin, todayJ };
  }

  function chipsHtml(items) {
    if (!items.length) return '<span class="muted-text" style="margin:0">امروز جلسه‌ی فیلم نداری؛ فقط تست و مرور.</span>';
    return items.map((it) => {
      const s = sbj(it.id);
      const dn = doneSet(it.id).has(it.num);
      const part = it.parts > 1 ? ` — بخش ${fa(it.k)} از ${fa(it.parts)}` : '';
      return `<button type="button" class="sess-chip ${dn ? 'done' : ''}" style="--c:${s.color}" data-sess="${it.id}:${it.num}">
        <span>${dn ? '✓ ' : ''}${s.name.replace(' (نهایی)', '')} · جلسه ${fa(it.num)}${part}</span>
        <small>${formatMinutesFa(it.min)}</small></button>`;
    }).join('');
  }

  function todaySessionsHtml(todayISO) {
    const sch = getSchedule(new Date());
    const d = sch.days.find((x) => x.day.iso === todayISO);
    return `<div class="chip-wrap">${chipsHtml(d ? d.items : [])}</div>`;
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sess]');
    if (!b) return;
    const [id, num] = b.dataset.sess.split(':');
    const n = parseInt(num, 10);
    setSession(id, n, !doneSet(id).has(n));
    saveState();
    renderTodayShiftAndWeekly();
    renderPlanner();
    renderRoadmap();
  });

  function ensureCard(panelId, id, first, beforeSel) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.className = 'card';
      const panel = document.getElementById(panelId);
      const ref = beforeSel ? panel.querySelector(beforeSel) : (first ? panel.firstElementChild : null);
      panel.insertBefore(el, ref);
    }
    return el;
  }

  function renderSessionGrid() {
    const list = document.getElementById('chapter-list');
    let box = document.getElementById('session-grid-box');
    if (!box) {
      box = document.createElement('div');
      box.id = 'session-grid-box';
      list.parentNode.insertBefore(box, list);
    }
    const id = activeSubjectTab;
    const n = cfgN(id);
    const done = doneSet(id);
    const cnt = [...done].filter((i) => i <= n).length;
    let cells = '';
    for (let i = 1; i <= n; i++) {
      cells += `<button type="button" class="sess-cell ${done.has(i) ? 'done' : ''}" style="--c:${sbj(id).color}" data-sess="${id}:${i}">${fa(i)}</button>`;
    }
    box.innerHTML = `
      <div class="sess-grid-head"><strong>🎬 جلسه‌ها: ${fa(cnt)} از ${fa(n)}</strong>
        <span class="muted-text" style="margin:0">هر جلسه ≈ ${formatMinutesFa(sessLen(id))} (سرعت ${fa(cfgSpeed(id))}×) — روی شماره بزن تا «دیده‌شده» شود</span></div>
      <div class="sess-grid">${cells}</div>`;
  }

  function renderFinalCard() {
    const el = ensureCard('panel-roadmap', 'final-mode-card', true);
    const y = finalYear();
    const fd = finalDate();
    const todayJ = gregorianToJalali(new Date());
    const left = daysBetweenJalali(todayJ, fd);
    let extra = '';
    if (y === '1406') {
      const btns = SUBJECTS.map((s) => `<button type="button" class="chip-tab ${state.finals1406.includes(s.id) ? 'active' : ''}" data-final-subj="${s.id}">${s.name.replace(' (نهایی)', '')}</button>`).join('');
      const rows = state.finals1406.map((id) => {
        const done = doneSet(id);
        const crit = [];
        chapterRanges(id).forEach((r) => { for (let i = r.from; i <= r.to; i++) if (r.ch.tag === CRIT) crit.push(i); });
        const d = crit.filter((i) => done.has(i)).length;
        const weeks = Math.max(1, Math.ceil((left - BUFFER_DAYS) / 7));
        const need = Math.ceil((crit.length - d) / weeks);
        return `<div class="history-meta">• ${sbj(id).name.replace(' (نهایی)', '')}: ${fa(d)} از ${fa(crit.length)} جلسه‌ی مباحث نهایی انجام شد — نیاز: ≈ ${fa(need)} جلسه در هفته</div>`;
      }).join('');
      extra = `<p class="muted-text">درس‌هایی که خرداد ۱۴۰۶ امتحان نهایی می‌دهی را انتخاب کن. برای این درس‌ها، جلسه‌های مباحث نهایی (۱۱ و ۱۲) اولویت می‌گیرند و تا ${fa(BUFFER_DAYS)} روز قبل از امتحان چیده می‌شوند؛ بقیه‌ی جلسه‌ها بعد از آن ادامه پیدا می‌کنند.</p>
        <div class="chip-tabs" style="flex-wrap:wrap">${btns}</div>
        ${state.finals1406.length ? rows : '<div class="insight-item warn">هنوز درسی انتخاب نکرده‌ای؛ تا انتخاب نکنی برنامه مثل حالت عادی چیده می‌شود.</div>'}`;
    } else {
      extra = '<p class="muted-text">برنامه روی مسیر اصلی است: نهایی ۱۴۰۷ هم‌زمان با کنکور هدف‌گذاری شده و فاز تشریحی‌زنی در اردیبهشت انجام می‌شود.</p>';
    }
    el.innerHTML = `
      <div class="card-header"><h2 class="card-title">🎯 هدف امتحانات نهایی</h2>
        <span class="badge badge-teal">${fa(Math.max(0, left))} روز مانده</span></div>
      <div class="seg">
        <button type="button" class="seg-btn ${y === '1406' ? 'active' : ''}" data-final-mode="1406">آمادگی نهایی ۱۴۰۶</button>
        <button type="button" class="seg-btn ${y === '1407' ? 'active' : ''}" data-final-mode="1407">آمادگی نهایی ۱۴۰۷</button>
      </div>
      <div class="form-group" style="margin-top:10px"><label for="final-date-input">تاریخ شروع امتحانات نهایی ${fa(y)} (قابل ویرایش)</label>
        <input id="final-date-input" type="text" inputmode="numeric" value="${fa(formatJalaliISO(fd))}" /></div>
      ${extra}`;
    el.querySelectorAll('[data-final-mode]').forEach((b) => b.addEventListener('click', () => {
      state.finalTarget = b.dataset.finalMode;
      state.weekPlan = null;
      saveState();
      renderAll();
      showToast(`برنامه بر اساس نهایی ${fa(state.finalTarget)} به‌روز شد ✅`);
    }));
    el.querySelectorAll('[data-final-subj]').forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.finalSubj;
      state.finals1406 = state.finals1406.includes(id) ? state.finals1406.filter((x) => x !== id) : [...state.finals1406, id];
      state.weekPlan = null;
      saveState();
      renderAll();
    }));
    el.querySelector('#final-date-input').addEventListener('change', (e) => {
      const p = parseJalaliISO(e.target.value);
      if (!p || p.jm < 1 || p.jm > 12 || p.jd < 1 || p.jd > 31) { showToast('تاریخ معتبر نیست (مثال: ۱۴۰۶/۰۳/۰۱)'); return; }
      state.nahaeeDates[y] = formatJalaliISO(p);
      state.weekPlan = null;
      saveState();
      renderAll();
      showToast('تاریخ امتحان ذخیره و برنامه به‌روز شد.');
    });
  }

  function renderSessionSettings() {
    const el = ensureCard('panel-backup', 'session-settings-card', false, '.card:nth-of-type(3)');
    const rows = SUBJECTS.map((s) => `
      <div class="nahaee-row"><label>${s.name.replace(' (نهایی)', '')}</label>
        <span class="inline-pair"><input type="number" min="1" max="120" value="${cfgN(s.id)}" data-cfg-n="${s.id}" aria-label="تعداد جلسه" />
        <input type="number" min="1" max="3" step="0.25" value="${cfgSpeed(s.id)}" data-cfg-sp="${s.id}" aria-label="سرعت" /></span></div>`).join('');
    el.innerHTML = `
      <div class="card-header"><h2 class="card-title">🎬 تنظیم جلسه‌ها</h2></div>
      <p class="muted-text">برای هر درس تعداد جلسه (ستون اول) و سرعت پخش (ستون دوم) را بنویس. برنامه هفتگی و نقشه راه از همین اعداد ساخته می‌شوند.</p>
      <div class="form-group"><label for="cfg-hours">میانگین طول واقعی هر جلسه (ساعت، حداکثر ۴)</label>
        <input id="cfg-hours" type="number" min="1" max="4" step="0.25" value="${state.cfg.sessionHours}" /></div>
      <div class="nahaee-grid">${rows}</div>`;
    const apply = () => { state.weekPlan = null; SUBJECTS.forEach((s) => syncChapters(s.id)); saveState(); renderPlanner(); renderRoadmap(); renderTodayShiftAndWeekly(); };
    el.querySelector('#cfg-hours').addEventListener('change', (e) => {
      const v = Number(e.target.value);
      if (v >= 1 && v <= 4) { state.cfg.sessionHours = v; apply(); }
    });
    el.querySelectorAll('[data-cfg-n]').forEach((i) => i.addEventListener('change', () => {
      const v = parseInt(i.value, 10);
      if (v >= 1 && v <= 120) { state.cfg.sessions[i.dataset.cfgN] = v; apply(); }
    }));
    el.querySelectorAll('[data-cfg-sp]').forEach((i) => i.addEventListener('change', () => {
      const v = Number(i.value);
      if (v >= 1 && v <= 3) { state.cfg.speed[i.dataset.cfgSp] = v; apply(); }
    }));
  }

  function renderPlanner() {
    const now = new Date();
    const sch = getSchedule(now);
    const listEl = document.getElementById('weekly-planner-list');
    const y = finalYear();
    const allItems = sch.days.flatMap((d) => d.items);
    const doneSessions = new Set(allItems.filter((it) => doneSet(it.id).has(it.num)).map((it) => it.id + ':' + it.num));
    const planned = new Set(allItems.map((it) => it.id + ':' + it.num));
    const over = sch.overflow.length;
    const capH = (sch.capMin / 60).toFixed(1).replace(/\.0$/, '');
    let planMin = 0;
    sch.days.forEach((d) => { planMin += VIDEO_MIN[d.shiftId] + PRACTICE_MIN[d.shiftId]; });
    const targetH = Number(state.weeklyTargetHours) || 20;
    const summary = `
      <div class="planner-summary-bar">
        <span>🎯 مبنا: نهایی ${fa(y)}</span>
        <span class="badge badge-teal">${fa(planned.size + over)} جلسه در این هفته</span>
      </div>
      <div class="planner-summary-bar">
        <span>انجام‌شده: ${fa(doneSessions.size)} از ${fa(planned.size + over)} جلسه • ظرفیت فیلم: ${fa(capH)} ساعت</span>
        <span class="badge ${planMin / 60 >= targetH - 2 ? 'badge-teal' : 'badge-warn'}">${fa((planMin / 60).toFixed(1).replace(/\.0$/, ''))} ساعت (هدف: ${fa(targetH)})</span>
      </div>
      ${over ? `<div class="insight-item warn">ظرفیت فیلمِ شیفت‌های این هفته برای ${fa(over)} جلسه کم است و به هفته بعد منتقل می‌شود. راه‌حل: سرعت پخش را ۱.۵× کن، یا یک بلوک فیلم به روز آف اضافه کن.</div>` : ''}
      ${!planned.size ? '<div class="insight-item good">برای این هفته سهمیه‌ی جلسه‌ای نداری (یا از برنامه جلوتری) 🎉 — وقتت را به تست و مرور بده.</div>' : ''}`;

    const daysHtml = sch.days.map((d, idx) => {
      const shiftObj = SHIFT_TYPES[d.shiftId];
      const note = state.dailyPlans[d.day.iso] ?? PRACTICE_TXT[d.shiftId];
      return `
        <div class="planner-day ${d.day.isToday ? 'today' : ''}">
          <div class="planner-day-top">
            <div><strong>${d.day.display}</strong>
              ${d.day.isToday ? '<span class="badge badge-teal">امروز</span>' : ''}
              <div class="history-meta">⏰ ${shiftObj.studyWindow} • ${shiftObj.shortTarget}</div></div>
            <select data-plan-shift="${d.day.iso}" data-day-idx="${idx}">
              ${Object.values(SHIFT_TYPES).map((s) => `<option value="${s.id}" ${s.id === d.shiftId ? 'selected' : ''}>${s.title}</option>`).join('')}
            </select>
          </div>
          <div class="chip-wrap">${chipsHtml(d.items)}</div>
          <input type="text" class="planner-note-input" data-plan-note="${d.day.iso}" value="${escapeHtml(note)}" placeholder="تست و مرور امروز..." />
        </div>`;
    }).join('');
    listEl.innerHTML = summary + daysHtml;

    listEl.querySelectorAll('select[data-plan-shift]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const iso = sel.dataset.planShift;
        const idx = Number(sel.dataset.dayIdx);
        state.dailyShifts[iso] = sel.value;
        delete state.dailyPlans[iso];
        if (sel.value === 'night' && idx < 6) {
          const nextIso = sch.days[idx + 1].day.iso;
          state.dailyShifts[nextIso] = 'after_night';
          delete state.dailyPlans[nextIso];
          showToast('چون شبکاری انتخاب شد، روز بعد خودکار «بعد شبکاری» شد 🛌');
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
        showToast('یادداشت روز ذخیره شد.');
      });
    });
  }

  function getPersianSaturdayOffset(date) {
    return (date.getDay() + 1) % 7;
  }

  function autoPlanCurrentWeek() {
    state.weekPlan = null;
    getWeekDatesJalali(new Date()).forEach((d) => { delete state.dailyPlans[d.iso]; });
    saveState();
    renderPlanner();
    renderTodayShiftAndWeekly();
    showToast('سهمیه جلسه‌های این هفته از نو محاسبه و روی شیفت‌هایت چیده شد ✨');
  }

  function renderAnalytics() {
    let totalMins = 0;
    let totalTests = 0;
    let totalCorrect = 0;
    let videoMins = 0;
    let practiceMins = 0;
    const bySubject = {};
    SUBJECTS.forEach((s) => { bySubject[s.id] = 0; });

    state.logs.forEach((l) => {
      const m = Number(l.minutes) || 0;
      totalMins += m;
      totalTests += Number(l.tests) || 0;
      totalCorrect += Number(l.correct) || 0;
      if (l.type === 'video') videoMins += m;
      else practiceMins += m;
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
          text: `هشدار تله فیلم‌بینی: ${toPersianDigits(videoRatio)}٪ وقتت صرف دیدن فیلم شده! از روزهای شیفت عصر و آف‌ کامل بیشتر برای تست‌های مضرب ۳ استفاده کن.`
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
      const testText = l.tests > 0
        ? ` | ${toPersianDigits(l.tests)} تست (${toPersianDigits(l.correct)} درست)`
        : '';
      return `
        <div class="history-item">
          <div>
            <strong>${subj ? subj.name : l.subjectId}</strong>
            <span class="badge badge-neutral">${typeLabels[l.type] || l.type}</span>
            <div class="history-meta">${toPersianDigits(l.dateISO)} • ${formatMinutesFa(l.minutes)}${testText}</div>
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
        version: 2,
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
          ensureStateShape();
          saveState();
          applyTheme();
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
      if (!confirm('هشدار: کل سوابق مطالعاتی، فصل‌ها و نمرات پاک می‌شوند! قبلش بکاپ JSON گرفته‌ای؟')) return;
      if (!confirm('آیا کاملاً مطمئن هستی؟ این کار قابل بازگشت نیست.')) return;
      state = structuredCloneSafe(DEFAULT_STATE);
      ensureStateShape();
      saveState();
      applyTheme();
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
    renderSessionSettings();
  }

  document.addEventListener('DOMContentLoaded', () => {
    ensureStateShape();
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
    initBackupAndSettingsEvents();
    renderAll();
  });
})();