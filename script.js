/* ============================================================
   StudyPlan — 고등학생 공부 계획 플래너
   제작자: 10802김동윤
   파일: script.js
   구성:
     1) 날짜·포맷 유틸 (순수 함수)
     2) 핵심 로직 (자동 진도 분배 · 밀린 공부 재분배 · D-Day ·
        연속 공부일 · 과목별 통계 · 시간표 합산 · 백업 검증)
     3) 브라우저 UI (렌더링 · 이벤트 · localStorage · 인쇄)
   테스트용 순수 함수는 window.StudyPlan 으로 공개됩니다.
   ============================================================ */
(function (root) {
  'use strict';

  /* ============================================================
     1) 상수 & 날짜 유틸
     ============================================================ */
  var STORAGE_KEY = 'studyplan.v1';
  var ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]; // 0 = 월요일 ... 6 = 일요일
  var WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
  var UNITS = ['쪽', '강', '문제', '시간'];
  var SUBJECT_PALETTE = ['#5b8def', '#9b6bff', '#2ec4a6', '#f59e0b', '#ef6b9a', '#b08968', '#38bdf8', '#84cc16', '#f97316', '#a78bfa'];
  var DEFAULT_SUBJECTS = [
    { name: '국어', color: '#5b8def' },
    { name: '수학', color: '#9b6bff' },
    { name: '영어', color: '#2ec4a6' },
    { name: '과학', color: '#f59e0b' },
    { name: '사회', color: '#ef6b9a' },
    { name: '한국사', color: '#b08968' }
  ];
  var UNIT_DEFAULT_MIN = { '쪽': 3, '강': 25, '문제': 4, '시간': 60 };

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function dateToStr(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  // 로컬 정오 기준 Date (시간대·서머타임 영향 방지)
  function strToDate(s) {
    var p = String(s || '').split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12, 0, 0);
  }

  function isValidDateStr(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
    var d = strToDate(s);
    return !isNaN(d.getTime()) && dateToStr(d) === s;
  }

  function todayStr(now) {
    var d = now ? new Date(now) : new Date();
    return dateToStr(d);
  }

  function addDays(s, n) {
    var d = strToDate(s);
    d.setDate(d.getDate() + Number(n));
    return dateToStr(d);
  }

  // b - a (일수)
  function diffDays(a, b) {
    return Math.round((strToDate(b) - strToDate(a)) / 86400000);
  }

  // 0 = 월요일 ... 6 = 일요일
  function weekdayIdx(s) {
    return (strToDate(s).getDay() + 6) % 7;
  }

  function dateRange(a, b) {
    var out = [];
    if (!isValidDateStr(a) || !isValidDateStr(b) || a > b) return out;
    var cur = a;
    var guard = 0;
    while (cur <= b && guard < 4000) {
      out.push(cur);
      cur = addDays(cur, 1);
      guard++;
    }
    return out;
  }

  function fmtDateFull(s) {
    if (!isValidDateStr(s)) return '';
    var d = strToDate(s);
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + WEEKDAYS[weekdayIdx(s)] + ')';
  }

  function fmtDateShort(s) {
    if (!isValidDateStr(s)) return '';
    var d = strToDate(s);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' (' + WEEKDAYS[weekdayIdx(s)] + ')';
  }

  function fmtMonthDay(s) {
    if (!isValidDateStr(s)) return '';
    var d = strToDate(s);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }

  // D-Day 정보: days > 0 → D-n, 0 → D-DAY, < 0 → D+n
  function ddayInfo(target, today) {
    if (!isValidDateStr(target)) return { days: null, label: '-', tone: 'none' };
    var days = diffDays(today || todayStr(), target);
    var label = days > 0 ? 'D-' + days : (days === 0 ? 'D-DAY' : 'D+' + Math.abs(days));
    return { days: days, label: label, tone: days > 0 ? 'future' : (days === 0 ? 'today' : 'past') };
  }

  function formatMinutes(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    var h = Math.floor(min / 60);
    var m = min % 60;
    if (h && m) return h + '시간 ' + m + '분';
    if (h) return h + '시간';
    return m + '분';
  }

  function formatHours(min) {
    var h = (Number(min) || 0) / 60;
    return (Math.round(h * 10) / 10) + '시간';
  }

  function amountRangeLabel(from, to, unit) {
    return from === to ? from + unit : from + '~' + to + unit;
  }

  function toMinutes(hhmm) {
    var p = String(hhmm || '').split(':');
    return (Number(p[0]) || 0) * 60 + (Number(p[1]) || 0);
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  /* ============================================================
     2) 핵심 로직 (순수 함수)
     ============================================================ */

  // 자동 진도 분배: 총 분량을 공부 가능한 날에 균등 배분(나머지는 앞쪽 날부터 +1)
  function generatePlan(spec) {
    spec = spec || {};
    var startAmount = Number(spec.startAmount);
    var endAmount = Number(spec.endAmount);
    var unit = UNITS.indexOf(spec.unit) >= 0 ? spec.unit : '쪽';
    var perUnitMin = Number(spec.perUnitMin);
    var startDate = spec.startDate;
    var endDate = spec.endDate;
    var studyDays = (Array.isArray(spec.studyDays) ? spec.studyDays : []).map(Number).filter(function (d) { return d >= 0 && d <= 6; });
    var excludeDates = (Array.isArray(spec.excludeDates) ? spec.excludeDates : []).filter(isValidDateStr);

    if (!isFinite(startAmount) || !isFinite(endAmount) || Math.floor(startAmount) !== startAmount || Math.floor(endAmount) !== endAmount) {
      return { ok: false, error: '시작·끝 단원을 정수로 입력해 주세요.' };
    }
    if (startAmount < 0 || endAmount < startAmount) {
      return { ok: false, error: '끝 단원은 시작 단원보다 크거나 같아야 해요.' };
    }
    if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
      return { ok: false, error: '시작일과 목표일을 올바르게 입력해 주세요.' };
    }
    if (endDate < startDate) {
      return { ok: false, error: '목표일은 시작일보다 빠를 수 없어요.' };
    }
    if (!studyDays.length) {
      return { ok: false, error: '공부 가능 요일을 하나 이상 선택해 주세요.' };
    }
    if (!isFinite(perUnitMin) || perUnitMin <= 0) {
      return { ok: false, error: '1단위당 예상 시간을 0보다 크게 입력해 주세요.' };
    }

    var totalUnits = endAmount - startAmount + 1;
    var eligible = dateRange(startDate, endDate).filter(function (d) {
      return studyDays.indexOf(weekdayIdx(d)) >= 0 && excludeDates.indexOf(d) < 0;
    });
    if (!eligible.length) {
      return { ok: false, error: '공부할 수 있는 날짜가 없어요. 요일이나 제외 날짜를 조정해 주세요.' };
    }

    var n = eligible.length;
    var base = Math.floor(totalUnits / n);
    var rem = totalUnits % n;
    var tasks = [];
    var cursor = startAmount;
    for (var i = 0; i < n; i++) {
      var count = base + (i < rem ? 1 : 0);
      if (count <= 0) continue;
      var from = cursor;
      var to = cursor + count - 1;
      tasks.push({
        date: eligible[i],
        amount: count,
        from: from,
        to: to,
        amountLabel: amountRangeLabel(from, to, unit),
        estMin: Math.max(1, Math.round(count * perUnitMin))
      });
      cursor += count;
    }

    return {
      ok: true,
      tasks: tasks,
      eligibleDates: eligible,
      totalUnits: totalUnits,
      studyDateCount: tasks.length
    };
  }

  // 밀린 공부(지난 날짜의 미완료 항목) 자동 재분배
  //  - 플랜 항목: 플랜의 남은 가능 요일·목표일 사용 (목표일이 지났으면 건드리지 않고 skipped)
  //  - 일반 항목: fallbackGoalDate(또는 오늘+6일)까지 매일 가능
  //  - 매일의 기존 예상 소요 시간이 가장 적은 날(동률이면 빠른 날)에 배치
  function redistributeOverdue(tasks, plans, opts) {
    opts = opts || {};
    var today = opts.today || todayStr();
    var fallbackGoalDate = opts.fallbackGoalDate || null;
    var work = (tasks || []).map(function (t) { return Object.assign({}, t); });
    var planMap = {};
    (plans || []).forEach(function (p) { planMap[p.id] = p; });

    var overdue = work.filter(function (t) { return !t.done && t.date < today; })
      .sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        return String(a.id).localeCompare(String(b.id));
      });

    var load = {};
    work.forEach(function (t) {
      if (!t.done && t.date >= today) {
        load[t.date] = (load[t.date] || 0) + (Number(t.estMin) || 0);
      }
    });

    var moved = [];
    var skipped = [];

    overdue.forEach(function (t) {
      var plan = t.planId ? planMap[t.planId] : null;
      var goalDate, studyDays, excludeDates;

      if (plan) {
        if (plan.endDate < today) {
          skipped.push({ taskId: t.id, title: t.title, date: t.date, reason: '목표일이 지난 플랜' });
          return;
        }
        goalDate = plan.endDate;
        studyDays = (plan.studyDays && plan.studyDays.length) ? plan.studyDays : ALL_DAYS;
        excludeDates = plan.excludeDates || [];
      } else {
        goalDate = (fallbackGoalDate && isValidDateStr(fallbackGoalDate) && fallbackGoalDate >= today) ? fallbackGoalDate : addDays(today, 6);
        studyDays = ALL_DAYS;
        excludeDates = [];
      }

      var candidates = dateRange(today, goalDate).filter(function (d) {
        return studyDays.indexOf(weekdayIdx(d)) >= 0 && excludeDates.indexOf(d) < 0;
      });
      if (!candidates.length) {
        skipped.push({ taskId: t.id, title: t.title, date: t.date, reason: '재분배할 수 있는 날이 없음' });
        return;
      }

      var best = candidates[0];
      for (var i = 1; i < candidates.length; i++) {
        if ((load[candidates[i]] || 0) < (load[best] || 0)) best = candidates[i];
      }
      var from = t.date;
      t.date = best;
      load[best] = (load[best] || 0) + (Number(t.estMin) || 0);
      moved.push({ taskId: t.id, title: t.title, subject: t.subject, from: from, to: best, estMin: Number(t.estMin) || 0 });
    });

    return { ok: moved.length > 0, tasks: work, moved: moved, skipped: skipped };
  }

  // 진행 중인 플랜의 남은 항목을 오늘 ~ 목표일 사이 가능한 날에 다시 고르게 배치
  function redistributePlan(plan, tasks, today) {
    today = today || todayStr();
    var work = (tasks || []).map(function (t) { return Object.assign({}, t); });
    if (!plan) return { ok: false, error: '플랜을 찾을 수 없어요.', moved: [], skipped: [], tasks: work };
    if (plan.endDate < today) return { ok: false, error: '목표일이 지나 재분배할 수 없어요.', moved: [], skipped: [], tasks: work };

    var studyDays = (plan.studyDays && plan.studyDays.length) ? plan.studyDays : ALL_DAYS;
    var exclude = plan.excludeDates || [];
    var candidates = dateRange(today, plan.endDate).filter(function (d) {
      return studyDays.indexOf(weekdayIdx(d)) >= 0 && exclude.indexOf(d) < 0;
    });
    var remaining = work.filter(function (t) { return t.planId === plan.id && !t.done; });
    if (!remaining.length) return { ok: false, error: '이 플랜에 남은 항목이 없어요.', moved: [], skipped: [], tasks: work };
    if (!candidates.length) return { ok: false, error: '재분배할 수 있는 날이 없어요. 공부 요일이나 목표일을 확인해 주세요.', moved: [], skipped: [], tasks: work };

    var load = {};
    work.forEach(function (t) {
      if (!t.done && t.date >= today && t.planId !== plan.id) {
        load[t.date] = (load[t.date] || 0) + (Number(t.estMin) || 0);
      }
    });

    // 분량이 큰 항목부터 배치해 균형을 맞춤
    remaining.sort(function (a, b) {
      var d = (Number(b.estMin) || 0) - (Number(a.estMin) || 0);
      if (d) return d;
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return String(a.id).localeCompare(String(b.id));
    });

    var moved = [];
    remaining.forEach(function (t) {
      var best = candidates[0];
      for (var i = 1; i < candidates.length; i++) {
        if ((load[candidates[i]] || 0) < (load[best] || 0)) best = candidates[i];
      }
      var from = t.date;
      load[best] = (load[best] || 0) + (Number(t.estMin) || 0);
      if (best !== from) {
        moved.push({ taskId: t.id, title: t.title, subject: t.subject, from: from, to: best, estMin: Number(t.estMin) || 0 });
      }
      t.date = best;
    });

    return {
      ok: moved.length > 0,
      error: moved.length ? null : '이미 남은 날에 고르게 배치되어 있어요.',
      tasks: work,
      moved: moved,
      skipped: []
    };
  }

  // 연속 공부일: 오늘(또는 어제)부터 거꾸로, 완료한 항목이 있는 날이 이어지는 일수
  function calcStreak(tasks, today) {
    today = today || todayStr();
    var doneDays = {};
    (tasks || []).forEach(function (t) {
      if (!t.done) return;
      var d = (t.doneDate && isValidDateStr(t.doneDate)) ? t.doneDate : t.date;
      if (isValidDateStr(d)) doneDays[d] = true;
    });
    var cursor = doneDays[today] ? today : addDays(today, -1);
    var streak = 0;
    while (doneDays[cursor]) {
      streak++;
      cursor = addDays(cursor, -1);
    }
    return streak;
  }

  function computePlanProgress(plan, tasks) {
    var total = Number(plan.totalUnits);
    if (!isFinite(total) || total <= 0) {
      total = Math.max(0, (Number(plan.endAmount) || 0) - (Number(plan.startAmount) || 0) + 1);
    }
    var done = 0, doneCount = 0, taskCount = 0;
    (tasks || []).forEach(function (t) {
      if (t.planId !== plan.id) return;
      taskCount++;
      if (t.done) {
        done += Number(t.amount) || 0;
        doneCount++;
      }
    });
    var remaining = Math.max(0, total - done);
    var percent = total > 0 ? Math.min(100, Math.round(done / total * 100)) : 0;
    return { total: total, done: done, remaining: remaining, percent: percent, doneCount: doneCount, taskCount: taskCount };
  }

  function computeStats(tasks, startDate, endDate, today) {
    today = today || todayStr();
    var dates = dateRange(startDate, endDate);
    var byDate = {};
    dates.forEach(function (d) {
      byDate[d] = { date: d, scheduled: 0, done: 0, minutes: 0, isFuture: d > today, isToday: d === today };
    });
    var subjMap = {};
    (tasks || []).forEach(function (t) {
      var day = byDate[t.date];
      if (!day) return;
      var subj = t.subject || '기타';
      if (!subjMap[subj]) subjMap[subj] = { subject: subj, scheduled: 0, done: 0, rateBase: 0, minutes: 0 };
      var s = subjMap[subj];
      day.scheduled++;
      s.scheduled++;
      if (t.date <= today) s.rateBase++;
      if (t.done) {
        day.done++;
        day.minutes += Number(t.estMin) || 0;
        s.done++;
        s.minutes += Number(t.estMin) || 0;
      }
    });

    var days = dates.map(function (d) { return byDate[d]; });
    var subjects = Object.keys(subjMap).map(function (k) {
      var s = subjMap[k];
      s.rate = s.rateBase > 0 ? Math.round(s.done / s.rateBase * 100) : 0;
      return s;
    }).sort(function (a, b) {
      return (b.done - a.done) || (b.rate - a.rate) || a.subject.localeCompare(b.subject, 'ko');
    });

    var totals = { scheduled: 0, done: 0, rateBase: 0, minutes: 0 };
    days.forEach(function (d) {
      totals.scheduled += d.scheduled;
      totals.done += d.done;
      totals.minutes += d.minutes;
      if (d.date <= today) totals.rateBase += d.scheduled;
    });
    totals.rate = totals.rateBase > 0 ? Math.round(totals.done / totals.rateBase * 100) : 0;

    return { startDate: startDate, endDate: endDate, days: days, subjects: subjects, totals: totals };
  }

  // 가장 잘 지킨 과목 (오늘까지 예정된 항목 기준 달성률 1위, 완료 항목이 있어야 함)
  function bestSubject(tasks, today) {
    today = today || todayStr();
    var map = {};
    (tasks || []).forEach(function (t) {
      if (!isValidDateStr(t.date) || t.date > today) return;
      var k = t.subject || '기타';
      if (!map[k]) map[k] = { subject: k, done: 0, base: 0 };
      map[k].base++;
      if (t.done) map[k].done++;
    });
    var list = Object.keys(map).map(function (k) {
      var m = map[k];
      m.rate = m.base > 0 ? Math.round(m.done / m.base * 100) : 0;
      return m;
    }).filter(function (m) { return m.done > 0; });
    if (!list.length) return null;
    list.sort(function (a, b) {
      return (b.rate - a.rate) || (b.done - a.done) || a.subject.localeCompare(b.subject, 'ko');
    });
    return list[0];
  }

  function calcTimetableSummary(entries, weeklyGoalHours) {
    var perDay = WEEKDAYS.map(function (label, idx) {
      return { day: idx, label: label, studyMin: 0, fixedMin: 0, count: 0 };
    });
    var totalStudyMin = 0, totalFixedMin = 0;
    (entries || []).forEach(function (e) {
      var d = perDay[Number(e.day)];
      if (!d) return;
      var dur = toMinutes(e.end) - toMinutes(e.start);
      if (!(dur > 0)) return;
      d.count++;
      if (e.type === 'study') { d.studyMin += dur; totalStudyMin += dur; }
      else { d.fixedMin += dur; totalFixedMin += dur; }
    });
    var goalMin = Math.max(0, Math.round((Number(weeklyGoalHours) || 0) * 60));
    var percent = goalMin > 0 ? Math.min(100, Math.round(totalStudyMin / goalMin * 100)) : 0;
    return { perDay: perDay, totalStudyMin: totalStudyMin, totalFixedMin: totalFixedMin, goalMin: goalMin, percent: percent };
  }

  function getRangeDates(range, today) {
    today = today || todayStr();
    if (range === '14') return { start: addDays(today, -13), end: today };
    if (range === 'week') {
      var mon = addDays(today, -weekdayIdx(today));
      return { start: mon, end: addDays(mon, 6) };
    }
    return { start: addDays(today, -6), end: today };
  }

  /* ---------- 상태·백업 ---------- */
  function makeEmptyState() {
    return {
      version: 1,
      theme: 'dark',
      goals: [],
      activeGoalId: null,
      subjects: DEFAULT_SUBJECTS.map(function (s) { return { name: s.name, color: s.color }; }),
      tasks: [],
      plans: [],
      timetable: [],
      weeklyGoalHours: 14,
      undo: null
    };
  }

  function publicState(st) {
    var copy = Object.assign({}, st);
    delete copy.undo;
    return copy;
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('백업 데이터가 올바른 형식이 아니에요.');
    }
    function mustArr(v, name) {
      if (!Array.isArray(v)) throw new Error('백업 파일에 ' + name + ' 목록이 없어요.');
      return v;
    }
    var st = makeEmptyState();
    st.theme = raw.theme === 'light' ? 'light' : 'dark';
    st.weeklyGoalHours = (isFinite(Number(raw.weeklyGoalHours)) && Number(raw.weeklyGoalHours) > 0)
      ? Math.min(168, Number(raw.weeklyGoalHours)) : st.weeklyGoalHours;

    st.subjects = mustArr(raw.subjects, '과목')
      .filter(function (s) { return s && typeof s.name === 'string' && s.name.trim(); })
      .map(function (s) {
        return {
          name: String(s.name).trim().slice(0, 24),
          color: /^#[0-9a-fA-F]{6}$/.test(String(s.color || '')) ? s.color : '#7c8aa5'
        };
      });
    if (!st.subjects.length) st.subjects = DEFAULT_SUBJECTS.map(function (s) { return { name: s.name, color: s.color }; });

    st.goals = mustArr(raw.goals, '목표')
      .filter(function (g) { return g && typeof g.name === 'string' && g.name.trim() && isValidDateStr(g.date); })
      .map(function (g) {
        return { id: String(g.id || uid()), name: g.name.trim().slice(0, 40), date: g.date };
      });

    st.plans = mustArr(raw.plans, '플랜')
      .filter(function (p) {
        return p && typeof p.title === 'string' && p.title.trim() && isValidDateStr(p.startDate) && isValidDateStr(p.endDate) && p.endDate >= p.startDate;
      })
      .map(function (p) {
        var startAmount = isFinite(Number(p.startAmount)) ? Math.max(0, Math.round(Number(p.startAmount))) : 0;
        var endAmount = isFinite(Number(p.endAmount)) ? Math.round(Number(p.endAmount)) : startAmount;
        if (endAmount < startAmount) endAmount = startAmount;
        var studyDays = Array.isArray(p.studyDays)
          ? p.studyDays.map(Number).filter(function (d) { return d >= 0 && d <= 6; })
          : ALL_DAYS.slice();
        if (!studyDays.length) studyDays = ALL_DAYS.slice();
        return {
          id: String(p.id || uid()),
          subject: String(p.subject || '기타').slice(0, 24),
          title: p.title.trim().slice(0, 80),
          startAmount: startAmount,
          endAmount: endAmount,
          unit: UNITS.indexOf(p.unit) >= 0 ? p.unit : '쪽',
          perUnitMin: isFinite(Number(p.perUnitMin)) && Number(p.perUnitMin) > 0 ? Number(p.perUnitMin) : 1,
          startDate: p.startDate,
          endDate: p.endDate,
          studyDays: studyDays,
          excludeDates: Array.isArray(p.excludeDates) ? p.excludeDates.filter(isValidDateStr) : [],
          totalUnits: Math.max(1, Math.round(Number(p.totalUnits) || (endAmount - startAmount + 1))),
          createdAt: p.createdAt || null
        };
      });

    st.tasks = mustArr(raw.tasks, '할 일')
      .filter(function (t) { return t && typeof t.title === 'string' && t.title.trim() && isValidDateStr(t.date); })
      .map(function (t) {
        var done = !!t.done;
        var amount = (t.amount === null || t.amount === undefined || t.amount === '') ? null : Number(t.amount);
        if (amount !== null && !isFinite(amount)) amount = null;
        return {
          id: String(t.id || uid()),
          subject: String(t.subject || '기타').slice(0, 24),
          title: t.title.trim().slice(0, 100),
          amountLabel: String(t.amountLabel || '').slice(0, 40),
          amount: amount,
          unit: t.unit ? String(t.unit).slice(0, 8) : null,
          estMin: Math.max(0, Math.round(Number(t.estMin) || 0)),
          date: t.date,
          done: done,
          doneDate: done ? (isValidDateStr(t.doneDate) ? t.doneDate : t.date) : null,
          planId: t.planId ? String(t.planId) : null,
          createdAt: t.createdAt || null
        };
      });

    st.timetable = mustArr(raw.timetable, '시간표')
      .filter(function (e) {
        return e && typeof e.title === 'string' && e.title.trim()
          && /^\d{2}:\d{2}$/.test(String(e.start || '')) && /^\d{2}:\d{2}$/.test(String(e.end || ''))
          && Number(e.day) >= 0 && Number(e.day) <= 6 && toMinutes(e.end) > toMinutes(e.start);
      })
      .map(function (e) {
        return {
          id: String(e.id || uid()),
          day: Number(e.day),
          start: e.start,
          end: e.end,
          title: e.title.trim().slice(0, 60),
          type: e.type === 'study' ? 'study' : 'fixed',
          subject: e.subject ? String(e.subject).slice(0, 24) : ''
        };
      });

    st.activeGoalId = st.goals.some(function (g) { return g.id === raw.activeGoalId; })
      ? raw.activeGoalId
      : (st.goals[0] ? st.goals[0].id : null);
    st.undo = null;
    return st;
  }

  function serializeState(state) {
    return JSON.stringify({
      app: 'StudyPlan',
      creator: '10802김동윤',
      version: 1,
      exportedAt: new Date().toISOString(),
      state: publicState(state)
    }, null, 2);
  }

  function parseBackupText(text) {
    var parsed;
    try { parsed = JSON.parse(text); }
    catch (e) { return { ok: false, error: 'JSON 문법이 올바르지 않아요.' }; }
    try {
      var src = (parsed && typeof parsed === 'object' && parsed.state && typeof parsed.state === 'object') ? parsed.state : parsed;
      var st = normalizeState(src);
      return { ok: true, state: st };
    } catch (e) {
      return { ok: false, error: e.message || '백업 파일을 읽을 수 없어요.' };
    }
  }

  // 첫 방문 샘플 데이터 (오늘 날짜 기준으로 생성)
  function buildSampleState(today) {
    today = today || todayStr();
    var st = makeEmptyState();
    st.theme = 'dark';
    st.weeklyGoalHours = 22;

    var exam = { id: 'sample-goal-exam', name: '기말고사', date: addDays(today, 14) };
    var vacation = { id: 'sample-goal-vac', name: '겨울방학 시작', date: addDays(today, 4) };
    st.goals = [exam, vacation];
    st.activeGoalId = exam.id;

    var stamp = new Date().toISOString();
    var tasks = [];

    // 1) 수학 플랜 (5일 전 시작 ~ 6일 후 목표, 1~96쪽, 월~토)
    var mathPlan = {
      id: 'sample-plan-math', subject: '수학', title: '쎈 수학 상',
      startAmount: 1, endAmount: 96, unit: '쪽', perUnitMin: 3,
      startDate: addDays(today, -5), endDate: addDays(today, 6),
      studyDays: [0, 1, 2, 3, 4, 5], excludeDates: [],
      totalUnits: 96, createdAt: stamp
    };
    var mathGen = generatePlan(mathPlan);
    var mathTasks = mathGen.ok ? mathGen.tasks.map(function (x) {
      return {
        id: uid(), subject: '수학', title: mathPlan.title,
        amountLabel: x.amountLabel, amount: x.amount, unit: '쪽',
        estMin: x.estMin, date: x.date, done: false, doneDate: null,
        planId: mathPlan.id, createdAt: stamp
      };
    }) : [];
    // 지난 수학 항목 중 마지막 2개는 일부러 미완료 → '밀린 공부' 체험용
    var pastMath = mathTasks.filter(function (t) { return t.date < today; });
    var leaveUndone = pastMath.slice(-2).map(function (t) { return t.id; });
    mathTasks.forEach(function (t) {
      if (t.date < today && leaveUndone.indexOf(t.id) < 0) {
        t.done = true;
        t.doneDate = t.date;
      }
    });
    tasks = tasks.concat(mathTasks);

    // 2) 영어 플랜 (오늘 ~ 10일 후, 1~24강, 월~금)
    var engPlan = {
      id: 'sample-plan-eng', subject: '영어', title: '고등 영문법 3800제',
      startAmount: 1, endAmount: 24, unit: '강', perUnitMin: 25,
      startDate: today, endDate: addDays(today, 10),
      studyDays: [0, 1, 2, 3, 4], excludeDates: [],
      totalUnits: 24, createdAt: stamp
    };
    var engGen = generatePlan(engPlan);
    var engTasks = engGen.ok ? engGen.tasks.map(function (x) {
      return {
        id: uid(), subject: '영어', title: engPlan.title,
        amountLabel: x.amountLabel, amount: x.amount, unit: '강',
        estMin: x.estMin, date: x.date, done: false, doneDate: null,
        planId: engPlan.id, createdAt: stamp
      };
    }) : [];
    tasks = tasks.concat(engTasks);

    // 3) 매일 영단어 (5일 전 ~ 3일 후, 지난 날은 완료 → 연속 공부일 체험용)
    for (var i = -5; i <= 3; i++) {
      var d = addDays(today, i);
      tasks.push({
        id: uid(), subject: '영어', title: '영단어 50개 암기',
        amountLabel: '50개', amount: 50, unit: '개', estMin: 20,
        date: d, done: i < 0, doneDate: i < 0 ? d : null,
        planId: null, createdAt: stamp
      });
    }

    // 4) 오늘 직접 추가한 항목 + 내일 예정 항목
    tasks.push({
      id: uid(), subject: '국어', title: '비문학 3지문 풀기',
      amountLabel: '3지문', amount: 3, unit: '지문', estMin: 35,
      date: today, done: false, doneDate: null, planId: null, createdAt: stamp
    });
    tasks.push({
      id: uid(), subject: '과학', title: '화학Ⅰ 개념 정리',
      amountLabel: '2단원', amount: null, unit: null, estMin: 40,
      date: addDays(today, 1), done: false, doneDate: null, planId: null, createdAt: stamp
    });

    st.plans = [mathPlan, engPlan];
    st.tasks = tasks;

    // 5) 주간 시간표 샘플
    var tt = [];
    var d2;
    for (d2 = 0; d2 < 5; d2++) tt.push({ id: uid(), day: d2, start: '08:30', end: '15:30', title: '학교', type: 'fixed', subject: '' });
    [0, 2, 4].forEach(function (dd) { tt.push({ id: uid(), day: dd, start: '18:00', end: '21:00', title: '학원 (수학)', type: 'fixed', subject: '' }); });
    for (d2 = 0; d2 < 5; d2++) tt.push({ id: uid(), day: d2, start: '16:00', end: '17:30', title: '수학 문제 풀이', type: 'study', subject: '수학' });
    for (d2 = 0; d2 < 5; d2++) tt.push({ id: uid(), day: d2, start: '21:30', end: '22:30', title: '영어 단어·문법', type: 'study', subject: '영어' });
    [1, 3].forEach(function (dd) { tt.push({ id: uid(), day: dd, start: '18:00', end: '20:00', title: '국어 비문학', type: 'study', subject: '국어' }); });
    tt.push({ id: uid(), day: 5, start: '10:00', end: '12:00', title: '수학 주간 복습', type: 'study', subject: '수학' });
    tt.push({ id: uid(), day: 6, start: '14:00', end: '16:00', title: '영어 지문 분석', type: 'study', subject: '영어' });
    st.timetable = tt;

    return st;
  }

  /* ============================================================
     3) 브라우저 앱 (document 가 있을 때만 실행)
     ============================================================ */
  var state = null;
  var ui = {
    tab: 'today',
    range: '7',
    ttDay: 0,
    editingTtId: null,
    gen: { excludeDates: [], preview: null }
  };

  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  function subjectColor(st, name) {
    var list = (st && st.subjects) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].name === name) return list[i].color;
    }
    var str = String(name || '');
    var idx = 0;
    for (var j = 0; j < str.length; j++) idx = (idx * 31 + str.charCodeAt(j)) >>> 0;
    return SUBJECT_PALETTE[idx % SUBJECT_PALETTE.length];
  }

  function findTask(id) {
    for (var i = 0; i < state.tasks.length; i++) {
      if (state.tasks[i].id === id) return state.tasks[i];
    }
    return null;
  }

  function getGoal(id) {
    for (var i = 0; i < state.goals.length; i++) {
      if (state.goals[i].id === id) return state.goals[i];
    }
    return null;
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(publicState(state)));
    } catch (e) { /* 저장소를 쓸 수 없는 환경이면 조용히 무시 */ }
  }

  function loadState() {
    var raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { raw = null; }
    if (raw) {
      try {
        state = normalizeState(JSON.parse(raw));
        return;
      } catch (e) {
        try { localStorage.setItem(STORAGE_KEY + '.corrupt', raw); } catch (e2) {}
      }
    }
    state = buildSampleState(todayStr());
    saveState();
  }

  /* ---------- 테마 ---------- */
  function applyTheme() {
    var theme = state.theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    var btn = $('#themeToggle');
    if (btn) {
      btn.textContent = theme === 'light' ? '🌙' : '☀️';
      btn.setAttribute('aria-label', theme === 'light' ? '다크 테마로 전환' : '라이트 테마로 전환');
      btn.title = theme === 'light' ? '다크 테마로 전환' : '라이트 테마로 전환';
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#f2f4fb' : '#0d1020');
  }

  function toggleTheme() {
    state.theme = state.theme === 'light' ? 'dark' : 'light';
    saveState();
    applyTheme();
  }

  /* ---------- 탭 ---------- */
  function updateTabVisibility() {
    $all('.tab').forEach(function (tb) {
      var on = tb.getAttribute('data-tab') === ui.tab;
      tb.classList.toggle('is-active', on);
      tb.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    ['today', 'planner', 'timetable', 'stats'].forEach(function (name) {
      var v = document.getElementById('view-' + name);
      if (v) v.classList.toggle('is-active', name === ui.tab);
    });
  }

  /* ---------- 공용 렌더 ---------- */
  function renderAll() {
    applyTheme();
    renderGoalBanner();
    renderToday();
    renderPlanList();
    renderTimetable();
    renderStats();
    updateTabVisibility();
  }

  function renderGoalBanner() {
    var el = $('#goalBanner');
    if (!el) return;
    var today = todayStr();
    var goals = state.goals || [];
    var active = null;
    for (var i = 0; i < goals.length; i++) { if (goals[i].id === state.activeGoalId) active = goals[i]; }
    if (!active) active = goals[0] || null;

    var html = '';
    if (active) {
      var info = ddayInfo(active.date, today);
      var sub = info.days > 0
        ? info.days + '일 남았어요'
        : (info.days === 0 ? '바로 오늘이에요!' : Math.abs(info.days) + '일 지났어요');
      html += '<div class="goal-banner tone-' + info.tone + '">'
        + '<div class="goal-main">'
        + '<div class="goal-label">🎯 목표 D-DAY</div>'
        + '<div class="goal-name">' + esc(active.name) + '</div>'
        + '<div class="goal-date">' + fmtDateFull(active.date) + ' · ' + sub + '</div>'
        + '</div>'
        + '<div class="goal-side">'
        + '<div class="goal-dday">' + esc(info.label) + '</div>'
        + '<button type="button" class="btn small ghost" data-action="edit-goal" data-id="' + esc(active.id) + '">✏️ 수정</button>'
        + '</div>'
        + '</div>';
    } else {
      html += '<div class="goal-banner empty">'
        + '<div class="goal-main">'
        + '<div class="goal-label">🎯 목표 D-DAY</div>'
        + '<div class="goal-name">목표를 추가해 보세요</div>'
        + '<div class="goal-date">시험이나 방학 날짜를 넣으면 D-Day를 알려 드려요.</div>'
        + '</div>'
        + '<div class="goal-side"><button type="button" class="btn primary" data-action="add-goal">+ 목표 추가</button></div>'
        + '</div>';
    }

    html += '<div class="goal-chips">';
    goals.forEach(function (g) {
      var di = ddayInfo(g.date, today);
      html += '<button type="button" class="goal-chip' + (active && g.id === active.id ? ' is-active' : '') + '" data-action="select-goal" data-id="' + esc(g.id) + '">'
        + '<span>' + esc(g.name) + '</span><b>' + esc(di.label) + '</b></button>';
    });
    if (active) html += '<button type="button" class="goal-chip add" data-action="add-goal">+ 목표 추가</button>';
    html += '</div>';
    el.innerHTML = html;
  }

  function taskRowHtml(t) {
    var color = subjectColor(state, t.subject);
    var plan = null;
    if (t.planId) {
      for (var i = 0; i < state.plans.length; i++) { if (state.plans[i].id === t.planId) { plan = state.plans[i]; break; } }
    }
    return '<li class="task-item' + (t.done ? ' is-done' : '') + '" data-task-id="' + esc(t.id) + '">'
      + '<button type="button" class="check' + (t.done ? ' checked' : '') + '" role="checkbox" aria-checked="' + (t.done ? 'true' : 'false') + '" aria-label="' + esc(t.title) + ' 완료 체크" data-action="toggle-task" data-id="' + esc(t.id) + '">✓</button>'
      + '<div class="task-main">'
      + '<div class="task-title-row"><span class="subject-chip" style="--c:' + color + '">' + esc(t.subject) + '</span><span class="task-title">' + esc(t.title) + '</span></div>'
      + '<div class="task-meta">'
      + (t.amountLabel ? '<span class="task-pill">' + esc(t.amountLabel) + '</span>' : '')
      + (t.estMin ? '<span class="task-pill">⏱ ' + formatMinutes(t.estMin) + '</span>' : '')
      + (plan ? '<span class="task-pill plan">📘 ' + esc(plan.title) + '</span>' : '')
      + '</div>'
      + '</div>'
      + '<div class="task-actions">'
      + (!t.done ? '<button type="button" class="btn small ghost" data-action="postpone-task" data-id="' + esc(t.id) + '" title="내일로 미루기">+1일 미루기</button>' : '')
      + '<button type="button" class="btn small ghost danger" data-action="delete-task" data-id="' + esc(t.id) + '" aria-label="' + esc(t.title) + ' 삭제" title="삭제">🗑</button>'
      + '</div>'
      + '</li>';
  }

  function renderToday() {
    var today = todayStr();
    var todayTasks = state.tasks.filter(function (t) { return t.date === today; });
    var doneCount = todayTasks.filter(function (t) { return t.done; }).length;
    var overdue = state.tasks.filter(function (t) { return !t.done && t.date < today; });

    var dl = $('#todayDateLabel');
    if (dl) dl.textContent = fmtDateFull(today);

    // 완료율 링
    var pct = todayTasks.length ? Math.round(doneCount / todayTasks.length * 100) : 0;
    var r = 36;
    var c = 2 * Math.PI * r;
    var dash = c * pct / 100;
    var tp = $('#todayProgress');
    if (tp) {
      tp.innerHTML =
        '<div class="progress-ring-wrap">'
        + '<svg class="progress-ring" viewBox="0 0 84 84" aria-hidden="true">'
        + '<circle cx="42" cy="42" r="' + r + '" class="ring-bg"></circle>'
        + '<circle cx="42" cy="42" r="' + r + '" class="ring-fill" stroke-dasharray="' + dash.toFixed(1) + ' ' + c.toFixed(1) + '"></circle>'
        + '</svg>'
        + '<div class="ring-text"><strong>' + pct + '%</strong><span>오늘 달성률</span></div>'
        + '</div>'
        + '<div class="progress-info"><h3>오늘의 완료율</h3><p>'
        + (todayTasks.length
          ? '오늘 할 공부 ' + todayTasks.length + '개 중 <b>' + doneCount + '개</b> 완료했어요.'
          : '오늘 예정된 공부가 없어요. 아래에서 추가해 보세요.')
        + '</p></div>';
    }

    // 연속 공부일
    var streak = calcStreak(state.tasks, today);
    var todayDoneAny = state.tasks.some(function (t) { return t.done && (t.doneDate || t.date) === today; });
    var sc = $('#streakCard');
    if (sc) {
      sc.innerHTML = '<div class="streak-emoji" aria-hidden="true">🔥</div>'
        + '<div><div class="streak-num">' + streak + '일</div><div class="streak-label">연속 공부</div>'
        + '<p class="muted">' + (streak === 0
          ? '오늘 1개 완료하면 연속 기록이 시작돼요!'
          : (todayDoneAny ? '오늘도 기록 달성! 이대로 이어 가요 💪' : '오늘 1개만 체크하면 연속 기록이 이어져요!'))
        + '</p></div>';
    }

    // 요약
    var sum = $('#todaySummary');
    if (sum) {
      sum.innerHTML =
        '<div class="mini-stat"><span class="mini-num">' + todayTasks.length + '</span><span class="mini-label">오늘 예정</span></div>'
        + '<div class="mini-stat good"><span class="mini-num">' + doneCount + '</span><span class="mini-label">완료</span></div>'
        + '<div class="mini-stat ' + (overdue.length ? 'warn' : '') + '"><span class="mini-num">' + overdue.length + '</span><span class="mini-label">밀린 공부</span></div>';
    }

    // 밀린 공부 패널
    var op = $('#overduePanel');
    if (op) {
      if (!overdue.length) {
        op.innerHTML = '';
      } else {
        var items = overdue.slice().sort(function (a, b) {
          if (a.date !== b.date) return a.date < b.date ? -1 : 1;
          return 0;
        }).map(function (t) {
          return '<li><span class="subject-chip" style="--c:' + subjectColor(state, t.subject) + '">' + esc(t.subject) + '</span>'
            + '<span class="od-title">' + esc(t.title) + (t.amountLabel ? ' <small>' + esc(t.amountLabel) + '</small>' : '') + '</span>'
            + '<span class="od-date">' + fmtDateShort(t.date) + ' 예정</span></li>';
        }).join('');
        op.innerHTML = '<div class="overdue-panel">'
          + '<div class="overdue-head"><div class="overdue-icon" aria-hidden="true">⏰</div>'
          + '<div><h3>밀린 공부 ' + overdue.length + '개</h3><p>지난 날짜에 못 끝낸 항목이에요. 남은 날에 골고루 다시 배치해 볼까요?</p></div></div>'
          + '<ul class="overdue-list">' + items + '</ul>'
          + '<div class="overdue-actions">'
          + '<button type="button" class="btn primary" data-action="redistribute">🔁 남은 날에 자동 재분배</button>'
          + '<button type="button" class="btn ghost" data-action="move-overdue-today">오늘로 모두 가져오기</button>'
          + '</div></div>';
      }
    }

    // 되돌리기 바
    var ub = $('#undoBar');
    if (ub) {
      if (state.undo) {
        ub.innerHTML = '<div class="undo-bar"><span>↩️ ' + esc(state.undo.label) + ' 적용됨</span>'
          + '<div><button type="button" class="btn small primary" data-action="undo">되돌리기</button>'
          + '<button type="button" class="btn small ghost" data-action="dismiss-undo">닫기</button></div></div>';
      } else {
        ub.innerHTML = '';
      }
    }

    // 오늘 목록
    var list = $('#todayList');
    if (list) {
      var sorted = todayTasks.slice().sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0); });
      if (!sorted.length) {
        list.innerHTML = '<li class="empty-state">오늘 예정된 공부가 없어요.<br>위에서 직접 추가하거나 <b>자동 분배기</b>로 플랜을 만들어 보세요.</li>';
      } else {
        list.innerHTML = sorted.map(taskRowHtml).join('');
      }
    }
  }

  /* ---------- 플랜 미리보기 / 목록 ---------- */
  function renderPlanPreview() {
    var el = $('#planPreview');
    if (!el) return;
    var pv = ui.gen.preview;
    if (!pv) { el.innerHTML = ''; return; }
    var r = pv.result;
    var rows = r.tasks.map(function (t) {
      return '<tr><td>' + fmtDateShort(t.date) + '</td><td><b>' + esc(t.amountLabel) + '</b></td><td>' + formatMinutes(t.estMin) + '</td></tr>';
    }).join('');
    var avg = Math.round(r.totalUnits / r.tasks.length * 10) / 10;
    el.innerHTML = '<div class="plan-preview">'
      + '<div class="preview-head">'
      + '<div><h3>미리보기 · ' + esc(pv.subject) + ' · ' + esc(pv.title) + '</h3>'
      + '<p class="muted">' + fmtDateShort(pv.spec.startDate) + ' ~ ' + fmtDateShort(pv.spec.endDate)
      + ' · 총 ' + r.totalUnits + pv.spec.unit + ' · 공부 ' + r.tasks.length + '일 · 하루 평균 ' + avg + pv.spec.unit + '</p></div>'
      + '<div class="preview-actions">'
      + '<button type="button" class="btn primary" data-action="confirm-plan">➕ 플래너에 추가</button>'
      + '<button type="button" class="btn ghost" data-action="cancel-plan">취소</button>'
      + '</div></div>'
      + '<div class="preview-table-wrap"><table class="preview-table"><thead><tr><th>날짜</th><th>분량</th><th>예상 시간</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      + '</div>';
  }

  function renderExcludeChips() {
    var el = $('#planExcludeList');
    if (!el) return;
    el.innerHTML = ui.gen.excludeDates.map(function (d) {
      return '<span class="date-chip">' + fmtDateShort(d) + '<button type="button" data-action="remove-exclude" data-date="' + d + '" aria-label="' + fmtDateShort(d) + ' 제외 해제">✕</button></span>';
    }).join('');
  }

  function renderPlanList() {
    var el = $('#planList');
    if (!el) return;
    var plans = state.plans || [];
    var html = '<div class="card"><div class="card-head"><h2>진행 중인 플랜</h2><span class="muted">' + plans.length + '개</span></div>';
    if (!plans.length) {
      html += '<p class="empty-state">아직 만든 플랜이 없어요.<br>위에서 교재와 기간을 넣어 자동으로 분배해 보세요!</p>';
    } else {
      html += '<div class="plan-cards">';
      plans.forEach(function (p) {
        var prog = computePlanProgress(p, state.tasks);
        var di = ddayInfo(p.endDate);
        var color = subjectColor(state, p.subject);
        html += '<div class="plan-card">'
          + '<div class="plan-head"><span class="subject-chip" style="--c:' + color + '">' + esc(p.subject) + '</span>'
          + '<h3>' + esc(p.title) + '</h3>'
          + '<span class="plan-dday tone-' + di.tone + '">' + esc(di.label) + '</span></div>'
          + '<div class="progress"><div class="progress-fill" style="width:' + prog.percent + '%"></div></div>'
          + '<div class="plan-stats">'
          + '<span>완료 <b>' + prog.done + p.unit + '</b> / ' + prog.total + p.unit + '</span>'
          + '<span>남은 <b>' + prog.remaining + p.unit + '</b></span>'
          + '<span>달성률 <b>' + prog.percent + '%</b></span>'
          + '</div>'
          + '<div class="plan-meta">' + fmtDateShort(p.startDate) + ' ~ ' + fmtDateShort(p.endDate) + ' · 주 ' + p.studyDays.length + '일 공부 · 1' + p.unit + '당 약 ' + p.perUnitMin + '분</div>'
          + '<div class="plan-actions">'
          + '<button type="button" class="btn small" data-action="plan-redistribute" data-id="' + esc(p.id) + '">🔁 남은 항목 재분배</button>'
          + '<button type="button" class="btn small ghost" data-action="edit-plan" data-id="' + esc(p.id) + '">✏️ 수정</button>'
          + '<button type="button" class="btn small ghost danger" data-action="delete-plan" data-id="' + esc(p.id) + '">🗑 삭제</button>'
          + '</div>'
          + '</div>';
      });
      html += '</div>';
    }
    html += '</div>';
    el.innerHTML = html;
  }

  /* ---------- 주간 시간표 ---------- */
  function renderTimetable() {
    var today = todayStr();
    var todayIdx = weekdayIdx(today);
    var s = calcTimetableSummary(state.timetable, state.weeklyGoalHours);

    var sumEl = $('#ttSummary');
    if (sumEl) {
      var maxMin = 60;
      s.perDay.forEach(function (d) { if (d.studyMin > maxMin) maxMin = d.studyMin; });
      var bars = s.perDay.map(function (d) {
        var h = Math.round(d.studyMin / 60 * 10) / 10;
        return '<div class="tt-mini"><span class="tt-mini-label">' + d.label + '</span>'
          + '<div class="tt-mini-bar"><div class="tt-mini-fill" style="height:' + Math.round(d.studyMin / maxMin * 100) + '%"></div></div>'
          + '<span class="tt-mini-val">' + (d.studyMin ? h + 'h' : '-') + '</span></div>';
      }).join('');
      var goalHours = Math.round(s.goalMin / 60 * 10) / 10;
      sumEl.innerHTML = '<div class="tt-sum-top">'
        + '<div><h2>주간 공부 시간</h2><p class="muted">공부 블록 <b>' + formatMinutes(s.totalStudyMin) + '</b> · 고정 일정 ' + formatMinutes(s.totalFixedMin) + '</p></div>'
        + '<label class="goal-hours-field"><span>주간 목표 시간</span><input id="ttGoalHours" type="number" min="1" max="100" step="1" value="' + esc(String(state.weeklyGoalHours)) + '" aria-label="주간 목표 시간(시간)"><span>시간</span></label>'
        + '</div>'
        + '<div class="progress-row"><div class="progress"><div class="progress-fill" style="width:' + s.percent + '%"></div></div><span class="progress-pct">' + s.percent + '%</span></div>'
        + '<p class="muted small">주간 목표 ' + goalHours + '시간 중 ' + formatHours(s.totalStudyMin) + ' 예정</p>'
        + '<div class="tt-mini-chart">' + bars + '</div>';
    }

    var grid = $('#ttGrid');
    if (grid) {
      grid.innerHTML = WEEKDAYS.map(function (label, day) {
        var blocks = state.timetable.filter(function (e) { return Number(e.day) === day; })
          .sort(function (a, b) { return toMinutes(a.start) - toMinutes(b.start); });
        var dayStudy = blocks.reduce(function (acc, e) {
          return acc + (e.type === 'study' ? Math.max(0, toMinutes(e.end) - toMinutes(e.start)) : 0);
        }, 0);
        var body = blocks.length ? blocks.map(function (e) {
          var dur = Math.max(0, toMinutes(e.end) - toMinutes(e.start));
          var color = e.type === 'study' ? subjectColor(state, e.subject || '기타') : '#7c8aa5';
          return '<div class="tt-block ' + e.type + '" style="--c:' + color + '">'
            + '<div class="tt-time">' + esc(e.start) + ' – ' + esc(e.end) + '<span class="tt-dur">' + formatMinutes(dur) + '</span></div>'
            + '<div class="tt-title">' + (e.type === 'study' ? '📖 ' : '🏫 ') + esc(e.title) + '</div>'
            + (e.type === 'study' && e.subject ? '<span class="subject-chip" style="--c:' + color + '">' + esc(e.subject) + '</span>' : '')
            + '<div class="tt-actions">'
            + '<button type="button" class="icon-btn" data-action="edit-tt" data-id="' + esc(e.id) + '" aria-label="' + esc(e.title) + ' 수정" title="수정">✏️</button>'
            + '<button type="button" class="icon-btn" data-action="delete-tt" data-id="' + esc(e.id) + '" aria-label="' + esc(e.title) + ' 삭제" title="삭제">🗑</button>'
            + '</div></div>';
        }).join('') : '<div class="tt-empty">비어 있음</div>';

        return '<div class="tt-col' + (day === ui.ttDay ? ' is-active' : '') + '" data-day="' + day + '">'
          + '<div class="tt-col-head"><div class="tt-day-name">' + label + '요일' + (day === todayIdx ? ' <span class="today-dot">오늘</span>' : '') + '</div>'
          + '<div class="tt-day-sum">' + (dayStudy ? formatHours(dayStudy) : '0시간') + '</div></div>'
          + '<div class="tt-col-body">' + body + '</div></div>';
      }).join('');
    }

    var tabs = $('#ttDayTabs');
    if (tabs) {
      tabs.innerHTML = WEEKDAYS.map(function (label, day) {
        return '<button type="button" class="tt-day-tab' + (day === ui.ttDay ? ' is-active' : '') + '" role="tab" aria-selected="' + (day === ui.ttDay ? 'true' : 'false') + '" data-action="tt-day" data-day="' + day + '">' + label + (day === todayIdx ? '<i></i>' : '') + '</button>';
      }).join('');
    }
  }

  /* ---------- 통계 ---------- */
  function renderStats() {
    var today = todayStr();
    var doneTasks = state.tasks.filter(function (t) { return t.done; });
    var doneTotal = doneTasks.length;
    var doneMinutes = doneTasks.reduce(function (a, t) { return a + (Number(t.estMin) || 0); }, 0);
    var streak = calcStreak(state.tasks, today);
    var best = bestSubject(state.tasks, today);

    var cards = $('#statCards');
    if (cards) {
      cards.innerHTML =
        '<div class="stat-card"><div class="stat-icon" aria-hidden="true">🔥</div><div class="stat-num">' + streak + '일</div><div class="stat-label">연속 공부일</div></div>'
        + '<div class="stat-card"><div class="stat-icon" aria-hidden="true">✅</div><div class="stat-num">' + doneTotal + '개</div><div class="stat-label">총 완료 항목</div></div>'
        + '<div class="stat-card"><div class="stat-icon" aria-hidden="true">⏱</div><div class="stat-num">' + (doneMinutes >= 60 ? formatHours(doneMinutes) : doneMinutes + '분') + '</div><div class="stat-label">누적 공부 시간 (' + formatMinutes(doneMinutes) + ')</div></div>'
        + '<div class="stat-card"><div class="stat-icon" aria-hidden="true">🏆</div><div class="stat-num">' + (best ? esc(best.subject) : '-') + '</div><div class="stat-label">' + (best ? '가장 잘 지킨 과목 · 달성률 ' + best.rate + '%' : '가장 잘 지킨 과목 · 아직 기록 없음') + '</div></div>';
    }

    $all('#rangeToggle .seg-btn').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-range') === ui.range);
    });

    var rd = getRangeDates(ui.range, today);
    var st = computeStats(state.tasks, rd.start, rd.end, today);

    var dailyEl = $('#statsDaily');
    if (dailyEl) {
      var bars = st.days.map(function (d) {
        var heightPct = d.scheduled > 0 ? Math.round(d.done / d.scheduled * 100) : 0;
        var title = fmtDateShort(d.date) + ' · ' + d.done + '/' + d.scheduled + ' 완료' + (d.scheduled ? ' (' + Math.round(d.done / d.scheduled * 100) + '%)' : '');
        var label = ui.range === '14' ? String(strToDate(d.date).getDate()) : WEEKDAYS[weekdayIdx(d.date)];
        return '<div class="bar-col' + (d.isFuture ? ' future' : '') + (d.isToday ? ' today' : '') + '" title="' + esc(title) + '">'
          + '<div class="bar-value">' + (d.scheduled ? d.done + '/' + d.scheduled : '') + '</div>'
          + '<div class="bar-track"><div class="bar-fill" style="height:' + heightPct + '%"></div></div>'
          + '<div class="bar-label">' + label + (d.isToday ? '·오늘' : '') + '</div>'
          + '</div>';
      }).join('');
      dailyEl.innerHTML = '<div class="stats-range-head"><h3>📅 기간 달성률</h3>'
        + '<span class="muted">' + fmtDateShort(st.startDate) + ' ~ ' + fmtDateShort(st.endDate)
        + ' · 완료 ' + st.totals.done + '개 · ' + formatMinutes(st.totals.minutes) + ' · <b>' + st.totals.rate + '%</b></span></div>'
        + '<div class="bar-chart">' + bars + '</div>';
    }

    var subjEl = $('#statsSubjects');
    if (subjEl) {
      if (!st.subjects.length) {
        subjEl.innerHTML = '<div class="stats-subj"><h3>📚 과목별 달성률</h3><p class="empty-state">이 기간에 예정된 공부가 없어요.</p></div>';
      } else {
        subjEl.innerHTML = '<div class="stats-subj"><h3>📚 과목별 달성률</h3>' + st.subjects.map(function (s) {
          var color = subjectColor(state, s.subject);
          return '<div class="subj-row">'
            + '<div class="subj-top"><span class="subject-chip" style="--c:' + color + '">' + esc(s.subject) + '</span>'
            + '<span class="subj-nums">완료 ' + s.done + ' / 대상 ' + s.rateBase + ' · ' + formatMinutes(s.minutes) + '</span>'
            + '<span class="subj-rate">' + s.rate + '%</span></div>'
            + '<div class="progress"><div class="progress-fill" style="width:' + s.rate + '%;background:' + color + '"></div></div>'
            + '</div>';
        }).join('') + '</div>';
      }
    }
  }

  /* ---------- 모달 / 토스트 ---------- */
  function openModal(opts) {
    closeModal();
    var rootEl = $('#modalRoot');
    if (!rootEl) return null;
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    var actionsHtml = (opts.actions || []).map(function (a, i) {
      return '<button type="button" class="btn ' + (a.kind || 'ghost') + '" data-modal-action="' + i + '">' + esc(a.label) + '</button>';
    }).join('');
    overlay.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-label="' + esc(opts.title) + '">'
      + '<div class="modal-head"><h3>' + esc(opts.title) + '</h3><button type="button" class="icon-btn modal-x" data-action="modal-close" aria-label="닫기">✕</button></div>'
      + '<div class="modal-body">' + (opts.bodyHtml || '') + '</div>'
      + '<div class="modal-actions">' + actionsHtml + '</div></div>';
    rootEl.appendChild(overlay);
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) closeModal();
    });
    Array.prototype.forEach.call(overlay.querySelectorAll('[data-modal-action]'), function (btn) {
      var idx = Number(btn.getAttribute('data-modal-action'));
      btn.addEventListener('click', function () {
        var a = (opts.actions || [])[idx];
        if (a && a.onClick) a.onClick();
      });
    });
    document.body.classList.add('modal-open');
    return overlay;
  }

  function closeModal() {
    var rootEl = $('#modalRoot');
    if (rootEl) rootEl.innerHTML = '';
    document.body.classList.remove('modal-open');
  }

  function showToast(msg) {
    var rootEl = $('#toastRoot');
    if (!rootEl) return;
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    rootEl.appendChild(t);
    setTimeout(function () { t.classList.add('out'); }, 2600);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 3100);
  }

  /* ---------- 목표 ---------- */
  function openGoalModal(goal) {
    var isEdit = !!goal;
    openModal({
      title: isEdit ? '🎯 목표 수정' : '🎯 목표 추가',
      bodyHtml: '<form id="goalForm" class="modal-form">'
        + '<label class="field"><span>목표 이름</span><input id="goalName" type="text" maxlength="30" placeholder="예: 기말고사, 겨울방학 시작" value="' + (isEdit ? esc(goal.name) : '') + '" autocomplete="off"></label>'
        + '<label class="field"><span>날짜</span><input id="goalDate" type="date" value="' + (isEdit ? goal.date : addDays(todayStr(), 14)) + '"></label>'
        + '</form>',
      actions: [
        isEdit ? { label: '🗑 삭제', kind: 'danger', onClick: function () { deleteGoal(goal.id); closeModal(); } } : null,
        { label: '취소', kind: 'ghost', onClick: closeModal },
        { label: isEdit ? '저장' : '추가', kind: 'primary', onClick: function () { saveGoalFromModal(goal); } }
      ].filter(Boolean)
    });
    var form = $('#goalForm');
    if (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        saveGoalFromModal(goal);
      });
    }
    var input = $('#goalName');
    if (input) { input.focus(); input.select(); }
  }

  function saveGoalFromModal(goal) {
    var nameEl = $('#goalName');
    var dateEl = $('#goalDate');
    if (!nameEl || !dateEl) return;
    var name = nameEl.value.trim();
    var date = dateEl.value;
    if (!name) { showToast('목표 이름을 입력해 주세요.'); nameEl.focus(); return; }
    if (!isValidDateStr(date)) { showToast('날짜를 올바르게 선택해 주세요.'); dateEl.focus(); return; }
    if (goal) {
      goal.name = name;
      goal.date = date;
    } else {
      var g = { id: uid(), name: name, date: date };
      state.goals.push(g);
      state.activeGoalId = g.id;
    }
    saveState();
    closeModal();
    renderAll();
    showToast(goal ? '목표를 수정했어요.' : '목표를 추가했어요.');
  }

  function deleteGoal(id) {
    state.goals = state.goals.filter(function (g) { return g.id !== id; });
    if (state.activeGoalId === id) state.activeGoalId = state.goals[0] ? state.goals[0].id : null;
    saveState();
    renderAll();
    showToast('목표를 삭제했어요.');
  }

  /* ---------- 오늘 할 일 액션 ---------- */
  function toggleTask(id) {
    var t = findTask(id);
    if (!t) return;
    t.done = !t.done;
    t.doneDate = t.done ? todayStr() : null;
    saveState();
    renderAll();
    if (t.done) showToast('잘했어요! 오늘의 공부 1개 완료 🎉');
  }

  function postponeTask(id) {
    var t = findTask(id);
    if (!t) return;
    t.date = addDays(t.date, 1);
    saveState();
    renderAll();
    showToast(fmtDateShort(t.date) + '로 미뤘어요.');
  }

  function deleteTask(id) {
    state.tasks = state.tasks.filter(function (x) { return x.id !== id; });
    saveState();
    renderAll();
    showToast('항목을 삭제했어요.');
  }

  /* ---------- 재분배 ---------- */
  function getFallbackGoalDate() {
    var today = todayStr();
    var future = (state.goals || []).filter(function (g) { return g.date >= today; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    for (var i = 0; i < future.length; i++) {
      if (future[i].id === state.activeGoalId) return future[i].date;
    }
    return future.length ? future[0].date : addDays(today, 6);
  }

  function openRedistributeModal(result, label) {
    var toDates = result.moved.map(function (m) { return m.to; }).sort();
    var rangeText = toDates.length ? fmtMonthDay(toDates[0]) + ' ~ ' + fmtMonthDay(toDates[toDates.length - 1]) : '';
    var listHtml = result.moved.map(function (m) {
      return '<li><span class="subject-chip" style="--c:' + subjectColor(state, m.subject) + '">' + esc(m.subject) + '</span>'
        + '<span class="rd-title">' + esc(m.title) + '</span>'
        + '<span class="rd-move">' + fmtDateShort(m.from) + ' → <b>' + fmtDateShort(m.to) + '</b></span></li>';
    }).join('');
    var skippedHtml = result.skipped.length
      ? '<div class="rd-skipped"><b>⚠️ 재분배하지 못한 항목 ' + result.skipped.length + '개</b><ul>'
        + result.skipped.map(function (s) { return '<li>' + esc(s.title) + ' — ' + esc(s.reason) + '</li>'; }).join('')
        + '</ul></div>'
      : '';
    openModal({
      title: '🔁 ' + label + ' 미리보기',
      bodyHtml: '<p class="rd-summary"><b>' + result.moved.length + '개</b> 항목을 <b>' + esc(rangeText) + '</b> 사이의 가능한 날에 골고루 다시 배치해요.</p>'
        + '<ul class="rd-list">' + listHtml + '</ul>' + skippedHtml,
      actions: [
        { label: '취소', kind: 'ghost', onClick: closeModal },
        { label: '적용하기', kind: 'primary', onClick: function () { applyRedistribution(result, label); closeModal(); } }
      ]
    });
  }

  function applyRedistribution(result, label) {
    state.undo = { label: label, tasks: JSON.parse(JSON.stringify(state.tasks)), createdAt: new Date().toISOString() };
    state.tasks = result.tasks;
    saveState();
    renderAll();
    showToast(label + '을 적용했어요. 필요하면 되돌릴 수 있어요.');
  }

  function startOverdueRedistribute() {
    var result = redistributeOverdue(state.tasks, state.plans, {
      today: todayStr(),
      fallbackGoalDate: getFallbackGoalDate()
    });
    if (!result.moved.length) {
      showToast(result.skipped.length ? '밀린 항목의 목표일이 이미 지나 재분배할 수 없어요.' : '재분배할 밀린 항목이 없어요.');
      return;
    }
    openRedistributeModal(result, '밀린 공부 재분배');
  }

  function moveOverdueToToday() {
    var today = todayStr();
    var overdue = state.tasks.filter(function (t) { return !t.done && t.date < today; });
    if (!overdue.length) return;
    state.undo = { label: '오늘로 가져오기', tasks: JSON.parse(JSON.stringify(state.tasks)), createdAt: new Date().toISOString() };
    overdue.forEach(function (t) { t.date = today; });
    saveState();
    renderAll();
    showToast('밀린 항목 ' + overdue.length + '개를 오늘로 가져왔어요.');
  }

  function undoLast() {
    if (!state.undo) return;
    state.tasks = state.undo.tasks;
    state.undo = null;
    saveState();
    renderAll();
    showToast('되돌렸어요.');
  }

  function startPlanRedistribute(planId) {
    var plan = null;
    for (var i = 0; i < state.plans.length; i++) { if (state.plans[i].id === planId) { plan = state.plans[i]; break; } }
    if (!plan) return;
    var res = redistributePlan(plan, state.tasks, todayStr());
    if (!res.ok) { showToast(res.error || '재분배할 수 없어요.'); return; }
    openRedistributeModal(res, '플랜 재분배');
  }

  function confirmDeletePlan(planId) {
    var p = null;
    for (var i = 0; i < state.plans.length; i++) { if (state.plans[i].id === planId) { p = state.plans[i]; break; } }
    if (!p) return;
    var undone = state.tasks.filter(function (t) { return t.planId === p.id && !t.done; }).length;
    openModal({
      title: '🗑 플랜 삭제',
      bodyHtml: '<p><b>' + esc(p.title) + '</b> 플랜을 삭제할까요?</p>'
        + '<p class="muted">아직 완료하지 않은 항목 ' + undone + '개가 함께 삭제되고, 완료한 기록은 남아요.</p>',
      actions: [
        { label: '취소', kind: 'ghost', onClick: closeModal },
        { label: '삭제', kind: 'danger', onClick: function () {
          state.plans = state.plans.filter(function (x) { return x.id !== p.id; });
          state.tasks = state.tasks.filter(function (t) { return !(t.planId === p.id && !t.done); });
          saveState();
          closeModal();
          renderAll();
          showToast('플랜을 삭제했어요.');
        } }
      ]
    });
  }

  function openPlanEditModal(planId) {
    var p = null;
    for (var i = 0; i < state.plans.length; i++) { if (state.plans[i].id === planId) { p = state.plans[i]; break; } }
    if (!p) return;
    openModal({
      title: '✏️ 플랜 수정',
      bodyHtml: '<div class="modal-form">'
        + '<label class="field"><span>교재 · 인강 이름</span><input id="editPlanTitle" type="text" maxlength="60" value="' + esc(p.title) + '" autocomplete="off"></label>'
        + '<label class="field"><span>목표일</span><input id="editPlanEnd" type="date" value="' + p.endDate + '"></label>'
        + '<p class="muted small">목표일을 바꾼 뒤 <b>남은 항목 재분배</b>를 누르면 남은 분량이 새 목표일까지 다시 배치돼요.</p>'
        + '</div>',
      actions: [
        { label: '취소', kind: 'ghost', onClick: closeModal },
        { label: '저장', kind: 'primary', onClick: function () {
          var titleEl = $('#editPlanTitle');
          var endEl = $('#editPlanEnd');
          if (!titleEl || !endEl) return;
          var title = titleEl.value.trim();
          var end = endEl.value;
          if (!title) { showToast('교재 이름을 입력해 주세요.'); return; }
          if (!isValidDateStr(end)) { showToast('목표일을 올바르게 선택해 주세요.'); return; }
          if (end < p.startDate) { showToast('목표일은 시작일보다 빠를 수 없어요.'); return; }
          p.title = title;
          p.endDate = end;
          state.tasks.forEach(function (t) { if (t.planId === p.id) t.title = title; });
          saveState();
          closeModal();
          renderAll();
          showToast('플랜을 수정했어요. 필요하면 남은 항목 재분배를 눌러 보세요.');
        } }
      ]
    });
  }

  /* ---------- 자동 진도 분배기 ---------- */
  function populateSubjectSelects() {
    var names = state.subjects.map(function (s) { return s.name; });
    var opts = names.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join('');

    var qa = $('#qaSubject');
    if (qa) {
      var keepQa = qa.value;
      qa.innerHTML = opts;
      if (names.indexOf(keepQa) >= 0) qa.value = keepQa;
    }
    var tt = $('#ttSubject');
    if (tt) {
      var keepTt = tt.value;
      tt.innerHTML = opts;
      if (names.indexOf(keepTt) >= 0) tt.value = keepTt;
    }
    var ps = $('#planSubject');
    if (ps) {
      var keepPs = ps.value;
      ps.innerHTML = opts + '<option value="__custom__">직접 입력…</option>';
      if (names.indexOf(keepPs) >= 0 || keepPs === '__custom__') ps.value = keepPs;
    }
  }

  function onPlanSubmit(ev) {
    ev.preventDefault();
    var subjectSel = $('#planSubject').value;
    var subject = subjectSel === '__custom__' ? $('#planSubjectCustom').value.trim() : subjectSel;
    var title = $('#planTitle').value.trim();
    if (!subject) { showToast('과목을 입력해 주세요.'); $('#planSubjectCustom').focus(); return; }
    if (!title) { showToast('교재·인강 이름을 입력해 주세요.'); $('#planTitle').focus(); return; }

    var spec = {
      startAmount: Number($('#planStart').value),
      endAmount: Number($('#planEnd').value),
      unit: $('#planUnit').value,
      perUnitMin: Number($('#planPerMin').value),
      startDate: $('#planStartDate').value,
      endDate: $('#planEndDate').value,
      studyDays: $all('#planDays input:checked').map(function (c) { return Number(c.value); }),
      excludeDates: ui.gen.excludeDates.slice()
    };
    var res = generatePlan(spec);
    if (!res.ok) {
      ui.gen.preview = null;
      renderPlanPreview();
      showToast(res.error);
      return;
    }
    ui.gen.preview = { subject: subject, title: title, spec: spec, result: res };
    renderPlanPreview();
    var pv = $('#planPreview');
    if (pv && pv.scrollIntoView) {
      try { pv.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { pv.scrollIntoView(); }
    }
  }

  function confirmPlanPreview() {
    var pv = ui.gen.preview;
    if (!pv) return;
    var plan = {
      id: uid(),
      subject: pv.subject,
      title: pv.title,
      startAmount: pv.spec.startAmount,
      endAmount: pv.spec.endAmount,
      unit: pv.spec.unit,
      perUnitMin: pv.spec.perUnitMin,
      startDate: pv.spec.startDate,
      endDate: pv.spec.endDate,
      studyDays: pv.spec.studyDays.slice(),
      excludeDates: pv.spec.excludeDates.slice(),
      totalUnits: pv.result.totalUnits,
      createdAt: new Date().toISOString()
    };
    state.plans.push(plan);

    if (!state.subjects.some(function (s) { return s.name === pv.subject; })) {
      var used = state.subjects.map(function (s) { return s.color; });
      var color = SUBJECT_PALETTE.filter(function (c) { return used.indexOf(c) < 0; })[0] || SUBJECT_PALETTE[state.subjects.length % SUBJECT_PALETTE.length];
      state.subjects.push({ name: pv.subject, color: color });
      populateSubjectSelects();
    }

    var today = todayStr();
    pv.result.tasks.forEach(function (t) {
      state.tasks.push({
        id: uid(),
        subject: pv.subject,
        title: pv.title,
        amountLabel: t.amountLabel,
        amount: t.amount,
        unit: pv.spec.unit,
        estMin: t.estMin,
        date: t.date,
        done: false,
        doneDate: null,
        planId: plan.id,
        createdAt: new Date().toISOString()
      });
    });

    var hasToday = pv.result.tasks.some(function (t) { return t.date === today; });
    var dayCount = pv.result.tasks.length;
    ui.gen.preview = null;
    saveState();
    renderPlanPreview();
    renderAll();
    showToast('플랜을 추가했어요 · 총 ' + dayCount + '일' + (hasToday ? ' · 오늘의 공부에 반영됐어요!' : ''));
  }

  function resetPlanForm() {
    var form = $('#planForm');
    if (form) form.reset();
    $('#planStart').value = '1';
    $('#planEnd').value = '60';
    $('#planUnit').value = '쪽';
    $('#planPerMin').value = UNIT_DEFAULT_MIN['쪽'];
    $('#planStartDate').value = todayStr();
    $('#planEndDate').value = addDays(todayStr(), 13);
    $('#planSubjectCustomWrap').classList.add('hidden');
    ui.gen.preview = null;
    ui.gen.excludeDates = [];
    renderExcludeChips();
    renderPlanPreview();
  }

  function onAddExclude() {
    var d = $('#planExcludeDate').value;
    if (!isValidDateStr(d)) { showToast('제외할 날짜를 선택해 주세요.'); return; }
    if (ui.gen.excludeDates.indexOf(d) >= 0) { showToast('이미 제외된 날짜예요.'); return; }
    ui.gen.excludeDates.push(d);
    ui.gen.excludeDates.sort();
    $('#planExcludeDate').value = '';
    renderExcludeChips();
  }

  function removeExclude(d) {
    ui.gen.excludeDates = ui.gen.excludeDates.filter(function (x) { return x !== d; });
    renderExcludeChips();
  }

  /* ---------- 오늘 직접 추가 ---------- */
  function onQuickAdd(ev) {
    ev.preventDefault();
    var subject = $('#qaSubject').value || '기타';
    var title = $('#qaTitle').value.trim();
    var amount = $('#qaAmount').value.trim();
    var minRaw = Number($('#qaMin').value);
    var min = isFinite(minRaw) && minRaw > 0 ? Math.min(600, Math.round(minRaw)) : 30;
    if (!title) { showToast('할 일을 입력해 주세요.'); $('#qaTitle').focus(); return; }
    state.tasks.push({
      id: uid(),
      subject: subject,
      title: title,
      amountLabel: amount,
      amount: null,
      unit: null,
      estMin: min,
      date: todayStr(),
      done: false,
      doneDate: null,
      planId: null,
      createdAt: new Date().toISOString()
    });
    saveState();
    renderAll();
    $('#qaTitle').value = '';
    $('#qaAmount').value = '';
    showToast('오늘 할 공부에 추가했어요.');
  }

  /* ---------- 주간 시간표 폼 ---------- */
  function onTtSubmit(ev) {
    ev.preventDefault();
    var day = Number($('#ttDay').value);
    var start = $('#ttStart').value;
    var end = $('#ttEnd').value;
    var type = $('#ttType').value === 'study' ? 'study' : 'fixed';
    var subject = $('#ttSubject').value || '기타';
    var title = $('#ttTitle').value.trim();

    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) { showToast('시작·종료 시간을 입력해 주세요.'); return; }
    if (toMinutes(end) <= toMinutes(start)) { showToast('종료 시간은 시작 시간보다 늦어야 해요.'); return; }
    if (!title) { showToast('내용을 입력해 주세요.'); $('#ttTitle').focus(); return; }

    if (ui.editingTtId) {
      for (var i = 0; i < state.timetable.length; i++) {
        var e = state.timetable[i];
        if (e.id === ui.editingTtId) {
          e.day = day;
          e.start = start;
          e.end = end;
          e.type = type;
          e.subject = type === 'study' ? subject : '';
          e.title = title;
          break;
        }
      }
      exitTtEdit();
      saveState();
      renderAll();
      showToast('일정을 수정했어요.');
    } else {
      state.timetable.push({
        id: uid(),
        day: day,
        start: start,
        end: end,
        type: type,
        subject: type === 'study' ? subject : '',
        title: title
      });
      saveState();
      renderAll();
      $('#ttTitle').value = '';
      showToast('시간표에 추가했어요.');
    }
  }

  function startEditTt(id) {
    var e = null;
    for (var i = 0; i < state.timetable.length; i++) { if (state.timetable[i].id === id) { e = state.timetable[i]; break; } }
    if (!e) return;
    ui.editingTtId = id;
    $('#ttDay').value = String(e.day);
    $('#ttStart').value = e.start;
    $('#ttEnd').value = e.end;
    $('#ttType').value = e.type;
    if (e.subject) $('#ttSubject').value = e.subject;
    $('#ttTitle').value = e.title;
    $('#ttSubmitBtn').textContent = '💾 수정 저장';
    $('#ttCancelEdit').classList.remove('hidden');
    ui.ttDay = Number(e.day);
    renderTimetable();
    var form = $('#ttForm');
    if (form && form.scrollIntoView) {
      try { form.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { form.scrollIntoView(); }
    }
  }

  function exitTtEdit() {
    ui.editingTtId = null;
    var btn = $('#ttSubmitBtn');
    if (btn) btn.textContent = '➕ 일정 추가';
    var cancel = $('#ttCancelEdit');
    if (cancel) cancel.classList.add('hidden');
    var title = $('#ttTitle');
    if (title) title.value = '';
  }

  function deleteTt(id) {
    state.timetable = state.timetable.filter(function (x) { return x.id !== id; });
    if (ui.editingTtId === id) exitTtEdit();
    saveState();
    renderAll();
    showToast('시간표에서 삭제했어요.');
  }

  /* ---------- 백업 / 초기화 ---------- */
  function onExport() {
    var text = serializeState(state);
    var blob = new Blob([text], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'studyplan-backup-' + todayStr() + '.json';
    document.body.appendChild(a);
    a.click();
    if (a.parentNode) a.parentNode.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    showToast('백업 파일을 내려받았어요.');
  }

  function onImportFile(ev) {
    var input = ev.target;
    var file = input.files && input.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var res = parseBackupText(String(reader.result || ''));
      input.value = '';
      if (!res.ok) { showToast('가져올 수 없어요: ' + res.error); return; }
      openModal({
        title: '📥 백업 가져오기',
        bodyHtml: '<p>백업 파일의 데이터로 현재 내용을 바꿀까요?</p>'
          + '<p class="muted">현재 할 일 ' + state.tasks.length + '개 · 플랜 ' + state.plans.length + '개 → 백업 할 일 ' + res.state.tasks.length + '개 · 플랜 ' + res.state.plans.length + '개</p>',
        actions: [
          { label: '취소', kind: 'ghost', onClick: closeModal },
          { label: '가져오기', kind: 'primary', onClick: function () {
            state = res.state;
            saveState();
            closeModal();
            ui.gen.preview = null;
            ui.gen.excludeDates = [];
            renderExcludeChips();
            renderPlanPreview();
            populateSubjectSelects();
            renderAll();
            showToast('백업을 복원했어요.');
          } }
        ]
      });
    };
    reader.onerror = function () { input.value = ''; showToast('파일을 읽지 못했어요.'); };
    reader.readAsText(file);
  }

  function openResetModal() {
    openModal({
      title: '🧹 전체 데이터 초기화',
      bodyHtml: '<p>저장된 공부 계획을 모두 지우거나 샘플 데이터로 되돌릴 수 있어요.</p>'
        + '<p class="muted">이 작업은 되돌릴 수 없어요. 필요하면 먼저 <b>JSON 백업 내보내기</b>로 백업해 두세요.</p>',
      actions: [
        { label: '취소', kind: 'ghost', onClick: closeModal },
        { label: '샘플 데이터로 되돌리기', kind: 'ghost', onClick: function () {
          var th = state.theme;
          state = buildSampleState(todayStr());
          state.theme = th;
          saveState();
          closeModal();
          ui.gen.preview = null;
          ui.gen.excludeDates = [];
          renderExcludeChips();
          renderPlanPreview();
          populateSubjectSelects();
          renderAll();
          showToast('샘플 데이터로 되돌렸어요.');
        } },
        { label: '완전히 비우기', kind: 'danger', onClick: function () {
          var th = state.theme;
          state = makeEmptyState();
          state.theme = th;
          saveState();
          closeModal();
          ui.gen.preview = null;
          ui.gen.excludeDates = [];
          renderExcludeChips();
          renderPlanPreview();
          populateSubjectSelects();
          renderAll();
          showToast('모든 데이터를 초기화했어요.');
        } }
      ]
    });
  }

  /* ---------- 인쇄용 주간 계획표 ---------- */
  function buildPrintSheet() {
    var today = todayStr();
    var mon = addDays(today, -weekdayIdx(today));
    var dates = dateRange(mon, addDays(mon, 6));
    var s = calcTimetableSummary(state.timetable, state.weeklyGoalHours);

    var goalsHtml = (state.goals || []).map(function (g) {
      return '<span class="ps-goal">' + esc(g.name) + ' <b>' + esc(ddayInfo(g.date, today).label) + '</b> (' + fmtDateFull(g.date) + ')</span>';
    }).join(' · ') || '목표 없음';

    var ttCols = WEEKDAYS.map(function (label, day) {
      var blocks = state.timetable.filter(function (e) { return Number(e.day) === day; })
        .sort(function (a, b) { return toMinutes(a.start) - toMinutes(b.start); });
      var items = blocks.map(function (e) {
        return '<div class="ps-block ' + e.type + '">' + esc(e.start) + '–' + esc(e.end) + ' '
          + (e.type === 'study' ? '📖 ' : '🏫 ') + esc(e.title) + (e.subject ? ' (' + esc(e.subject) + ')' : '') + '</div>';
      }).join('') || '<div class="ps-empty">-</div>';
      return '<td><div class="ps-day-head">' + label + '</div>' + items + '</td>';
    }).join('');

    var taskCols = dates.map(function (d) {
      var ts = state.tasks.filter(function (t) { return t.date === d; })
        .sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0); });
      var items = ts.map(function (t) {
        return '<div class="ps-task"><span class="ps-box">' + (t.done ? '☑' : '☐') + '</span>'
          + esc(t.subject) + ' · ' + esc(t.title)
          + (t.amountLabel ? ' (' + esc(t.amountLabel) + ')' : '')
          + (t.estMin ? ' <span class="ps-min">' + formatMinutes(t.estMin) + '</span>' : '') + '</div>';
      }).join('') || '<div class="ps-empty">-</div>';
      return '<div class="ps-day-col"><div class="ps-day-title">' + fmtDateShort(d) + (d === today ? ' · 오늘' : '') + '</div>' + items + '</div>';
    }).join('');

    var sheet = $('#printSheet');
    if (sheet) {
      sheet.innerHTML = '<div class="ps-head"><div><h1>StudyPlan 주간 계획표</h1><p>' + fmtDateFull(mon) + ' ~ ' + fmtDateFull(addDays(mon, 6)) + '</p></div>'
        + '<div class="ps-credit">제작 10802김동윤</div></div>'
        + '<div class="ps-goals">🎯 ' + goalsHtml + '</div>'
        + '<div class="ps-summary">주간 공부 블록 <b>' + formatMinutes(s.totalStudyMin) + '</b> / 목표 ' + state.weeklyGoalHours + '시간 (' + s.percent + '%) · 고정 일정 ' + formatMinutes(s.totalFixedMin) + '</div>'
        + '<h2>주간 시간표</h2><table class="ps-tt"><tr>' + ttCols + '</tr></table>'
        + '<h2>이번 주 공부 계획</h2><div class="ps-week">' + taskCols + '</div>'
        + '<div class="ps-foot">StudyPlan — 고등학생 공부 계획 플래너 · 제작자 10802김동윤</div>';
    }
  }

  function doPrint() {
    buildPrintSheet();
    window.print();
  }

  /* ---------- 이벤트 ---------- */
  function onDocumentClick(ev) {
    var el = ev.target;
    if (!el || !el.closest) return;
    var btn = el.closest('[data-action]');
    if (!btn) return;
    var action = btn.getAttribute('data-action');
    var id = btn.getAttribute('data-id');

    switch (action) {
      case 'add-goal': openGoalModal(null); break;
      case 'edit-goal': { var g = getGoal(id); if (g) openGoalModal(g); break; }
      case 'select-goal': state.activeGoalId = id; saveState(); renderAll(); break;
      case 'toggle-task': toggleTask(id); break;
      case 'postpone-task': postponeTask(id); break;
      case 'delete-task': deleteTask(id); break;
      case 'redistribute': startOverdueRedistribute(); break;
      case 'move-overdue-today': moveOverdueToToday(); break;
      case 'undo': undoLast(); break;
      case 'dismiss-undo': state.undo = null; saveState(); renderToday(); break;
      case 'confirm-plan': confirmPlanPreview(); break;
      case 'cancel-plan': ui.gen.preview = null; renderPlanPreview(); break;
      case 'plan-redistribute': startPlanRedistribute(id); break;
      case 'edit-plan': openPlanEditModal(id); break;
      case 'delete-plan': confirmDeletePlan(id); break;
      case 'set-range': ui.range = btn.getAttribute('data-range'); renderStats(); break;
      case 'tt-day': ui.ttDay = Number(btn.getAttribute('data-day')); renderTimetable(); break;
      case 'edit-tt': startEditTt(id); break;
      case 'delete-tt': deleteTt(id); break;
      case 'remove-exclude': removeExclude(btn.getAttribute('data-date')); break;
      case 'modal-close': closeModal(); break;
      default: break;
    }
  }

  function bindEvents() {
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeModal();
    });

    $all('.tab').forEach(function (tb) {
      tb.addEventListener('click', function () {
        ui.tab = tb.getAttribute('data-tab');
        updateTabVisibility();
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
      });
    });

    var themeBtn = $('#themeToggle');
    if (themeBtn) themeBtn.addEventListener('click', toggleTheme);

    var printBtn = $('#printBtn');
    if (printBtn) printBtn.addEventListener('click', doPrint);

    var quickForm = $('#quickAddForm');
    if (quickForm) quickForm.addEventListener('submit', onQuickAdd);

    var planForm = $('#planForm');
    if (planForm) planForm.addEventListener('submit', onPlanSubmit);

    var planReset = $('#planFormReset');
    if (planReset) planReset.addEventListener('click', resetPlanForm);

    var planSubject = $('#planSubject');
    if (planSubject) {
      planSubject.addEventListener('change', function () {
        var wrap = $('#planSubjectCustomWrap');
        if (wrap) wrap.classList.toggle('hidden', planSubject.value !== '__custom__');
      });
    }

    var planUnit = $('#planUnit');
    if (planUnit) {
      planUnit.addEventListener('change', function () {
        var def = UNIT_DEFAULT_MIN[planUnit.value] || 3;
        var perMin = $('#planPerMin');
        if (perMin) perMin.value = def;
      });
    }

    var exAdd = $('#planExcludeAdd');
    if (exAdd) exAdd.addEventListener('click', onAddExclude);

    var ttForm = $('#ttForm');
    if (ttForm) ttForm.addEventListener('submit', onTtSubmit);

    var ttCancel = $('#ttCancelEdit');
    if (ttCancel) ttCancel.addEventListener('click', exitTtEdit);

    var exportBtn = $('#exportBtn');
    if (exportBtn) exportBtn.addEventListener('click', onExport);

    var importBtn = $('#importBtn');
    if (importBtn) {
      importBtn.addEventListener('click', function () {
        var f = $('#importFile');
        if (f) f.click();
      });
    }

    var importFile = $('#importFile');
    if (importFile) importFile.addEventListener('change', onImportFile);

    var resetBtn = $('#resetBtn');
    if (resetBtn) resetBtn.addEventListener('click', openResetModal);

    document.addEventListener('change', function (ev) {
      if (ev.target && ev.target.id === 'ttGoalHours') {
        var v = Number(ev.target.value);
        if (isFinite(v) && v > 0) {
          state.weeklyGoalHours = Math.min(168, Math.max(1, Math.round(v)));
          saveState();
          renderTimetable();
        }
      }
    });
  }

  function setDefaultFormDates() {
    var today = todayStr();
    var s = $('#planStartDate');
    var e = $('#planEndDate');
    if (s && !s.value) s.value = today;
    if (e && !e.value) e.value = addDays(today, 13);
    ui.ttDay = weekdayIdx(today);
    var ttDay = $('#ttDay');
    if (ttDay) ttDay.value = String(ui.ttDay);
  }

  function init() {
    loadState();
    ui.ttDay = weekdayIdx(todayStr());
    applyTheme();
    populateSubjectSelects();
    setDefaultFormDates();
    renderExcludeChips();
    bindEvents();
    renderAll();
    try {
      console.info('%cStudyPlan %c고등학생 공부 계획 플래너 · 제작자 10802김동윤', 'font-weight:800;color:#7c5cff;font-size:13px', 'color:#8f99b8;font-size:12px');
    } catch (e) {}
  }

  /* ---------- 테스트/외부 공개 API ---------- */
  root.StudyPlan = {
    STORAGE_KEY: STORAGE_KEY,
    WEEKDAYS: WEEKDAYS,
    UNITS: UNITS,
    ALL_DAYS: ALL_DAYS,
    pad2: pad2,
    dateToStr: dateToStr,
    strToDate: strToDate,
    isValidDateStr: isValidDateStr,
    todayStr: todayStr,
    addDays: addDays,
    diffDays: diffDays,
    weekdayIdx: weekdayIdx,
    dateRange: dateRange,
    fmtDateFull: fmtDateFull,
    fmtDateShort: fmtDateShort,
    fmtMonthDay: fmtMonthDay,
    ddayInfo: ddayInfo,
    formatMinutes: formatMinutes,
    formatHours: formatHours,
    amountRangeLabel: amountRangeLabel,
    toMinutes: toMinutes,
    escapeHtml: esc,
    generatePlan: generatePlan,
    redistributeOverdue: redistributeOverdue,
    redistributePlan: redistributePlan,
    calcStreak: calcStreak,
    computePlanProgress: computePlanProgress,
    computeStats: computeStats,
    bestSubject: bestSubject,
    calcTimetableSummary: calcTimetableSummary,
    getRangeDates: getRangeDates,
    makeEmptyState: makeEmptyState,
    publicState: publicState,
    normalizeState: normalizeState,
    serializeState: serializeState,
    parseBackupText: parseBackupText,
    buildSampleState: buildSampleState
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
