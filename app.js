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

  function getPersianSaturdayOffset(date) {
    return (date.getDay() + 1) % 7;
  }

  function autoPlanCurrentWeek() {
    const now = new Date();
    const weekDates = getWeekDatesJalali(now);
    const todayJ = gregorianToJalali(now);
    const { index: phaseIdx } = getCurrentPhase(todayJ);

    const heavySubjs = phaseIdx === 1
      ? ['ریاضی (معین کرمی)', 'فیزیک (یحیوی)', 'شیمی (فراهانی)', 'زیست (عظیمی)']
      : ['ریاضی + تست زمان‌دار', 'فیزیک + تست زمان‌دار', 'شیمی + تشریحی', 'زیست + مرور نهایی'];

    const lightSubjs = phaseIdx === 1
      ? ['زیست (مدار مهر عظیمی)', 'شیمی (مهر فراهانی)', 'فیزیک (یحیوی)', 'نکات و تست ریاضی']
      : ['ادبیات نهایی', 'عربی نهایی', 'دینی نهایی', 'سلامت/هویت و زبان'];

    weekDates.forEach((day, idx) => {
      const prevIso = idx > 0 ? weekDates[idx - 1].iso : getYesterdayISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() - getPersianSaturdayOffset(now)));
      const shiftId = resolveShiftForDay(day.iso, prevIso, day.weekdayIndex);
      const heavy = heavySubjs[idx % heavySubjs.length];
      const light = lightSubjs[idx % lightSubjs.length];

      if (shiftId === 'morning') {
        state.dailyPlans[day.iso] = `۱۶:۰۰ تا ۱۸:۳۰: ۱.۵ ساعت فیلمِ ${light} (دور تند ۱.۲۵x) + ۴۵ دقیقه مرور جزوه`;
      } else if (shiftId === 'evening') {
        state.dailyPlans[day.iso] = `۸:۳۰ تا ۱۱:۳۰ صبح: ۱.۵ ساعت فیلمِ ${heavy} + ۱ ساعت تست آموزشی همان مبحث`;
      } else if (shiftId === 'night') {
        state.dailyPlans[day.iso] = `۹:۳۰ تا ۱۶:۰۰: ۲ ساعت فیلم ${heavy} + ۱.۵ ساعت تست مضرب ۳ | چرت ۱۶ تا ۱۷:۳۰`;
      } else if (shiftId === 'after_night') {
        state.dailyPlans[day.iso] = `خواب تا ۱۴:۳۰ | ۱۶:۳۰ تا ۱۹:۰۰: فقط تست مضرب ۳ و مرورِ ${light} (یادگیری سنگین ممنوع)`;
      } else {
        state.dailyPlans[day.iso] = `صبح ۹ تا ۱۱:۳۰: ${heavy} و تست | عصر ۱۶:۳۰ تا ۱۹: تست مروری ${light} | شب: خانواده`;
      }
    });

    saveState();
    renderPlanner();
    renderTodayShiftAndWeekly();
    showToast('برنامه هفتگی دقیقاً روی ساعات شیفت‌هایت چیده شد ✨');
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
    initBackupAndSettingsEvents();
    renderAll();
  });
})();