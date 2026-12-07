(function (global) {
  const JALALI_MONTHS = [
    'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
    'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'
  ];

  // شنبه تا جمعه (ایندکس 0 = شنبه، 6 = جمعه)
  const WEEKDAYS_FA = [
    'شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'
  ];

  const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

  function toPersianDigits(input) {
    if (input === null || input === undefined) return '';
    return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
  }

  function toEnglishDigits(input) {
    if (!input) return '';
    return String(input)
      .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
      .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  }

  function isJalaliLeapYear(jy) {
    const knownLeaps = [1395, 1399, 1403, 1408, 1412, 1416];
    if (jy >= 1395 && jy <= 1418) return knownLeaps.includes(jy);
    const mod = ((jy + 38) * 682) % 2816;
    return mod < 682;
  }

  function getJalaliMonthLength(jy, jm) {
    if (jm <= 6) return 31;
    if (jm <= 11) return 30;
    return isJalaliLeapYear(jy) ? 30 : 29;
  }

  // تبدیل تاریخ میلادی گوشی به شمسی دقیق با تقویم رسمی
  function gregorianToJalali(date = new Date()) {
    try {
      const fmt = new Intl.DateTimeFormat('en-u-ca-persian', {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric'
      });
      const parts = fmt.formatToParts(date);
      const jy = parseInt(parts.find((p) => p.type === 'year').value, 10);
      const jm = parseInt(parts.find((p) => p.type === 'month').value, 10);
      const jd = parseInt(parts.find((p) => p.type === 'day').value, 10);
      if (!isNaN(jy) && !isNaN(jm) && !isNaN(jd)) {
        return { jy, jm, jd };
      }
    } catch (e) {
      // ادامه به روش پشتیبان ریاضی
    }

    // روش پشتیبان بر مبنای 1405/01/01 = 2026-03-21
    const baseUtc = Date.UTC(2026, 2, 21);
    const targetUtc = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    let diff = Math.round((targetUtc - baseUtc) / 86400000);
    let jy = 1405;
    while (diff < 0) {
      jy--;
      diff += isJalaliLeapYear(jy) ? 366 : 365;
    }
    while (diff >= (isJalaliLeapYear(jy) ? 366 : 365)) {
      diff -= isJalaliLeapYear(jy) ? 366 : 365;
      jy++;
    }
    let jm = 1;
    while (diff >= getJalaliMonthLength(jy, jm)) {
      diff -= getJalaliMonthLength(jy, jm);
      jm++;
    }
    return { jy, jm, jd: diff + 1 };
  }

  function formatJalaliISO(j) {
    const y = String(j.jy).padStart(4, '0');
    const m = String(j.jm).padStart(2, '0');
    const d = String(j.jd).padStart(2, '0');
    return `${y}/${m}/${d}`;
  }

  function parseJalaliISO(str) {
    const clean = toEnglishDigits(str).trim();
    const m = clean.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
    if (!m) return null;
    return { jy: Number(m[1]), jm: Number(m[2]), jd: Number(m[3]) };
  }

  function jalaliToAbsoluteDays(j) {
    let days = 0;
    for (let y = 1400; y < j.jy; y++) {
      days += isJalaliLeapYear(y) ? 366 : 365;
    }
    for (let y = j.jy; y < 1400; y++) {
      days -= isJalaliLeapYear(y) ? 366 : 365;
    }
    for (let m = 1; m < j.jm; m++) {
      days += getJalaliMonthLength(j.jy, m);
    }
    return days + (j.jd - 1);
  }

  function daysBetweenJalali(jFrom, jTo) {
    return jalaliToAbsoluteDays(jTo) - jalaliToAbsoluteDays(jFrom);
  }

  // تبدیل weekday میلادی (0=Sun..6=Sat) به هفته ایرانی (0=شنبه..6=جمعه)
  function getPersianWeekdayIndex(date = new Date()) {
    return (date.getDay() + 1) % 7;
  }

  function getWeekDatesJalali(today = new Date()) {
    const todayIdx = getPersianWeekdayIndex(today);
    const result = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (i - todayIdx));
      const j = gregorianToJalali(d);
      result.push({
        weekdayIndex: i,
        weekdayName: WEEKDAYS_FA[i],
        jalali: j,
        iso: formatJalaliISO(j),
        display: `${WEEKDAYS_FA[i]} ${toPersianDigits(j.jd)} ${JALALI_MONTHS[j.jm - 1]}`,
        isToday: i === todayIdx
      });
    }
    return result;
  }

  function formatJalaliPretty(j, date = new Date()) {
    const w = WEEKDAYS_FA[getPersianWeekdayIndex(date)];
    return `${w} ${toPersianDigits(j.jd)} ${JALALI_MONTHS[j.jm - 1]} ${toPersianDigits(j.jy)}`;
  }

  function formatMinutesFa(totalMinutes) {
    const mins = Math.max(0, Math.round(totalMinutes));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${toPersianDigits(m)} دقیقه`;
    if (m === 0) return `${toPersianDigits(h)} ساعت`;
    return `${toPersianDigits(h)} ساعت و ${toPersianDigits(m)} دقیقه`;
  }

  global.Jalali = {
    JALALI_MONTHS,
    WEEKDAYS_FA,
    toPersianDigits,
    toEnglishDigits,
    gregorianToJalali,
    formatJalaliISO,
    parseJalaliISO,
    daysBetweenJalali,
    getPersianWeekdayIndex,
    getWeekDatesJalali,
    formatJalaliPretty,
    formatMinutesFa
  };
})(window);