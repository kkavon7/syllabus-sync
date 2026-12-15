/*
 * Syllabus Sync — page logic. Plain JS, no build step, no network calls.
 * State lives in one object, saved to this browser's localStorage.
 */
(function () {
  'use strict';

  var P = window.SyllabusParser, ICS = window.SyllabusICS, SAMPLES = window.SYLLABUS_SAMPLES;
  var KEY = 'syllabus-sync-v1';
  var COLORS = ['#2563eb', '#c026d3', '#059669', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#4d7c0f'];
  var TYPES = ['exam', 'quiz', 'paper', 'project', 'presentation', 'assignment', 'reading', 'topic', 'break'];
  var TYPE_LABEL = { exam: 'Exam', quiz: 'Quiz', paper: 'Paper', project: 'Project', presentation: 'Presentation', assignment: 'Assignment', reading: 'Reading', topic: 'Class topic', break: 'No class / break' };
  var GRADED = ['exam', 'quiz', 'paper', 'project', 'presentation', 'assignment'];
  var MAJOR = ['exam', 'paper', 'project', 'presentation'];
  var DAYS = [['MO', 'M'], ['TU', 'Tu'], ['WE', 'W'], ['TH', 'Th'], ['FR', 'F'], ['SA', 'Sa'], ['SU', 'Su']];
  var DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

  // ---------- helpers ----------
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid() { return Math.random().toString(36).slice(2, 10); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  var addDays = P.addDays, mondayOf = P.mondayOf, toDate = P.toDate;
  function daysBetween(a, b) { return Math.round((toDate(b) - toDate(a)) / 86400000); }
  function dowCode(iso) { return DOW[toDate(iso).getDay()]; }
  function fmtDate(iso, opts) {
    if (!iso) return 'No date';
    return toDate(iso).toLocaleDateString(undefined, opts || { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function fmtShort(iso) { return iso ? toDate(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''; }
  function fmtTime(hm) {
    if (!hm) return '';
    var h = +hm.slice(0, 2), m = hm.slice(3, 5);
    return ((h + 11) % 12 + 1) + (m === '00' ? '' : ':' + m) + (h < 12 ? ' am' : ' pm');
  }
  function addMinutes(hm, n) {
    var t = +hm.slice(0, 2) * 60 + +hm.slice(3, 5) + n;
    if (t >= 24 * 60 || t < 0) return null;
    return pad(Math.floor(t / 60)) + ':' + pad(t % 60);
  }
  function round1(n) { return Math.round(n * 10) / 10; }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : null; }
  function sum(arr, f) { return arr.reduce(function (a, x) { return a + (f ? f(x) : x); }, 0); }

  // ---------- state ----------
  function blankState() {
    return {
      v: 1,
      term: { start: '', end: '', auto: true },
      breaks: [],
      classes: [],
      items: [],
      settings: {
        alerts: { week: true, day: true, morning: false },
        study: { on: true, sessions: 4, time: '19:00', minutes: 60 },
        startBy: true, meetings: true, office: false
      },
      ui: { tab: 'setup', filterClass: 'all', flaggedOnly: false, guideClass: 'all', standClass: '' },
      quiz: { classId: '', current: '', target: 'B', hours: '' },
      study: {},
      compare: ''
    };
  }
  function newClass(name) {
    return {
      id: uid(), name: name || '', color: COLORS[0], text: '', meetings: [], components: [],
      policies: { absAllowed: null, absUsed: 0, latePerDay: null, lateNote: '', sources: [] },
      cutoffs: { A: 90, B: 80, C: 70 }, studyLink: '', summary: '', notes: []
    };
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var s = JSON.parse(raw), b = blankState();
        s.settings = Object.assign(b.settings, s.settings || {});
        s.ui = Object.assign(b.ui, s.ui || {});
        s.quiz = Object.assign(b.quiz, s.quiz || {});
        s.term = Object.assign(b.term, s.term || {});
        if (!s.study || typeof s.study !== 'object') s.study = {};
        ['breaks', 'classes', 'items'].forEach(function (k) { if (!Array.isArray(s[k])) s[k] = []; });
        return s;
      }
    } catch (e) { /* storage blocked or corrupt: start fresh */ }
    return blankState();
  }
  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* private mode: work without saving */ }
    }, 150);
  }

  var state = load();
  if (!state.classes.length) state.classes.push(newClass(''));

  function cls(id) { return state.classes.find(function (c) { return c.id === id; }); }
  function className(id) { var c = cls(id); return c ? (c.name || 'Untitled class') : 'Unknown'; }
  function classColor(id) { var c = cls(id); return c ? c.color : '#888'; }
  function nextColor() {
    var used = state.classes.map(function (c) { return c.color; });
    return COLORS.find(function (c) { return used.indexOf(c) === -1; }) || COLORS[state.classes.length % COLORS.length];
  }

  // ---------- derived data ----------
  // Days off. Breaks with a classId only apply to that class.
  function breakDays(classId) {
    var set = {};
    state.breaks.forEach(function (b) {
      if (!b.start) return;
      if (b.classId && classId !== undefined && b.classId !== classId) return;
      if (b.classId && classId === undefined) return;
      var end = b.end && b.end >= b.start ? b.end : b.start;
      for (var d = b.start, n = 0; d <= end && n < 60; d = addDays(d, 1), n++) set[d] = b.label || 'Break';
    });
    return set;
  }
  function liveItems() {
    return state.items.filter(function (i) { return i.include && i.date && cls(i.classId); });
  }
  function gradedItems() { return liveItems().filter(function (i) { return GRADED.indexOf(i.type) > -1; }); }
  function analysisRange() {
    var dates = state.items.filter(function (i) { return i.date; }).map(function (i) { return i.date; }).sort();
    var start = state.term.start || dates[0], end = dates[dates.length - 1] || state.term.end;
    if (state.term.end && (!end || state.term.end > end)) end = state.term.end;
    return { start: start, end: end };
  }

  function planStudyBlocks() {
    var s = state.settings.study;
    if (!s.on) return [];
    var OFFS = { 1: [1], 2: [1, 3], 3: [1, 3, 6], 4: [1, 2, 4, 7], 5: [1, 2, 4, 7, 10], 6: [1, 2, 4, 7, 10, 14] }[s.sessions] || [1, 2, 4, 7];
    var blocked = breakDays(), today = todayISO();
    var exams = liveItems().filter(function (i) { return i.type === 'exam'; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var examDays = {};
    exams.forEach(function (e) { examDays[e.date] = true; });
    var used = {}, out = [];
    exams.forEach(function (ex) {
      var placed = [];
      OFFS.forEach(function (o) {
        var d = addDays(ex.date, -o), tries = 0;
        while ((blocked[d] || examDays[d] || placed.indexOf(d) > -1) && tries < 2) { d = addDays(d, -1); tries++; }
        if (blocked[d] || examDays[d] || placed.indexOf(d) > -1 || d < today) return;
        if (state.term.start && d < addDays(state.term.start, -7)) return;
        var n = used[d] || 0;
        var start = addMinutes(s.time, n * (s.minutes + 15));
        var end = start && addMinutes(start, s.minutes);
        if (!start || !end) return;
        used[d] = n + 1;
        placed.push(d);
        out.push({ id: 'study-' + ex.id + '-' + o, classId: ex.classId, examId: ex.id, date: d, start: start, end: end, exam: ex.title });
      });
      placed.sort();
      out.filter(function (b) { return b.examId === ex.id; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; })
        .forEach(function (b, i, arr) { b.title = 'Study: ' + ex.title + ' (' + (i + 1) + ' of ' + arr.length + ')'; });
    });
    return out;
  }

  function planStartBy() {
    if (!state.settings.startBy) return [];
    var today = todayISO(), blocked = breakDays(), out = [];
    var steps = [['Outline', 14], ['Full draft', 7], ['Final read-through', 2]];
    liveItems().filter(function (i) {
      return (i.type === 'paper' || i.type === 'project') && !/\b(draft|outline|assigned|workshop|peer review|proposal due)\b/i.test(i.title);
    }).forEach(function (it) {
      var from = state.term.start && state.term.start > today ? state.term.start : today;
      var avail = daysBetween(from, it.date);
      if (avail < 3) return;
      var scale = avail < 16 ? avail / 16 : 1;
      var seen = {};
      steps.forEach(function (st) {
        var back = Math.max(1, Math.round(st[1] * scale));
        var d = addDays(it.date, -back), tries = 0;
        while (blocked[d] && tries < 7) { d = addDays(d, -1); tries++; }
        if (seen[d] || d < from) return;
        seen[d] = true;
        out.push({ id: 'start-' + it.id + '-' + st[1], classId: it.classId, itemId: it.id, date: d, step: st[0], title: st[0] + ': ' + it.title });
      });
    });
    return out;
  }

  // ---------- grade math ----------
  function parseScores(str) {
    return String(str || '').split(/[,\s]+/).map(function (s) {
      if (!s) return null;
      var f = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(s);
      if (f) return +f[2] ? (+f[1] / +f[2]) * 100 : null;
      return num(s.replace('%', ''));
    }).filter(function (n) { return n != null; });
  }
  function compAverage(c) {
    var s = parseScores(c.scores).sort(function (a, b) { return a - b; });
    if (!s.length) return null;
    var drop = Math.min(c.drop || 0, s.length - 1);
    s = s.slice(drop);
    return sum(s) / s.length;
  }
  function gradeCalc(c) {
    var comps = c.components.filter(function (x) { return num(x.weight) > 0; });
    var total = sum(comps, function (x) { return +x.weight; });
    var earned = 0, doneW = 0, remaining = [];
    comps.forEach(function (x) {
      var avg = compAverage(x);
      if (avg == null) { remaining.push(x); return; }
      earned += avg * x.weight; doneW += +x.weight;
    });
    var remW = total - doneW;
    return {
      total: total, doneW: doneW, remW: remW, remaining: remaining,
      current: doneW ? earned / doneW : null,
      needed: function (t) { return remW > 0 ? (t * total - earned) / remW : null; },
      finalGrade: remW <= 0 && total ? earned / total : null
    };
  }
  function letterFor(c, pct) {
    if (pct == null) return '';
    if (pct >= c.cutoffs.A) return 'A'; if (pct >= c.cutoffs.B) return 'B'; if (pct >= c.cutoffs.C) return 'C';
    return 'below C';
  }

  // ---------- parsing a class ----------
  function parseClass(id, confirmed) {
    var c = cls(id);
    if (!c.text.trim()) { c.summary = 'Paste the syllabus text first.'; renderSetup(); return; }
    var res = P.parse(c.text, { termStart: state.term.auto ? '' : state.term.start, today: todayISO() });
    var existing = state.items.filter(function (i) { return i.classId === id; });
    if (existing.length && !confirmed && !confirm('Re-read ' + (c.name || 'this class') + '? This replaces its ' + existing.length + ' rows in the table, including any edits.')) return;
    state.items = state.items.filter(function (i) { return i.classId !== id; }).concat(res.items.map(function (it) {
      return Object.assign({}, it, { id: uid(), classId: id, done: false, reviewed: false });
    }));
    // Use the name from the syllabus, unless the student typed their own.
    if ((!c.name.trim() || c.name === c.autoName) && res.className) c.name = c.autoName = res.className;
    c.meetings = res.meetings.map(function (m) { return Object.assign({ id: uid() }, m); });
    c.components = res.components.map(function (x) { return { id: uid(), name: x.name, weight: x.weight, drop: x.drop || 0, scores: '', flags: x.flags, source: x.source }; });
    c.policies = Object.assign(c.policies, {
      absAllowed: res.policies.absAllowed, latePerDay: res.policies.latePerDay, lateNote: res.policies.lateNote, sources: res.policies.sources
    });
    c.notes = res.notes;
    res.breaks.forEach(function (b) {
      if (!state.breaks.some(function (x) { return x.start === b.start && (x.classId || null) === (b.global ? null : id); })) {
        state.breaks.push({ id: uid(), label: b.label, start: b.start, end: b.end, classId: b.global ? null : id });
      }
    });
    if (state.term.auto) {
      var starts = [], ends = [];
      state.classes.forEach(function (k) {
        var its = state.items.filter(function (i) { return i.classId === k.id && i.date; }).map(function (i) { return i.date; }).sort();
        if (k.id === id) { if (res.termGuess.start) starts.push(res.termGuess.start); if (res.termGuess.end) ends.push(res.termGuess.end); }
        else if (its.length) { starts.push(k._termStart || its[0]); ends.push(k._termEnd || its[its.length - 1]); }
      });
      c._termStart = res.termGuess.start; c._termEnd = res.termGuess.end;
      starts.sort(); ends.sort();
      if (starts.length) state.term.start = starts[0];
      if (ends.length) state.term.end = ends[ends.length - 1];
    }
    var flagged = res.items.filter(function (i) { return i.flags.length; }).length;
    var noDate = res.items.filter(function (i) { return !i.date; }).length;
    c.summary = 'Found ' + res.items.length + ' rows' +
      (res.components.length ? ', ' + res.components.length + ' grade weights' : '') +
      (res.meetings.length ? ', ' + res.meetings.length + ' meeting times' : '') +
      '. ' + (flagged ? flagged + ' need a look' + (noDate ? ' (' + noDate + ' with no date)' : '') + '.' : 'Nothing flagged.');
    save();
    renderAll();
  }

  // Read an uploaded file into a class, then parse it. The file never leaves the browser.
  function loadFile(id, file) {
    var c = cls(id);
    if (!c || !file) return;
    var rows = state.items.filter(function (i) { return i.classId === id; }).length;
    if (rows && !confirm('Replace the syllabus for ' + (c.name || 'this class') + '? Its ' + rows + ' rows and any edits will be replaced.')) { renderSetup(); return; }
    var msg = $('[data-cid="' + id + '"] .summary');
    if (msg) msg.textContent = 'Reading ' + file.name + '…';
    window.SyllabusFiles.read(file).then(function (text) {
      if (cls(id) !== c) return; // class was removed meanwhile
      c.text = text; c.fileName = file.name;
      parseClass(id, true);
    }).catch(function (e) {
      if (cls(id) !== c) return;
      var m = (e && e.message) || 'Could not read that file. Paste the text instead.';
      if (rows) { renderAll(); alert(m); } else { c.summary = m; save(); renderAll(); }
    });
  }

  // ---------- tabs ----------
  function showTab(name) {
    state.ui.tab = name;
    $$('.tabs [role=tab]').forEach(function (b) { b.setAttribute('aria-selected', b.dataset.tab === name ? 'true' : 'false'); });
    $$('.panel').forEach(function (p) { p.hidden = p.id !== 'panel-' + name; });
    RENDER[name]();
    save();
  }

  function updateFlagBadge() {
    var n = state.items.filter(function (i) { return i.flags && i.flags.length && !i.reviewed && cls(i.classId); }).length;
    var b = $('#flag-count');
    b.hidden = !n; b.textContent = n;
    b.title = n + ' rows need a look';
  }

  function classOptions(selected, withAll) {
    return (withAll ? '<option value="all"' + (selected === 'all' ? ' selected' : '') + '>All classes</option>' : '') +
      state.classes.map(function (c) { return '<option value="' + c.id + '"' + (c.id === selected ? ' selected' : '') + '>' + esc(c.name || 'Untitled class') + '</option>'; }).join('');
  }
  function dot(id) { return '<span class="dot" style="background:' + esc(classColor(id)) + '"></span>'; }
  function emptyState(msg) {
    return '<div class="empty"><p>' + msg + '</p><p><button class="btn" data-act="go-setup">Go to step 1</button> <button class="btn primary" data-act="load-samples">Try it with sample syllabi</button></p></div>';
  }

  // Short label for tight spaces: "ECON 201: Principles..." -> "ECON 201"
  function shortName(id) { return className(id).split(':')[0]; }
  // A section that starts closed and stays how the user left it, even after a re-render.
  function fold(key, title, body) {
    return '<details class="fold" data-fold="' + key + '"' + ((state.ui.open || {})[key] ? ' open' : '') + '><summary>' + title + '</summary><div class="fold-body">' + body + '</div></details>';
  }
  function nextStep(tab, label) { return '<p class="next-step"><button class="btn primary big-btn" data-act="goto" data-to="' + tab + '">' + label + '</button></p>'; }

  // =====================================================================
  // 1. SETUP
  // =====================================================================
  function renderSetup() {
    var el = $('#panel-setup');
    var hasData = state.items.length > 0;
    var anyRead = state.classes.some(function (c) { return /^Found/.test(c.summary || ''); });
    el.innerHTML =
      '<div class="panel-head"><div><h2>Add your syllabi</h2><p class="muted">Add the syllabus you downloaded for each class. One box per class.</p></div></div>' +
      '<div class="class-list">' + state.classes.map(function (c, i) {
        var read = /^Found/.test(c.summary || '');
        var upload = '<label class="file-drop"><input type="file" data-file accept=".pdf,.docx,.txt,.md,application/pdf,text/plain"><span><strong>' + (read ? 'Choose a different file' : 'Choose syllabus file') + '</strong><small>PDF, Word or text. You can also drag it here.</small></span></label>';
        var area = upload + '<textarea data-f="text" rows="' + (read ? 6 : 3) + '" placeholder="Or paste the syllabus text here" aria-label="Syllabus text for class ' + (i + 1) + '">' + esc(c.text) + '</textarea>';
        var remove = state.classes.length > 1 ? '<button class="icon-btn" data-act="remove-class" title="Remove this class" aria-label="Remove this class">✕</button>' : '';
        return '<article class="class-card" data-cid="' + c.id + '" style="--c:' + esc(c.color) + '">' + (read
          ? '<div class="class-card-head"><input class="class-name" type="text" value="' + esc(c.name) + '" data-f="name" aria-label="Class name"><span class="summary">✓ ' + esc(c.summary.split(/[,.]/)[0]) + '</span>' + remove + '</div>' +
            (c.fileName ? '<p class="muted small file-name">From ' + esc(c.fileName) + '</p>' : '') + fold('text-' + c.id, 'Change file, text or color', area + '<div class="class-card-foot"><button class="btn small" data-act="parse">Read it again</button><label>Color <input type="color" value="' + esc(c.color) + '" data-f="color"></label></div>')
          : (remove ? '<div class="class-card-head"><strong class="class-name">Class ' + (i + 1) + '</strong>' + remove + '</div>' : '') + area +
            '<div class="class-card-foot"><button class="btn' + (c.text.trim() ? ' primary' : '') + '" data-act="parse">Read pasted text</button><span class="summary" role="status">' + esc(c.summary || '') + '</span></div>') + '</article>';
      }).join('') + '</div>' +
      '<p class="setup-actions"><button class="btn" data-act="add-class">+ Add another class</button>' +
      (hasData ? '<button class="btn ghost" data-act="clear-all">Start over</button>' : '<button class="btn ghost" data-act="load-samples">No syllabus handy? Try samples</button>') + '</p>' +
      (anyRead ? nextStep('review', 'Check the dates') : '') +
      (hasData ? fold('term', 'Semester dates and breaks', '<div class="term-box">' +
      '<div class="grid-2">' +
      '<label>First day of classes<input type="date" id="term-start" value="' + esc(state.term.start) + '"></label>' +
      '<label>Last day of classes<input type="date" id="term-end" value="' + esc(state.term.end) + '"></label>' +
      '</div>' +
      '<p class="muted small">Class meetings repeat between these dates. Breaks are skipped for class meetings and study sessions.</p>' +
      '<table class="mini-table"><thead><tr><th>Break / no class</th><th>From</th><th>To</th><th>Applies to</th><th></th></tr></thead><tbody>' +
      state.breaks.map(function (b) {
        return '<tr data-bid="' + b.id + '"><td><input type="text" value="' + esc(b.label) + '" data-bf="label"></td>' +
          '<td><input type="date" value="' + esc(b.start) + '" data-bf="start"></td><td><input type="date" value="' + esc(b.end) + '" data-bf="end"></td>' +
          '<td><select data-bf="classId"><option value="">All classes</option>' + state.classes.map(function (c) { return '<option value="' + c.id + '"' + (b.classId === c.id ? ' selected' : '') + '>' + esc(c.name || 'Untitled') + ' only</option>'; }).join('') + '</select></td>' +
          '<td><button class="icon-btn" data-act="del-break" aria-label="Delete break">✕</button></td></tr>';
      }).join('') +
      '</tbody></table><button class="btn small" data-act="add-break">+ Add a break</button></div>') : '');
  }

  // =====================================================================
  // 2. REVIEW
  // =====================================================================
  function renderReview() {
    var el = $('#panel-review');
    if (!state.items.length && !state.classes.some(function (c) { return c.meetings.length; })) {
      el.innerHTML = '<div class="panel-head"><div><h2>Check the dates</h2></div></div>' + emptyState('Nothing to check yet. Read a syllabus in step 1 first.');
      return;
    }
    var f = state.ui.filterClass, detail = !!state.ui.details;
    if (f !== 'all' && !cls(f)) f = state.ui.filterClass = 'all';
    function flagged(i) { return i.flags.length && !i.reviewed; }
    var inClass = state.items.filter(function (i) { return cls(i.classId) && (f === 'all' || i.classId === f); });
    // Anything flagged is always shown, even in the simple view.
    var rows = inClass.filter(function (i) { return detail || i.include || flagged(i) || GRADED.indexOf(i.type) > -1; }).sort(function (a, b) {
      if (!!flagged(a) !== !!flagged(b)) return flagged(a) ? -1 : 1;
      if (!a.date !== !b.date) return a.date ? 1 : -1;
      return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
    });
    var nHidden = inClass.length - rows.length;
    var nFlag = inClass.filter(flagged).length;

    el.innerHTML =
      '<div class="panel-head"><div><h2>Check the dates</h2>' +
      '<p class="muted">' + (nFlag ? '<mark class="flag-chip"><strong>' + nFlag + ' need a look.</strong></mark> They are at the top in yellow. Fix the date or click <em>Looks right</em>.' : '<strong>All checked.</strong> Change anything that looks wrong.') + '</p></div></div>' +
      '<div class="toolbar"><select id="filter-class" aria-label="Class">' + classOptions(f, true) + '</select>' +
      '<button class="btn small" data-act="add-row">+ Add a date</button>' +
      '<label class="check"><input type="checkbox" id="show-details"' + (detail ? ' checked' : '') + '> Show all details</label></div>' +
      '<div class="table-wrap"><table class="items-table' + (detail ? '' : ' simple') + '"><thead><tr>' +
      '<th title="Put on calendar">Keep</th><th>Class</th><th>What</th><th>Date</th>' + (detail ? '<th>Time</th><th>Type</th><th title="Percent of the class grade">Weight %</th>' : '') + '<th></th>' +
      '</tr></thead><tbody>' +
      (rows.length ? rows.map(function (i) { return itemRow(i, detail); }).join('') : '<tr><td colspan="8" class="muted center">Nothing to show for this class.</td></tr>') +
      '</tbody></table></div>' +
      (nHidden ? '<p class="muted small">' + nHidden + ' class topics, readings and breaks are hidden and stay off your calendar. Tick <em>Show all details</em> to see them.</p>' : '') +
      fold('meetings', 'Class times and office hours', renderMeetingsEditor()) +
      nextStep('semester', 'See your semester');
    updateFlagBadge();
  }

  function itemRow(i, detail) {
    var flagged = i.flags.length && !i.reviewed;
    return '<tr data-id="' + i.id + '" class="' + (flagged ? 'flag' : '') + (i.include ? '' : ' off') + '">' +
      '<td><input type="checkbox" data-f="include"' + (i.include ? ' checked' : '') + ' aria-label="Put on calendar"></td>' +
      '<td><span class="cell-class">' + dot(i.classId) + (detail ? '<select data-f="classId" aria-label="Class">' + classOptions(i.classId) + '</select>' : esc(shortName(i.classId))) + '</span></td>' +
      '<td class="what"><input type="text" data-f="title" value="' + esc(i.title) + '" aria-label="Title">' +
      (!detail && !flagged ? '' : i.source ? '<div class="src" title="Line ' + esc(i.line || '') + ' of the syllabus">“' + esc(i.source) + '”</div>' : '<div class="src">Added by you</div>') +
      (flagged ? '<div class="flags">' + i.flags.map(function (f) { return '<span>⚠ ' + esc(f) + '</span>'; }).join('') +
        '<button class="btn tiny" data-act="ok">Looks right</button></div>' : '') +
      (detail && i.notes && i.notes.length ? '<div class="notes">' + i.notes.map(function (n) { return '<span>' + esc(n) + '</span>'; }).join('') + '</div>' : '') + '</td>' +
      '<td><input type="date" data-f="date" value="' + esc(i.date) + '" aria-label="Date"></td>' +
      (!detail ? '' : '<td class="times"><input type="time" data-f="time" value="' + esc(i.time) + '" aria-label="Start time"><input type="time" data-f="endTime" value="' + esc(i.endTime) + '" aria-label="End time"></td>' +
      '<td><select data-f="type" aria-label="Type">' + TYPES.map(function (t) { return '<option value="' + t + '"' + (t === i.type ? ' selected' : '') + '>' + TYPE_LABEL[t] + '</option>'; }).join('') + '</select></td>' +
      '<td><input type="number" data-f="weight" min="0" max="100" step="0.5" value="' + (i.weight == null ? '' : esc(i.weight)) + '" aria-label="Weight percent"></td>') +
      '<td><button class="icon-btn" data-act="del-row" title="Delete row" aria-label="Delete row">✕</button></td></tr>';
  }

  function renderMeetingsEditor() {
    return '<p class="muted">These become weekly repeating events between your first and last day of classes, skipping breaks.</p>' +
      state.classes.map(function (c) {
        return '<div class="meet-block" data-cid="' + c.id + '"><h4>' + dot(c.id) + esc(c.name || 'Untitled class') + '</h4>' +
          (c.meetings.length ? '<div class="table-wrap"><table class="mini-table meet-table"><thead><tr><th>What</th><th>Days</th><th>Start</th><th>End</th><th>Where</th><th></th></tr></thead><tbody>' +
            c.meetings.map(function (m) {
              return '<tr data-mid="' + m.id + '"' + (m.flags && m.flags.length && !m.reviewed ? ' class="flag"' : '') + '>' +
                '<td><select data-mf="kind"><option value="class"' + (m.kind === 'class' ? ' selected' : '') + '>Class</option><option value="office"' + (m.kind === 'office' ? ' selected' : '') + '>Office hours</option></select>' +
                '<input type="text" data-mf="label" value="' + esc(m.label) + '" aria-label="Label"></td>' +
                '<td class="daypick">' + DAYS.map(function (d) {
                  return '<label><input type="checkbox" data-day="' + d[0] + '"' + (m.days.indexOf(d[0]) > -1 ? ' checked' : '') + '><span>' + d[1] + '</span></label>';
                }).join('') + '</td>' +
                '<td><input type="time" data-mf="start" value="' + esc(m.start) + '"></td><td><input type="time" data-mf="end" value="' + esc(m.end) + '"></td>' +
                '<td><input type="text" data-mf="location" value="' + esc(m.location) + '" placeholder="Room"></td>' +
                '<td><button class="icon-btn" data-act="del-meet" aria-label="Delete">✕</button></td></tr>' +
                (m.source ? '<tr class="src-row"><td colspan="6"><span class="src">“' + esc(m.source) + '”</span>' +
                  (m.flags && m.flags.length && !m.reviewed ? ' <span class="flags inline">⚠ ' + esc(m.flags.join('; ')) + '</span>' : '') + '</td></tr>' : '');
            }).join('') + '</tbody></table></div>' : '<p class="muted small">No meeting times found.</p>') +
          '<button class="btn small" data-act="add-meet">+ Add meeting time</button></div>';
      }).join('');
  }

  // =====================================================================
  // 3. SEMESTER VIEW (analytics)
  // =====================================================================
  function renderSemester() {
    var el = $('#panel-semester');
    var items = gradedItems();
    if (!items.length) { el.innerHTML = '<div class="panel-head"><div><h2>Semester view</h2></div></div>' + emptyState('Your semester view appears once you have dated assignments.'); return; }
    var today = todayISO();
    var range = analysisRange();

    // Countdowns
    var exams = items.filter(function (i) { return i.type === 'exam' && i.date >= today; }).sort(byDate).slice(0, 4);
    var countdown = '<div class="countdowns">' + (exams.length ? exams.map(function (e) {
      var d = daysBetween(today, e.date);
      return '<div class="count-card" style="--c:' + esc(classColor(e.classId)) + '"><span class="count-n">' + d + '</span><span class="count-l">day' + (d === 1 ? '' : 's') + '</span>' +
        '<span class="count-t">' + esc(e.title) + '</span><span class="count-s">' + esc(shortName(e.classId)) + ' · ' + fmtDate(e.date) + '</span></div>';
    }).join('') : '<p class="muted">No upcoming exams.</p>') + '</div>';

    // Weeks
    var weeks = [];
    var w0 = mondayOf(range.start), wEnd = mondayOf(range.end);
    for (var w = w0, n = 0; w <= wEnd && n < 40; w = addDays(w, 7), n++) weeks.push({ start: w, items: [] });
    items.forEach(function (i) {
      var wk = weeks.find(function (x) { return i.date >= x.start && i.date < addDays(x.start, 7); });
      if (wk) wk.items.push(i);
    });
    var blocked = breakDays();
    weeks.forEach(function (wk) {
      wk.load = sum(wk.items, function (i) { return num(i.weight) || 0; });
      wk.majors = wk.items.filter(function (i) { return MAJOR.indexOf(i.type) > -1; });
      wk.exams = wk.items.filter(function (i) { return i.type === 'exam'; });
      wk.isBreak = !!blocked[addDays(wk.start, 2)];
      var flags = [];
      if (wk.exams.length >= 2) flags.push(wk.exams.length + ' exams');
      else if (wk.majors.length >= 2) flags.push(wk.majors.length + ' big deadlines');
      var byDay = {};
      wk.majors.forEach(function (i) { (byDay[i.date] = byDay[i.date] || []).push(i); });
      Object.keys(byDay).forEach(function (d) { if (byDay[d].length > 1) flags.push('same-day clash on ' + fmtShort(d)); });
      wk.flags = flags;
    });
    var maxLoad = Math.max.apply(null, weeks.map(function (w) { return w.load; }).concat([1]));
    var maxCount = Math.max.apply(null, weeks.map(function (w) { return w.items.length; }).concat([1]));
    var useWeight = items.some(function (i) { return num(i.weight); });
    var heaviest = weeks.slice().sort(function (a, b) { return (b.load - a.load) || (b.items.length - a.items.length); })[0];

    var weekRows = weeks.map(function (wk) {
      var segs = state.classes.map(function (c) {
        var its = wk.items.filter(function (i) { return i.classId === c.id; });
        if (!its.length) return '';
        var v = useWeight ? sum(its, function (i) { return num(i.weight) || 0; }) : its.length;
        var pct = (v / (useWeight ? maxLoad : maxCount)) * 100;
        return '<span class="seg" style="width:' + pct.toFixed(1) + '%;background:' + esc(c.color) + '" title="' + esc(c.name) + ': ' + its.map(function (i) { return i.title; }).join(', ').replace(/"/g, '') + '"></span>';
      }).join('');
      return '<div class="week-row' + (wk.flags.length ? ' hot' : '') + (wk.isBreak ? ' brk' : '') + (today >= wk.start && today < addDays(wk.start, 7) ? ' now' : '') + '">' +
        '<span class="week-l">' + fmtShort(wk.start) + '</span>' +
        '<span class="bar">' + (segs || (wk.isBreak ? '<span class="brk-l">break</span>' : '')) + '</span>' +
        '<span class="week-v">' + (wk.items.length ? wk.items.length + ' due' : '') +
        (wk.flags.length ? ' <span class="hot-l">⚠ ' + esc(wk.flags.join(', ')) + '</span>' : '') + '</span></div>';
    }).join('');

    // Back-loaded
    var cutoff = addDays(range.end, -20);
    var backRows = state.classes.map(function (c) {
      var its = items.filter(function (i) { return i.classId === c.id; });
      if (!its.length) return '';
      var byW = its.some(function (i) { return num(i.weight); });
      var tot = byW ? sum(its, function (i) { return num(i.weight) || 0; }) : its.length;
      var late = its.filter(function (i) { return i.date >= cutoff; });
      var lateV = byW ? sum(late, function (i) { return num(i.weight) || 0; }) : late.length;
      var pct = tot ? lateV / tot * 100 : 0;
      var warn = pct >= 40;
      return '<div class="back-row' + (warn ? ' warn' : '') + '"><span class="back-name">' + dot(c.id) + esc(c.name) + '</span>' +
        '<span class="meter"><span style="width:' + pct.toFixed(0) + '%;background:' + esc(c.color) + '"></span></span>' +
        '<span class="back-v"><strong>' + pct.toFixed(0) + '%</strong> ' + (byW ? 'of the grade' : 'of assignments (no weights found)') + ' in the last 3 weeks' +
        (warn ? ' <span class="hot-l">⚠ back-loaded</span>' : '') + '</span></div>';
    }).join('');

    // Grade weights
    var weightRows = state.classes.map(function (c) {
      var comps = c.components.filter(function (x) { return num(x.weight) > 0; });
      if (!comps.length) return '<div class="wt-row"><span class="back-name">' + dot(c.id) + esc(c.name) + '</span><span class="muted small">No grading breakdown found. Add it in step 5.</span></div>';
      var tot = sum(comps, function (x) { return +x.weight; });
      var shades = [1, 0.75, 0.55, 0.4, 0.3, 0.22, 0.16, 0.12];
      return '<div class="wt-row"><span class="back-name">' + dot(c.id) + esc(c.name) + (Math.abs(tot - 100) > 0.6 ? ' <span class="hot-l" title="Weights should add to 100">(' + round1(tot) + '%)</span>' : '') + '</span>' +
        '<span class="stack">' + comps.slice().sort(function (a, b) { return b.weight - a.weight; }).map(function (x, k) {
          return '<span style="width:' + (x.weight / Math.max(tot, 100) * 100).toFixed(1) + '%;background:' + esc(c.color) + ';opacity:' + shades[k % shades.length] + '" title="' + esc(x.name) + ' ' + x.weight + '%"><em>' + esc(x.name) + ' ' + x.weight + '%</em></span>';
        }).join('') + '</span></div>';
    }).join('');

    // Same-day exam conflicts across classes
    var clashes = [];
    var byDay = {};
    items.filter(function (i) { return MAJOR.indexOf(i.type) > -1; }).forEach(function (i) { (byDay[i.date] = byDay[i.date] || []).push(i); });
    Object.keys(byDay).sort().forEach(function (d) {
      var g = byDay[d];
      var classesHit = g.map(function (i) { return i.classId; }).filter(function (v, k, a) { return a.indexOf(v) === k; });
      if (classesHit.length > 1) clashes.push('<li><strong>' + fmtDate(d) + ':</strong> ' + g.map(function (i) { return esc(className(i.classId) + ' ' + i.title); }).join(' + ') + '</li>');
    });

    el.innerHTML =
      '<div class="panel-head"><div><h2>Your semester</h2><p class="lead">' +
      (heaviest && heaviest.items.length ? 'Your heaviest week starts <strong>' + fmtShort(heaviest.start) + '</strong>, with ' + heaviest.items.length + ' thing' + (heaviest.items.length > 1 ? 's' : '') + ' due.' : '') + '</p></div></div>' +
      '<h3>Next exams</h3>' + countdown +
      '<h3 class="section-title">Week by week</h3>' +
      '<p class="muted small">Longer bar = ' + (useWeight ? 'more of your grade' : 'more things') + ' due that week. Yellow weeks have two or more big deadlines.</p>' +
      '<div class="weeks">' + weekRows + '</div>' + legend() +
      '<div class="folds">' +
      (clashes.length ? fold('clash', 'Big deadlines on the same day (' + clashes.length + ')', '<ul class="clash-list">' + clashes.join('') + '</ul>') : '') +
      fold('back', 'How much of each grade lands at the end', '<p class="muted small">Share due in the last 3 weeks (from ' + fmtShort(cutoff) + '). 40% or more is flagged.</p><div class="back">' + backRows + '</div>') +
      fold('weights', 'What each grade is made of', '<div class="weights">' + weightRows + '</div>') + '</div>' +
      nextStep('export', 'Get your calendar');
  }
  function legend() {
    return '<div class="legend">' + state.classes.map(function (c) { return '<span>' + dot(c.id) + esc(c.name || 'Untitled') + '</span>'; }).join('') + '</div>';
  }
  function byDate(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }

  // =====================================================================
  // 4. STUDY GUIDES
  // =====================================================================
  // Whole-class overview: grading, every deadline in order, heavy weeks and rules.
  function guideOverview(c, study, startBy, today) {
        var its = state.items.filter(function (i) { return i.classId === c.id && i.date && i.include && i.type !== 'break'; });
        var timeline = its.map(function (i) { return { kind: 'item', date: i.date, item: i }; })
          .concat(study.filter(function (b) { return b.classId === c.id; }).map(function (b) { return { kind: 'study', date: b.date, b: b }; }))
          .concat(startBy.filter(function (s) { return s.classId === c.id; }).map(function (s) { return { kind: 'start', date: s.date, s: s }; }))
          .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.kind === 'item' ? 1 : -1); });
        var done = its.filter(function (i) { return i.done; }).length;
        var weeks = {};
        its.filter(function (i) { return GRADED.indexOf(i.type) > -1; }).forEach(function (i) { var w = mondayOf(i.date); weeks[w] = (weeks[w] || 0) + 1; });
        var heavy = Object.keys(weeks).filter(function (w) { return weeks[w] >= 2; }).sort();
        var comps = c.components.filter(function (x) { return num(x.weight) > 0; });
        var undated = state.items.filter(function (i) { return i.classId === c.id && !i.date && i.include; });
        var p = c.policies;
        return '<article class="guide" style="--c:' + esc(c.color) + '">' +
          '<header class="guide-head"><h3>' + esc(c.name || 'Untitled class') + '</h3>' +
          '<span class="progress"><span style="width:' + (its.length ? done / its.length * 100 : 0).toFixed(0) + '%"></span></span><span class="small muted">' + done + ' of ' + its.length + ' done</span></header>' +
          '<div class="guide-grid"><div>' +
          '<h4>How it is graded</h4>' + (comps.length ? '<ul class="plain">' + comps.map(function (x) { return '<li><span>' + esc(x.name) + (x.drop ? ' <span class="muted small">(drop lowest ' + x.drop + ')</span>' : '') + '</span><strong>' + x.weight + '%</strong></li>'; }).join('') + '</ul>' : '<p class="muted small">No breakdown found.</p>') +
          '<h4>Heavy weeks</h4>' + (heavy.length ? '<ul class="plain">' + heavy.map(function (w) { return '<li><span>Week of ' + fmtShort(w) + '</span><strong>' + weeks[w] + ' due</strong></li>'; }).join('') + '</ul>' : '<p class="muted small">No week with 2+ deadlines.</p>') +
          '<h4>Rules to remember</h4><ul class="plain small">' +
          (p.absAllowed != null ? '<li>Absences allowed: <strong>' + p.absAllowed + '</strong> (used ' + (p.absUsed || 0) + ')</li>' : '') +
          (p.latePerDay != null ? '<li>Late penalty: <strong>' + p.latePerDay + '% per day</strong></li>' : '') +
          (p.lateNote ? '<li>' + esc(p.lateNote) + '</li>' : '') +
          (p.absAllowed == null && p.latePerDay == null && !p.lateNote ? '<li class="muted">No attendance or late policy found.</li>' : '') + '</ul>' +
          '<h4>My study site</h4><div class="link-slot"><input type="url" data-gf="studyLink" data-cid="' + c.id + '" placeholder="Paste a link to your own study site or notes" value="' + esc(c.studyLink) + '">' +
          (c.studyLink && /^https?:\/\//i.test(c.studyLink) ? '<a class="btn small" href="' + esc(c.studyLink) + '" target="_blank" rel="noopener noreferrer">Open</a>' : '') + '</div>' +
          '</div><div>' +
          '<h4>Every deadline, in order</h4><ul class="timeline">' + timeline.map(function (t) {
            if (t.kind === 'item') {
              var i = t.item, dl = daysBetween(today, i.date);
              return '<li class="t-item' + (i.done ? ' done' : '') + (i.type === 'exam' ? ' exam' : '') + '"><label><input type="checkbox" data-done="' + i.id + '"' + (i.done ? ' checked' : '') + '>' +
                '<span class="t-date">' + fmtDate(i.date) + '</span><span class="t-title">' + esc(i.title) + '</span></label>' +
                '<span class="t-meta">' + TYPE_LABEL[i.type] + (num(i.weight) ? ' · ' + i.weight + '%' : '') + (dl >= 0 && !i.done ? ' · in ' + dl + 'd' : '') + '</span></li>';
            }
            if (t.kind === 'study') return '<li class="t-study"><span class="t-date">' + fmtDate(t.date) + '</span><span class="t-title">' + esc(t.b.title) + '</span><span class="t-meta">' + fmtTime(t.b.start) + '–' + fmtTime(t.b.end) + '</span></li>';
            return '<li class="t-start"><span class="t-date">' + fmtDate(t.date) + '</span><span class="t-title">' + esc(t.s.title) + '</span><span class="t-meta">start-by</span></li>';
          }).join('') + '</ul>' +
          (undated.length ? '<p class="small warn-text">⚠ ' + undated.length + ' item' + (undated.length > 1 ? 's have' : ' has') + ' no date yet: ' + undated.map(function (i) { return esc(i.title); }).join('; ') + '</p>' : '') +
          '</div></div></article>';
  }


  // ---------- per-test study guides ----------
  // Everything here comes from the syllabus: what is listed between one test and the next.
  var DRILL_PROMPTS = [
    'Explain {t} out loud in your own words, without looking at your notes.',
    'Write down the key terms for {t} and define each one from memory.',
    'Work one example or practice problem on {t}, then check it against your notes.',
    'Say how {t} connects to another topic on this test.',
    'Teach {t} to a friend, or to an empty chair, in under a minute.'
  ];
  var CH_RE = /\b(?:read(?:ing)?:?\s*)?ch(?:apters?|s)?\.?\s*(\d+)(?:\s*(?:-|–|to)\s*(\d+))?((?:\s*(?:,|&|and)\s*\d+)*)/i;
  function chaptersOf(title) {
    var m = CH_RE.exec(title || '');
    if (!m) return [];
    var a = +m[1], b = m[2] ? +m[2] : a, out = [];
    if (b < a || b - a > 11) return ['Chapters ' + a + '–' + b];
    for (var n = a; n <= b; n++) out.push('Chapter ' + n);
    (m[3] || '').replace(/\d+/g, function (x) { if (out.indexOf('Chapter ' + x) === -1) out.push('Chapter ' + x); return x; });
    return out;
  }
  function readingOf(title) {
    var m = CH_RE.exec(title || '');
    return m ? m[0].replace(/^\s*(?:read(?:ing)?:?\s*)/i, '').replace(/^ch(?:apters?|s)?\.?\s*/i, 'Ch. ') : '';
  }
  function topicOf(title) {
    var t = String(title || '');
    var intro = /^\s*introduction\s*[:—–-]\s*(.+)$/i.exec(t);
    if (intro) t = intro[1];
    t = t.replace(CH_RE, ' ').replace(/\b(?:hw|homework|problem set|ps)\s*\d*\s*(?:due)?/ig, ' ').replace(/\bquiz\s*\d*/ig, ' ')
      .replace(/\blab report\b.*$/i, ' ').replace(/\b(?:due|assigned)\b.*$/i, ' ');
    var piece = t.split(/\s[—–-]\s|;|:/).map(function (x) { return x.replace(/^[\s,.;:()"'—–-]+|[\s,.;:()"'—–-]+$/g, ''); })
      .filter(function (x) { return /[a-z]{3}/i.test(x) && !/^(read|reading|due|review)$/i.test(x); })[0] || '';
    if (/^(first|last) day|^classes? (begin|start|end)|^no class|review$|^workshop$/i.test(piece)) return '';
    return piece ? piece.charAt(0).toUpperCase() + piece.slice(1) : '';
  }
  // The tests (or, with no tests, the big assignments) a class has, in date order, each with what the syllabus lists before it.
  function studyTargets(c) {
    var all = state.items.filter(function (i) { return i.classId === c.id && i.date && i.type !== 'break'; }).sort(byDate);
    var exams = all.filter(function (i) { return i.type === 'exam' && i.include; });
    var kind = 'exam', list = exams;
    if (!list.length) {
      kind = 'work';
      list = all.filter(function (i) { return i.include && ['paper', 'project', 'presentation'].indexOf(i.type) > -1 && !/\b(assigned|workshop|peer review|draft)\b/i.test(i.title); });
    }
    var prev = '';
    return list.map(function (t, k) {
      var win = all.filter(function (i) { return i.id !== t.id && i.date > prev && i.date <= t.date && list.indexOf(i) === -1; });
      if (kind === 'exam') win = win.filter(function (i) { return i.date < t.date; });
      prev = t.date;
      var topics = [], readings = [], checks = [], reviews = [];
      chaptersOf(t.title).forEach(function (x) { topics.push(x); });
      win.forEach(function (i) {
        var r = readingOf(i.title); if (r) readings.push({ text: r, date: i.date });
        if (i.type === 'quiz') checks.push(i);
        if (/review/i.test(i.title)) reviews.push(i);
        // Content comes from class days, readings, homework and quizzes, not from papers or presentations.
        var tp = ['topic', 'reading', 'assignment', 'quiz', 'homework', 'lab'].indexOf(i.type) > -1 && !/lab report/i.test(i.title) ? topicOf(i.title) : '';
        if (tp && topics.indexOf(tp) === -1) topics.push(tp);
      });
      return {
        key: c.id + '|' + t.title.toLowerCase(), kind: kind, item: t, index: k, topics: topics, readings: readings, checks: checks, reviews: reviews,
        steps: kind === 'work' ? workSteps(t, all, win, list) : [],
        cumulative: /cumulative|comprehensive|everything|all (?:the )?(?:chapters|material)/i.test(t.title + ' ' + (t.source || '')),
        final: /\bfinal\b/i.test(t.title)
      };
    });
  }
  // Steps for a paper: anything naming the same paper ("Paper 2 workshop"), else what falls just before it.
  function workSteps(t, all, win, list) {
    var m = /\b(paper|essay|project)\s*(\d+)\b/i.exec(t.title);
    if (m) {
      var re = new RegExp('\\b' + m[1] + '\\s*' + m[2] + '\\b', 'i');
      return all.filter(function (i) { return i.id !== t.id && re.test(i.title) && list.indexOf(i) === -1; });
    }
    return win.filter(function (i) { return !/\b(paper|essay|project)\s*\d+\b/i.test(i.title) && (i.include || /draft|workshop|peer review|rehears/i.test(i.title)); });
  }
  function studyState(key) {
    if (!state.study) state.study = {};
    var st = state.study[key] || (state.study[key] = { topics: {}, cards: {}, custom: [], earlier: null, cur: '', step: 0, reveal: false });
    if (!st.topics) st.topics = {};
    if (!st.cards) st.cards = {};
    if (!st.custom) st.custom = [];
    return st;
  }
  function topicRec(st, name) { return st.topics[name] || (st.topics[name] = { streak: 0, missed: 0, cleared: false }); }
  // Topics the drill covers: this test's own, the ones you added, and earlier material when it is on the test.
  function drillTopics(t, targets, st) {
    var own = t.topics.concat(st.custom.filter(function (x) { return t.topics.indexOf(x) === -1; }));
    var earlier = [];
    var useEarlier = st.earlier == null ? t.cumulative : st.earlier;
    if (useEarlier) targets.slice(0, t.index).forEach(function (p) { p.topics.forEach(function (x) { if (own.indexOf(x) === -1 && earlier.indexOf(x) === -1) earlier.push(x); }); });
    return { own: own, earlier: earlier, all: own.concat(earlier), useEarlier: useEarlier };
  }

  function renderGuides() {
    var el = $('#panel-guides');
    if (!state.items.length) { el.innerHTML = '<div class="panel-head"><div><h2>Study guides</h2></div></div>' + emptyState('Study guides are built from your syllabi.'); return; }
    var c = cls(state.ui.guideClass) || state.classes.find(function (k) { return state.items.some(function (i) { return i.classId === k.id; }); }) || state.classes[0];
    state.ui.guideClass = c.id;
    var targets = studyTargets(c);
    var t = targets.find(function (x) { return x.key === state.ui.guideTest; }) ||
      targets.find(function (x) { return x.item.date >= todayISO(); }) || targets[0];
    if (t) state.ui.guideTest = t.key;
    var study = planStudyBlocks(), startBy = planStartBy(), today = todayISO();

    var classRail = '<div class="chip-rail" role="group" aria-label="Class">' + state.classes.filter(function (k) { return state.items.some(function (i) { return i.classId === k.id; }); }).map(function (k) {
      return '<button class="chip' + (k.id === c.id ? ' on' : '') + '" data-act="guide-class" data-cid="' + k.id + '" aria-pressed="' + (k.id === c.id) + '"><span class="dot" style="background:' + esc(k.color) + '"></span>' + esc(shortName(k.id)) + '</button>';
    }).join('') + '</div>';

    var testRail = targets.length ? '<div class="chip-rail tests" role="group" aria-label="Test">' + targets.map(function (x) {
      var st = studyState(x.key), d = drillTopics(x, targets, st);
      var done = x.kind === 'exam' ? d.all.length && d.all.every(function (n) { return st.topics[n] && st.topics[n].cleared; }) : x.item.done;
      return '<button class="chip test' + (x.key === t.key ? ' on' : '') + (done ? ' done' : '') + '" data-act="guide-test" data-key="' + esc(x.key) + '" aria-pressed="' + (x.key === t.key) + '">' +
        esc(x.item.title) + '<small>' + fmtShort(x.item.date) + '</small></button>';
    }).join('') + '</div>' : '';

    var main = t ? (t.kind === 'exam' ? testGuide(c, t, targets, study, today) : workGuide(c, t, today)) :
      '<p class="muted">No tests or big assignments with dates were found for this class. Add them in step 2, Check the dates.</p>';

    el.innerHTML =
      '<div class="panel-head"><div><h2>Study guides</h2><p class="muted">Pick a class, then a test. Each guide is built from what that syllabus lists before the test.</p></div>' +
      '<div class="head-actions"><button class="btn" data-act="print">Print</button></div></div>' +
      classRail + testRail +
      (targets.length && targets[0].kind === 'work' ? '<p class="muted small">This syllabus has no exams, so its guides are for the big assignments.</p>' : '') +
      main +
      '<div class="folds">' + fold('overview-' + c.id, 'Whole class overview: grading, every deadline, rules', guideOverview(c, study, startBy, today)) + '</div>';
  }

  function countdownText(date, today) {
    var d = daysBetween(today, date);
    return d > 1 ? '<b>' + d + '</b> days' : d === 1 ? '<b>Tomorrow</b>' : d === 0 ? '<b>Today</b>' : '<b>Done</b>';
  }

  function testGuide(c, t, targets, study, today) {
    var st = studyState(t.key), d = drillTopics(t, targets, st), it = t.item;
    var cleared = d.all.filter(function (n) { return st.topics[n] && st.topics[n].cleared; }).length;
    var sessions = study.filter(function (b) { return b.examId === it.id; }).sort(byDate);
    var earlierGroups = targets.slice(0, t.index).filter(function (p) { return p.topics.length; });
    function status(n) { var r = st.topics[n]; return r && r.cleared ? 'cleared' : r && (r.streak || r.missed) ? 'going' : ''; }
    function topicLi(n, mine) {
      return '<li class="' + status(n) + '"><span>' + esc(n) + '</span>' + (mine ? '<button class="icon-btn" data-act="del-topic" data-name="' + esc(n) + '" title="Remove this topic" aria-label="Remove ' + esc(n) + '">✕</button>' : '') + '</li>';
    }
    var earlierNote = !earlierGroups.length ? '' :
      t.cumulative ? '<p class="small">The syllabus says this test is <strong>cumulative</strong>, so earlier material is in the drill.</p>' :
      t.final ? '<p class="small">The syllabus doesn\'t say whether the final covers earlier material. Ask your professor. To be safe, you can drill it too.</p>' :
      '<p class="small muted">Earlier material this test may build on.</p>';

    var html = '<section class="test-card" style="--c:' + esc(c.color) + '">' +
      '<header class="test-head"><div><h3>' + esc(it.title) + '</h3><p class="muted">' + esc(fmtDate(it.date)) + (it.time ? ', ' + fmtTime(it.time) : '') + (num(it.weight) ? '. Worth ' + round1(it.weight) + '% of your grade.' : '.') + '</p></div>' +
      '<p class="countdown">' + countdownText(it.date, today) + '</p></header>' +
      '<div class="ready"><span class="meter"><span style="width:' + (d.all.length ? cleared / d.all.length * 100 : 0).toFixed(0) + '%;background:var(--c)"></span></span><span class="small"><strong>' + cleared + ' of ' + d.all.length + '</strong> topics cleared</span></div>' +
      '<div class="test-grid"><div>' +
      '<h4>On this test</h4>' +
      (t.topics.length || st.custom.length ? '<ul class="topic-list">' + t.topics.map(function (n) { return topicLi(n, false); }).join('') + st.custom.filter(function (n) { return t.topics.indexOf(n) === -1; }).map(function (n) { return topicLi(n, true); }).join('') + '</ul>'
        : t.cumulative && earlierGroups.length ? '<p class="small">It covers everything from the earlier tests, listed here. Add anything new since then below.</p>'
        : '<p class="small">The syllabus doesn\'t list what\'s on this test. Add the topics from your notes or the review sheet below.</p>') +
      '<div class="add-row"><input type="text" id="new-topic" placeholder="Add a topic" aria-label="Add a topic"><button class="btn small" data-act="add-topic">Add</button></div>' +
      (t.readings.length ? '<p class="small"><strong>Readings:</strong> ' + t.readings.map(function (r) { return esc(r.text) + ' (' + fmtShort(r.date) + ')'; }).join(', ') + '</p>' : '') +
      (t.checks.length ? '<p class="small"><strong>Quizzes before it:</strong> ' + t.checks.map(function (q) { return esc(q.title) + ' (' + fmtShort(q.date) + ')'; }).join(', ') + '. Your scores show what to review.</p>' : '') +
      (t.reviews.length ? '<p class="small"><strong>Review day:</strong> ' + t.reviews.map(function (r) { return fmtDate(r.date); }).join(', ') + '. Bring your questions.</p>' : '') +
      '</div><div>' +
      (earlierGroups.length ? '<h4>Earlier material</h4>' + earlierNote + earlierGroups.map(function (p) {
        return '<p class="small earlier"><strong>' + esc(p.item.title) + ':</strong> ' + p.topics.map(esc).join(', ') + '</p>';
      }).join('') + '<label class="check small"><input type="checkbox" id="earlier-toggle"' + (d.useEarlier ? ' checked' : '') + '> Include earlier material in the drill</label>' : '') +
      '<h4>Your study sessions</h4>' + (sessions.length ? '<ul class="plain small">' + sessions.map(function (b) { return '<li><span>' + esc(fmtDate(b.date)) + '</span><strong>' + fmtTime(b.start) + '–' + fmtTime(b.end) + '</strong></li>'; }).join('') + '</ul><p class="muted small">These go on your calendar too.</p>'
        : '<p class="muted small">' + (daysBetween(today, it.date) < 0 ? 'This test is over.' : 'Turn on study sessions in step 4 to plan them.') + '</p>') +
      '</div></div></section>';

    html += renderDrill(t, st, d);
    html += '<h3 class="section-title">Your topic ledger</h3>' + (d.all.length ? '<table class="ledger-table"><thead><tr><th>Topic</th><th class="num">Missed</th><th class="num">Status</th></tr></thead><tbody>' +
      d.all.map(function (n) { var r = st.topics[n] || {}; return '<tr><td>' + esc(n) + (d.earlier.indexOf(n) > -1 ? ' <span class="muted small">(earlier)</span>' : '') + '</td><td class="num">' + (r.missed || 0) + '</td><td class="num ' + (r.cleared ? 'good' : '') + '">' + (r.cleared ? 'Cleared' : r.streak ? r.streak + ' of 3' : 'Not started') + '</td></tr>'; }).join('') +
      '</tbody></table><p><button class="btn ghost small" data-act="drill-reset">Start this test over</button></p>' : '<p class="muted small">Add a topic to start the drill.</p>');
    return html;
  }

  function renderDrill(t, st, d) {
    if (!d.all.length) return '';
    if (d.all.indexOf(st.cur) === -1) st.cur = d.all.find(function (n) { return !(st.topics[n] && st.topics[n].cleared); }) || d.all[0];
    var n = st.cur, r = topicRec(st, n), cards = st.cards[n] || [];
    var pos = d.all.indexOf(n);
    var rail = '<div class="chip-rail topics" role="group" aria-label="Topic">' + d.all.map(function (x) {
      var rx = st.topics[x];
      return '<button class="chip small' + (x === n ? ' on' : '') + (rx && rx.cleared ? ' done' : '') + '" data-act="drill-topic" data-name="' + esc(x) + '" aria-pressed="' + (x === n) + '">' + esc(x) + '</button>';
    }).join('') + '</div>';
    var streak = '<div class="streak" aria-label="' + r.streak + ' of 3 in a row">' + [0, 1, 2].map(function (k) { return '<span class="' + (k < r.streak ? 'hit' : '') + '">' + (k + 1) + '</span>'; }).join('') + '<small>' + (r.cleared ? 'cleared' : r.streak + ' of 3 in a row') + '</small></div>';
    var body;
    if (r.cleared) {
      var next = d.all.find(function (x) { return !(st.topics[x] && st.topics[x].cleared); });
      body = '<div class="cleared"><span class="stamp">Cleared</span><p class="big">' + esc(n) + '</p><p class="muted">Three in a row. ' + (next ? 'On to the next one.' : 'Every topic on this test is cleared.') + '</p>' +
        '<div class="actions">' + (next ? '<button class="btn primary" data-act="drill-topic" data-name="' + esc(next) + '">Next topic: ' + esc(next) + '</button>' : '') + '<button class="btn" data-act="drill-again">Drill this topic again</button></div></div>';
    } else {
      var useCard = cards.length && st.step % (cards.length + 1) !== cards.length;
      var card = useCard ? cards[st.step % (cards.length + 1)] : null;
      var prompt = card ? esc(card.q) : esc(DRILL_PROMPTS[st.step % DRILL_PROMPTS.length].replace('{t}', n));
      body = '<p class="q">' + prompt + '</p>' +
        (card && st.reveal ? '<div class="answer-box"><strong>Your answer:</strong> ' + esc(card.a || '(no answer saved)') + '</div>' : '') +
        '<div class="actions">' + (card && !st.reveal ? '<button class="btn primary" data-act="drill-reveal">Show answer</button>'
          : '<button class="btn primary" data-act="drill-got">I got it</button><button class="btn" data-act="drill-miss">Not yet</button>') + '</div>' +
        '<p class="muted small">' + (card ? 'One of your own questions.' : 'Be honest. A miss starts the streak over.') + '</p>';
    }
    return '<section class="drill" aria-live="polite"><div class="drill-top"><h3>Drill: 3 in a row</h3><span class="small muted">Topic ' + (pos + 1) + ' of ' + d.all.length + '</span></div>' + rail +
      '<div class="drill-card"><div class="drill-head"><span class="sec">' + esc(n) + (d.earlier.indexOf(n) > -1 ? ' (earlier material)' : '') + '</span>' + streak + '</div>' + body + '</div>' +
      fold('cards-' + t.key, 'Your own questions for ' + esc(n) + ' (' + cards.length + ')',
        (cards.length ? '<ul class="plain small">' + cards.map(function (cd, k) { return '<li><span>' + esc(cd.q) + '</span><button class="icon-btn" data-act="del-card" data-k="' + k + '" aria-label="Delete this question">✕</button></li>'; }).join('') + '</ul>' : '<p class="muted small">Add questions from your notes, the slides or a review sheet. They mix into the drill for this topic.</p>') +
        '<div class="card-form"><input type="text" id="card-q" placeholder="Question" aria-label="Question"><input type="text" id="card-a" placeholder="Answer" aria-label="Answer"><button class="btn small" data-act="add-card">Add question</button></div>') +
      '</section>';
  }

  function workGuide(c, t, today) {
    var it = t.item;
    return '<section class="test-card" style="--c:' + esc(c.color) + '">' +
      '<header class="test-head"><div><h3>' + esc(it.title) + '</h3><p class="muted">' + esc(fmtDate(it.date)) + (num(it.weight) ? '. Worth ' + round1(it.weight) + '% of your grade.' : '.') + '</p></div>' +
      '<p class="countdown">' + countdownText(it.date, today) + '</p></header>' +
      '<h4>Steps before it\'s due</h4>' + (t.steps.length ? '<ul class="plain">' + t.steps.map(function (i) {
        return '<li><label class="check"><input type="checkbox" data-done="' + i.id + '"' + (i.done ? ' checked' : '') + '> ' + esc(i.title) + '</label><span class="muted small">' + fmtShort(i.date) + '</span></li>';
      }).join('') + '</ul>' : '<p class="muted small">The syllabus lists no steps before this one.</p>') +
      '<p><label class="check"><input type="checkbox" data-done="' + it.id + '"' + (it.done ? ' checked' : '') + '> <strong>Turned in</strong></label></p></section>';
  }

  // Drill actions. Returns true when it handled the click.
  function drillAction(act, btn) {
    var c = cls(state.ui.guideClass); if (!c) return false;
    var targets = studyTargets(c), t = targets.find(function (x) { return x.key === state.ui.guideTest; });
    if (act === 'guide-class') { state.ui.guideClass = btn.dataset.cid; state.ui.guideTest = ''; save(); renderGuides(); return true; }
    if (act === 'guide-test') { state.ui.guideTest = btn.dataset.key; save(); renderGuides(); return true; }
    if (!t) return false;
    var st = studyState(t.key);
    var r = st.cur ? topicRec(st, st.cur) : null;
    switch (act) {
      case 'drill-topic': st.cur = btn.dataset.name; st.reveal = false; break;
      case 'drill-reveal': st.reveal = true; break;
      case 'drill-got': if (r) { r.streak++; if (r.streak >= 3) { r.streak = 3; r.cleared = true; } } st.step++; st.reveal = false; break;
      case 'drill-miss': if (r) { r.streak = 0; r.missed++; } st.step++; st.reveal = false; break;
      case 'drill-again': if (r) { r.streak = 0; r.cleared = false; } break;
      case 'drill-reset': if (!confirm('Start ' + t.item.title + ' over? This clears your streaks and misses for it. Your own questions are kept.')) return true; st.topics = {}; st.step = 0; st.cur = ''; break;
      case 'add-topic': var nt = ($('#new-topic').value || '').trim(); if (!nt) { $('#new-topic').focus(); return true; } if (st.custom.indexOf(nt) === -1 && t.topics.indexOf(nt) === -1) st.custom.push(nt); st.cur = nt; break;
      case 'del-topic': st.custom = st.custom.filter(function (x) { return x !== btn.dataset.name; }); if (st.cur === btn.dataset.name) st.cur = ''; break;
      case 'add-card':
        var q = ($('#card-q').value || '').trim(), an = ($('#card-a').value || '').trim();
        if (!q) { $('#card-q').focus(); return true; }
        (st.cards[st.cur] = st.cards[st.cur] || []).push({ q: q, a: an }); state.ui.open = state.ui.open || {}; state.ui.open['cards-' + t.key] = true; break;
      case 'del-card': (st.cards[st.cur] || []).splice(+btn.dataset.k, 1); break;
      default: return false;
    }
    save(); renderGuides();
    if (act === 'add-topic' && $('#new-topic')) $('#new-topic').focus();
    if (act === 'add-card' && $('#card-q')) $('#card-q').focus();
    return true;
  }

  // =====================================================================
  // 5. WHERE DO I STAND (grade calculator, policies, questionnaire)
  // =====================================================================
  function renderStand() {
    var el = $('#panel-stand');
    var cid = state.ui.standClass;
    if (!cls(cid)) cid = state.ui.standClass = state.classes[0].id;
    var c = cls(cid);
    var g = gradeCalc(c);
    var p = c.policies;

    var targets = ['A', 'B', 'C'].map(function (L) {
      var t = c.cutoffs[L];
      if (g.finalGrade != null) return '';
      var need = g.needed(t);
      var cls2 = need == null ? '' : need > 100 ? 'bad' : need <= 0 ? 'good' : need > 90 ? 'tight' : '';
      var text = need == null ? 'Enter weights first' : need > 100 ? 'Not reachable (needs ' + round1(need) + '%)' : need <= 0 ? 'Already locked in' : round1(need) + '%';
      return '<div class="target ' + cls2 + '"><span class="target-l">For an ' + L + ' (' + t + '%)</span><span class="target-v">' + text + '</span></div>';
    }).join('');
    var remainingName = g.remaining.length === 1 ? 'the ' + esc(g.remaining[0].name) : 'the remaining ' + round1(g.remW) + '% of the grade';

    el.innerHTML =
      '<div class="panel-head"><div><h2>What do I need on the final?</h2><p class="muted">Type your scores so far to see what you need on the rest.</p></div>' +
      '<div class="head-actions"><select id="stand-class">' + classOptions(cid) + '</select></div></div>' +

      '<section class="plain-card">' +
      '<div class="table-wrap"><table class="mini-table comp-table"><thead><tr><th>Graded part</th><th>Weight %</th><th>My scores so far <span class="muted small">(e.g. 85, 92, 17/20)</span></th><th>Drop lowest</th><th>Avg</th><th></th></tr></thead><tbody>' +
      c.components.map(function (x) {
        var avg = compAverage(x);
        return '<tr data-xid="' + x.id + '"><td><input type="text" data-xf="name" value="' + esc(x.name) + '"></td>' +
          '<td><input type="number" min="0" max="100" step="0.5" data-xf="weight" value="' + esc(x.weight) + '"></td>' +
          '<td><input type="text" data-xf="scores" value="' + esc(x.scores) + '" placeholder="not graded yet"></td>' +
          '<td><input type="number" min="0" max="10" step="1" data-xf="drop" value="' + esc(x.drop || 0) + '"></td>' +
          '<td class="avg">' + (avg == null ? '–' : round1(avg) + '%') + '</td>' +
          '<td><button class="icon-btn" data-act="del-comp" aria-label="Delete">✕</button></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<button class="btn small" data-act="add-comp">+ Add graded part</button>' +
      (Math.abs(g.total - 100) > 0.6 && g.total ? '<p class="small warn-text">⚠ Weights add up to ' + round1(g.total) + '%, not 100%.</p>' : '') +
      '<div class="result">' +
      (g.current != null ? '<p>Current grade on graded work: <strong>' + round1(g.current) + '% (' + letterFor(c, g.current) + ')</strong> across ' + round1(g.doneW) + '% of the course.</p>' : '<p class="muted">Enter at least one score to see your current grade.</p>') +
      (g.finalGrade != null ? '<p class="big">Final grade: <strong>' + round1(g.finalGrade) + '% (' + letterFor(c, g.finalGrade) + ')</strong></p>' :
        (g.total ? '<p>You need this average on ' + remainingName + ':</p><div class="targets">' + targets + '</div>' : '')) +
      '<p class="small muted">Grade cutoffs: A <input class="tiny-num" type="number" data-cut="A" value="' + c.cutoffs.A + '"> B <input class="tiny-num" type="number" data-cut="B" value="' + c.cutoffs.B + '"> C <input class="tiny-num" type="number" data-cut="C" value="' + c.cutoffs.C + '"></p>' +
      '</div></section><div class="folds">' +
      fold('attend', 'Attendance and late work',
      '<div class="counter"><span>Absences allowed</span><input class="tiny-num" type="number" min="0" data-pf="absAllowed" value="' + (p.absAllowed == null ? '' : p.absAllowed) + '" placeholder="?"></div>' +
      '<div class="counter"><span>Absences used</span><button class="icon-btn" data-act="abs-minus" aria-label="One fewer">−</button><strong class="abs-n">' + (p.absUsed || 0) + '</strong><button class="icon-btn" data-act="abs-plus" aria-label="One more">+</button></div>' +
      (p.absAllowed != null ? '<p class="' + ((p.absUsed || 0) >= p.absAllowed ? 'warn-text' : 'muted') + ' small">' + Math.max(0, p.absAllowed - (p.absUsed || 0)) + ' left before it costs you.</p>' : '') +
      '<div class="counter"><span>Late penalty % per day</span><input class="tiny-num" type="number" min="0" max="100" data-pf="latePerDay" value="' + (p.latePerDay == null ? '' : p.latePerDay) + '" placeholder="?"></div>' +
      (p.latePerDay != null ? '<p class="small">Turned in 1 day late, the best you can get is <strong>' + Math.max(0, 100 - p.latePerDay) + '%</strong>; 2 days: <strong>' + Math.max(0, 100 - 2 * p.latePerDay) + '%</strong>; 3 days: <strong>' + Math.max(0, 100 - 3 * p.latePerDay) + '%</strong>.</p>' : '') +
      (p.lateNote ? '<p class="small src">“' + esc(p.lateNote) + '”</p>' : '') +
      (p.sources && p.sources.length ? '<details class="small"><summary>Where these came from</summary>' + p.sources.map(function (s) { return '<p class="src">“' + esc(s) + '”</p>'; }).join('') + '</details>' : '')) +
      fold('checkin', 'Plan my week', renderQuestionnaire()) + '</div>';
  }

  function renderQuestionnaire() {
    var q = state.quiz;
    if (!cls(q.classId)) q.classId = state.ui.standClass;
    var c = cls(q.classId);
    var g = gradeCalc(c);
    var today = todayISO();
    var its = state.items.filter(function (i) { return i.classId === c.id && i.include && GRADED.indexOf(i.type) > -1; }).sort(byDate);
    var current = num(q.current) != null ? num(q.current) : (g.current != null ? round1(g.current) : null);
    var targetPct = { A: c.cutoffs.A, B: c.cutoffs.B, C: c.cutoffs.C }[q.target] || num(q.target) || c.cutoffs.B;
    var totalW = g.total || sum(its, function (i) { return num(i.weight) || 0; });
    var doneW = g.doneW || sum(its.filter(function (i) { return i.done; }), function (i) { return num(i.weight) || 0; });
    var share = totalW ? doneW / totalW : 0;
    var needed = current != null && share < 1 ? (targetPct - current * share) / (1 - share) : null;
    var upcoming = its.filter(function (i) { return !i.done && i.date && i.date >= today; });
    var next14 = upcoming.filter(function (i) { return daysBetween(today, i.date) <= 14; });
    var plan = planWeek(upcoming, num(q.hours));

    var out = '<div class="answers">' +
      '<div class="answer"><h4>Due in the next 2 weeks</h4>' + (next14.length ? '<ul class="plain">' + next14.map(function (i) {
        return '<li><span>' + esc(i.title) + '</span><span class="muted small">' + fmtDate(i.date) + ' · ' + daysBetween(today, i.date) + 'd</span></li>';
      }).join('') + '</ul>' : '<p class="muted small">Nothing due in the next 14 days' + (upcoming.length ? '. Next up: ' + esc(upcoming[0].title) + ' on ' + fmtDate(upcoming[0].date) : '') + '.</p>') + '</div>' +
      '<div class="answer"><h4>What you need on the rest</h4>' + (needed != null ?
        '<p class="big ' + (needed > 100 ? 'bad' : needed > 90 ? 'tight' : 'good') + '">' + (needed > 100 ? 'Out of reach (' + round1(needed) + '%)' : needed <= 0 ? 'You are already there' : round1(needed) + '% average') + '</p>' +
        '<p class="small muted">To finish at ' + targetPct + '% with ' + current + '% on the ' + round1(share * 100) + '% of the grade that is done.</p>'
        : '<p class="muted small">Enter your current grade and tick what is done.</p>') + '</div>' +
      '<div class="answer"><h4>Do first this week</h4>' + (plan.length ? '<ol>' + plan.map(function (p) {
        return '<li><strong>' + esc(p.item.title) + '</strong> <span class="muted small">(' + fmtDate(p.item.date) + (num(p.item.weight) ? ', ' + p.item.weight + '%' : '') + ')</span>' + (p.hours ? ' — about <strong>' + p.hours + ' h</strong>' : '') + '</li>';
      }).join('') + '</ol>' : '<p class="muted small">Nothing pressing in the next 10 days.</p>') + '</div></div>';

    return '<section class="questionnaire">' +
      '<div class="q-grid">' +
      '<label>Class<select id="q-class">' + classOptions(q.classId) + '</select></label>' +
      '<label>My current grade (%)<input type="number" min="0" max="100" step="0.1" id="q-current" value="' + esc(q.current) + '" placeholder="' + (g.current != null ? round1(g.current) + ' (from scores)' : 'e.g. 84') + '"></label>' +
      '<label>Grade I am aiming for<select id="q-target">' + ['A', 'B', 'C'].map(function (L) { return '<option' + (q.target === L ? ' selected' : '') + '>' + L + '</option>'; }).join('') + '</select></label>' +
      '<label>Hours I have this week<input type="number" min="0" max="80" step="0.5" id="q-hours" value="' + esc(q.hours) + '" placeholder="e.g. 6"></label>' +
      '</div>' +
      '<details class="done-list"' + (its.length < 16 ? ' open' : '') + '><summary>What is already done? <span class="muted small">(' + its.filter(function (i) { return i.done; }).length + ' of ' + its.length + ' ticked)</span></summary><div class="done-grid">' +
      its.map(function (i) { return '<label class="check"><input type="checkbox" data-done="' + i.id + '"' + (i.done ? ' checked' : '') + '> ' + esc(i.title) + ' <span class="muted small">' + fmtShort(i.date) + '</span></label>'; }).join('') +
      '</div></details>' + out +
      '<div class="ai-box"><p><strong>Want to talk it through?</strong> Copy your situation as a ready-made prompt and paste it into Claude or any AI chat. Nothing is sent from this page.</p>' +
      '<button class="btn primary" data-act="copy-prompt">Copy my situation as a prompt</button> <span class="copied" id="prompt-copied" hidden>Copied!</span></div>' +
      '</section>';
  }

  function planWeek(upcoming, hours) {
    var today = todayISO();
    var soon = upcoming.filter(function (i) { var d = daysBetween(today, i.date); return d <= 10 || (i.type === 'exam' && d <= 14); });
    soon.forEach(function (i) { i._score = (num(i.weight) || 3) / (daysBetween(today, i.date) + 1); });
    soon.sort(function (a, b) { return b._score - a._score; });
    soon = soon.slice(0, 5);
    var tot = sum(soon, function (i) { return i._score; });
    return soon.map(function (i) {
      return { item: i, hours: hours && tot ? Math.max(0.5, Math.round(hours * i._score / tot * 2) / 2) : null };
    });
  }

  function situationPrompt() {
    var q = state.quiz, c = cls(q.classId) || state.classes[0];
    var g = gradeCalc(c), today = todayISO();
    var its = state.items.filter(function (i) { return i.classId === c.id && i.include && GRADED.indexOf(i.type) > -1; }).sort(byDate);
    var lines = [];
    lines.push('I am a college student and want help planning how to do well in one of my classes. Here is my situation (today is ' + fmtDate(today, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + ').');
    lines.push('');
    lines.push('Class: ' + (c.name || 'my class'));
    if (c.components.length) lines.push('Grading breakdown: ' + c.components.map(function (x) {
      var avg = compAverage(x);
      return x.name + ' ' + x.weight + '%' + (x.drop ? ' (drop lowest ' + x.drop + ')' : '') + (avg != null ? ' [my average so far: ' + round1(avg) + '%]' : '');
    }).join('; '));
    var cur = num(q.current) != null ? num(q.current) : (g.current != null ? round1(g.current) : null);
    if (cur != null) lines.push('My current grade: ' + cur + '%');
    lines.push('Grade I am aiming for: ' + q.target + ' (' + (c.cutoffs[q.target] || '') + '%)');
    if (num(q.hours)) lines.push('Hours I have for this class this week: ' + q.hours);
    var p = c.policies;
    if (p.absAllowed != null) lines.push('Absences allowed: ' + p.absAllowed + ', used: ' + (p.absUsed || 0));
    if (p.latePerDay != null) lines.push('Late penalty: ' + p.latePerDay + '% per day');
    lines.push('');
    lines.push('Done so far: ' + (its.filter(function (i) { return i.done; }).map(function (i) { return i.title; }).join('; ') || 'nothing marked yet'));
    lines.push('Still to do (date, item, weight):');
    its.filter(function (i) { return !i.done; }).forEach(function (i) {
      lines.push('- ' + (i.date || 'no date') + ' — ' + i.title + ' (' + TYPE_LABEL[i.type] + (num(i.weight) ? ', ' + i.weight + '% of grade' : '') + ')');
    });
    lines.push('');
    lines.push('Please: 1) tell me honestly whether my goal is realistic, 2) give me a plan for this week and next, and 3) tell me which upcoming item matters most for my grade and how to prepare for it. Ask me questions if you need more detail.');
    return lines.join('\n');
  }

  // =====================================================================
  // 6. EXPORT & SHARE
  // =====================================================================
  function buildEvents() {
    var s = state.settings, ev = [];
    var alerts = s.alerts;
    function alarmsAllDay() {
      var a = [];
      if (alerts.week) a.push('-P6DT15H');   // 9 am, a week before
      if (alerts.day) a.push('-PT15H');      // 9 am the day before
      if (alerts.morning) a.push('PT8H');    // 8 am that day
      return a;
    }
    function alarmsTimed(start) {
      var a = [];
      if (alerts.week) a.push('-P7D');
      if (alerts.day) a.push('-P1D');
      if (alerts.morning) {
        var mins = +start.slice(0, 2) * 60 + +start.slice(3, 5) - 8 * 60;
        a.push(mins > 0 ? '-PT' + Math.floor(mins / 60) + 'H' + (mins % 60) + 'M' : '-PT1H');
      }
      return a;
    }
    liveItems().forEach(function (i) {
      var c = cls(i.classId);
      var timed = i.time && i.endTime && i.endTime > i.time;
      var graded = GRADED.indexOf(i.type) > -1;
      ev.push({
        uid: i.id + '@syllabus-sync', summary: (c.name ? c.name + ': ' : '') + i.title,
        description: TYPE_LABEL[i.type] + (num(i.weight) ? ' · ' + i.weight + '% of grade' : '') + (i.source ? '\nFrom syllabus: ' + i.source : '') + '\nMade with Syllabus Sync',
        category: TYPE_LABEL[i.type], date: i.date, endDate: i.type === 'break' ? i.endDate : '',
        allDay: !timed, start: i.time, end: i.endTime, busy: timed,
        alarms: graded ? (timed ? alarmsTimed(i.time) : alarmsAllDay()) : []
      });
    });
    planStudyBlocks().forEach(function (b) {
      ev.push({ uid: b.id + '@syllabus-sync', summary: className(b.classId) + ': ' + b.title, description: 'Spaced study session before ' + b.exam + '.\nMade with Syllabus Sync', category: 'Study', date: b.date, allDay: false, start: b.start, end: b.end, busy: true, alarms: ['-PT15M'] });
    });
    planStartBy().forEach(function (st) {
      ev.push({ uid: st.id + '@syllabus-sync', summary: className(st.classId) + ': ' + st.title, description: 'Start-by date so the big deadline does not sneak up.\nMade with Syllabus Sync', category: 'Start-by', date: st.date, allDay: true, busy: false, alarms: ['PT9H'] });
    });
    var t = state.term;
    if (t.start && t.end && t.end >= t.start) {
      state.classes.forEach(function (c) {
        c.meetings.forEach(function (m) {
          if (!m.days.length || !m.start || !m.end || m.end <= m.start) return;
          var blocked = breakDays(c.id);
          if (m.kind === 'office' ? !s.office : !s.meetings) return;
          var first = null;
          for (var d = t.start, n = 0; n < 7; d = addDays(d, 1), n++) { if (m.days.indexOf(dowCode(d)) > -1) { first = d; break; } }
          if (!first || first > t.end) return;
          var ex = Object.keys(blocked).filter(function (d2) { return d2 >= first && d2 <= t.end && m.days.indexOf(dowCode(d2)) > -1; }).sort();
          ev.push({
            uid: m.id + '@syllabus-sync', summary: (c.name || 'Class') + (m.kind === 'office' ? ' office hours' : (m.label && m.label !== 'Class' ? ' ' + m.label.toLowerCase() : '')),
            description: 'Made with Syllabus Sync', location: m.location, category: m.kind === 'office' ? 'Office hours' : 'Class',
            date: first, allDay: false, start: m.start, end: m.end, busy: m.kind !== 'office',
            rrule: 'FREQ=WEEKLY;BYDAY=' + m.days.join(',') + ';UNTIL=' + t.end.replace(/-/g, '') + 'T235959',
            exdates: ex
          });
        });
      });
    }
    return ev;
  }

  function renderExport() {
    var el = $('#panel-export');
    var s = state.settings;
    var ev = state.items.length ? buildEvents() : [];
    var count = function (cat) { return ev.filter(function (e) { return cat(e); }).length; };
    var nDue = count(function (e) { return ['Study', 'Start-by', 'Class', 'Office hours'].indexOf(e.category) === -1; });
    var nStudy = count(function (e) { return e.category === 'Study'; });
    var nStart = count(function (e) { return e.category === 'Start-by'; });
    var nMeet = count(function (e) { return e.category === 'Class' || e.category === 'Office hours'; });
    var noDate = state.items.filter(function (i) { return i.include && !i.date && cls(i.classId); }).length;
    var termMissing = !state.term.start || !state.term.end;

    el.innerHTML =
      '<div class="panel-head"><div><h2>Get your calendar</h2><p class="muted">One file with every class, for Google, Apple or Outlook.</p></div></div>' +
      (termMissing && s.meetings ? '<p class="small warn-text">⚠ Set your first and last day of classes in step 1 to include weekly meetings.</p>' : '') +
      (noDate ? '<p class="small warn-text">⚠ ' + noDate + ' row' + (noDate > 1 ? 's have' : ' has') + ' no date and will be left out. <button class="link" data-act="go-review">Fix in step 2</button></p>' : '') +
      '<p><button class="btn primary big-btn" data-act="download"' + (ev.length ? '' : ' disabled') + '>Download my calendar</button></p>' +
      '<p class="muted small">Includes ' + nDue + ' due dates' + (nMeet ? ', your weekly classes' : '') + (nStudy ? ', ' + nStudy + ' study sessions' : '') + (nStart ? ', ' + nStart + ' start-by reminders' : '') + '.</p>' +
      '<div class="folds">' +
      fold('how', 'How to add the file to my calendar',
      '<details><summary><strong>Google Calendar</strong> (computer, not the phone app)</summary><ol class="small"><li>Open calendar.google.com. Tip: first make a new calendar called "Semester" (Settings → Add calendar → Create new calendar) so you can remove it all in one click later.</li><li>Settings (gear) → <em>Import &amp; export</em> → <em>Import</em>.</li><li>Choose <code>my-semester.ics</code>, pick the calendar, click <em>Import</em>.</li><li>Google ignores reminders in imported files and uses your calendar\'s default notifications instead.</li></ol></details>' +
      '<details><summary><strong>Apple Calendar</strong> (Mac or iPhone)</summary><ol class="small"><li>Mac: double-click the file, or File → Import, then pick a calendar.</li><li>iPhone: open the downloaded file from Files or Mail and tap <em>Add All</em>.</li><li>Reminders in the file are kept.</li></ol></details>' +
      '<details><summary><strong>Outlook</strong></summary><ol class="small"><li>Outlook on the web: Calendar → <em>Add calendar</em> → <em>Upload from file</em> → choose the file and a calendar.</li><li>Outlook desktop: File → Open &amp; Export → Import/Export → <em>Import an iCalendar (.ics)</em>.</li></ol></details>' + '<p class="muted small">Changed something? Delete the old imported events first so nothing doubles up.</p>') +
      fold('opts', 'Choose what goes in it',
      '<label class="check"><input type="checkbox" checked disabled> Due dates and exams <span class="muted small">(' + nDue + ')</span></label>' +
      '<label class="check"><input type="checkbox" data-set="meetings"' + (s.meetings ? ' checked' : '') + '> Weekly class meetings <span class="muted small">(repeat weekly, skip breaks)</span></label>' +
      '<label class="check"><input type="checkbox" data-set="office"' + (s.office ? ' checked' : '') + '> Office hours</label>' +
      '<label class="check"><input type="checkbox" data-set="study.on"' + (s.study.on ? ' checked' : '') + '> Study sessions before each exam <span class="muted small">(' + nStudy + ')</span></label>' +
      (s.study.on ? '<div class="sub-settings"><label>Sessions per exam <select data-set="study.sessions">' + [2, 3, 4, 5, 6].map(function (n) { return '<option' + (s.study.sessions === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>' +
        '<label>Start time <input type="time" data-set="study.time" value="' + esc(s.study.time) + '"></label>' +
        '<label>Minutes <select data-set="study.minutes">' + [30, 45, 60, 90, 120].map(function (n) { return '<option' + (s.study.minutes === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>' +
        '<p class="muted small">Spaced out (1, 2, 4, 7… days before), skipping breaks and other exam days.</p></div>' : '') +
      '<label class="check"><input type="checkbox" data-set="startBy"' + (s.startBy ? ' checked' : '') + '> Start-by dates for papers and projects <span class="muted small">(outline, draft, final read: ' + nStart + ')</span></label>' +
      '<h3>Reminders</h3>' +
      '<label class="check"><input type="checkbox" data-set="alerts.week"' + (s.alerts.week ? ' checked' : '') + '> A week before</label>' +
      '<label class="check"><input type="checkbox" data-set="alerts.day"' + (s.alerts.day ? ' checked' : '') + '> The day before</label>' +
      '<label class="check"><input type="checkbox" data-set="alerts.morning"' + (s.alerts.morning ? ' checked' : '') + '> The morning of</label>') +
      fold('share', 'Share with friends',
      '<p class="small muted">Packs your dates, meeting times and weights into the link itself. No server: whoever opens it sees a copy. Syllabus text and your scores are not included.</p>' +
      '<button class="btn" data-act="make-link">Make my share link</button>' +
      '<div class="share-out" id="share-out" hidden><input type="text" readonly id="share-url" aria-label="Share link"><button class="btn small" data-act="copy-link">Copy</button></div>' + '<h3 class="section-title">Find times you are both free</h3>' +
      '<p class="small muted">Paste friends\' share links (one per line) to find times when everyone is out of class.</p>' +
      '<textarea id="compare-links" rows="3" placeholder="https://…#s=…">' + esc(state.compare) + '</textarea>' +
      '<button class="btn" data-act="compare">Find free times</button>' +
      '<div id="compare-out"></div>') + '</div>';
  }

  // ---------- share link encoding (no server) ----------
  function b64u(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    var s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function shareable() {
    return {
      v: 1, term: { start: state.term.start, end: state.term.end }, breaks: state.breaks.map(function (b) { return [b.label, b.start, b.end]; }),
      classes: state.classes.map(function (c) {
        return {
          id: c.id, n: c.name, c: c.color,
          m: c.meetings.map(function (m) { return [m.kind, m.label, m.days.join(','), m.start, m.end, m.location]; }),
          w: c.components.map(function (x) { return [x.name, x.weight, x.drop || 0]; }),
          p: [c.policies.absAllowed, c.policies.latePerDay, c.policies.lateNote]
        };
      }),
      items: state.items.filter(function (i) { return cls(i.classId); }).map(function (i) { return [i.classId, i.title, i.date, i.time, i.endTime, i.type, i.weight, i.include ? 1 : 0, i.endDate || '']; })
    };
  }
  function unshare(o) {
    var s = blankState();
    s.term = { start: o.term.start, end: o.term.end, auto: false };
    s.breaks = (o.breaks || []).map(function (b) { return { id: uid(), label: b[0], start: b[1], end: b[2] }; });
    s.classes = (o.classes || []).map(function (c) {
      var k = newClass(c.n);
      k.id = c.id; k.color = c.c || COLORS[0];
      k.meetings = (c.m || []).map(function (m) { return { id: uid(), kind: m[0], label: m[1], days: m[2] ? m[2].split(',') : [], start: m[3], end: m[4], location: m[5] || '', flags: [] }; });
      k.components = (c.w || []).map(function (x) { return { id: uid(), name: x[0], weight: x[1], drop: x[2], scores: '' }; });
      k.policies.absAllowed = c.p ? c.p[0] : null; k.policies.latePerDay = c.p ? c.p[1] : null; k.policies.lateNote = c.p ? c.p[2] || '' : '';
      return k;
    });
    s.items = (o.items || []).map(function (i) {
      return { id: uid(), classId: i[0], title: i[1], date: i[2], time: i[3], endTime: i[4], type: i[5], weight: i[6], include: !!i[7], endDate: i[8] || '', flags: [], source: '', done: false };
    });
    if (!s.classes.length) s.classes.push(newClass(''));
    return s;
  }
  function encodeState() {
    var bytes = new TextEncoder().encode(JSON.stringify(shareable()));
    if (window.CompressionStream) {
      var cs = new CompressionStream('deflate-raw');
      return new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer().then(function (buf) { return 'z' + b64u(new Uint8Array(buf)); });
    }
    return Promise.resolve('j' + b64u(bytes));
  }
  function decodeState(str) {
    var kind = str.charAt(0), bytes = unb64u(str.slice(1));
    var p = kind === 'z'
      ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer().then(function (b) { return new Uint8Array(b); })
      : Promise.resolve(bytes);
    return p.then(function (b) { return JSON.parse(new TextDecoder().decode(b)); });
  }
  function hashPart(link) {
    var m = /[#&]s=([A-Za-z0-9_-]+)/.exec(link);
    return m ? m[1] : null;
  }

  function busyGrid(st) {
    // 30-minute slots, Mon–Fri, 8:00–21:00
    var grid = {};
    st.classes.forEach(function (c) {
      c.meetings.forEach(function (m) {
        if (m.kind !== 'class' || !m.start || !m.end) return;
        var a = toMin(m.start), b = toMin(m.end);
        m.days.forEach(function (d) {
          for (var t = Math.floor(a / 30) * 30; t < b; t += 30) grid[d + t] = (grid[d + t] || []).concat(c.name);
        });
      });
    });
    return grid;
  }
  function toMin(hm) { return +hm.slice(0, 2) * 60 + +hm.slice(3, 5); }

  function runCompare() {
    var txt = $('#compare-links').value;
    state.compare = txt; save();
    var links = txt.split(/\s+/).map(hashPart).filter(Boolean);
    var out = $('#compare-out');
    if (!links.length) { out.innerHTML = '<p class="small warn-text">Paste at least one share link (it contains <code>#s=</code>).</p>'; return; }
    Promise.all(links.map(function (h) { return decodeState(h).then(unshare).catch(function () { return null; }); })).then(function (others) {
      var bad = others.filter(function (o) { return !o; }).length;
      others = others.filter(Boolean);
      var people = [{ name: 'You', grid: busyGrid(state) }].concat(others.map(function (o, k) { return { name: 'Friend ' + (k + 1), grid: busyGrid(o) }; }));
      var days = ['MO', 'TU', 'WE', 'TH', 'FR'], labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
      var html = '<p class="small">' + people.length + ' people' + (bad ? ' (' + bad + ' link' + (bad > 1 ? 's' : '') + ' could not be read)' : '') + '. <span class="free-key"></span> = everyone free.</p>' +
        '<div class="table-wrap"><table class="free-grid"><thead><tr><th></th>' + labels.map(function (l) { return '<th>' + l + '</th>'; }).join('') + '</tr></thead><tbody>';
      for (var t = 8 * 60; t < 21 * 60; t += 30) {
        html += '<tr><th>' + (t % 60 === 0 ? fmtTime(pad(t / 60) + ':00') : '') + '</th>' + days.map(function (d) {
          var busy = people.filter(function (p) { return p.grid[d + t]; });
          var title = busy.map(function (p) { return p.name + ': ' + p.grid[d + t].join(', '); }).join(' · ');
          return '<td class="' + (busy.length ? 'busy b' + Math.min(busy.length, 3) : 'free') + '" title="' + esc(title || 'Everyone free') + '"></td>';
        }).join('') + '</tr>';
      }
      out.innerHTML = html + '</tbody></table></div>';
    });
  }

  // ---------- render all ----------
  var RENDER = { setup: renderSetup, review: renderReview, semester: renderSemester, guides: renderGuides, stand: renderStand, export: renderExport };
  function renderAll() { RENDER[state.ui.tab](); updateFlagBadge(); }

  function loadSamples() {
    var hasData = state.items.length || state.classes.some(function (c) { return c.text.trim(); });
    if (hasData && !confirm('Load the sample syllabi? This replaces what you have now.')) return;
    var keepSettings = state.settings;
    state = blankState();
    state.settings = keepSettings;
    SAMPLES.forEach(function (s, i) {
      var c = newClass('');
      c.color = COLORS[i];
      c.text = s.text;
      state.classes.push(c);
    });
    state.classes.forEach(function (c) {
      var orig = window.confirm;
      window.confirm = function () { return true; };
      try { parseClass(c.id); } finally { window.confirm = orig; }
    });
    showTab('review');
  }

  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    ta.remove();
    return Promise.resolve();
  }

  // =====================================================================
  // Events (delegated)
  // =====================================================================
  document.addEventListener('click', function (e) {
    var tab = e.target.closest('.tabs [role=tab]');
    if (tab) { showTab(tab.dataset.tab); return; }
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var act = btn.dataset.act;
    var row = btn.closest('[data-id]'), card = btn.closest('[data-cid]');
    var item = row && state.items.find(function (i) { return i.id === row.dataset.id; });
    if (/^(guide-|drill-|add-topic|del-topic|add-card|del-card)/.test(act) && drillAction(act, btn)) return;
    switch (act) {
      case 'load-samples': loadSamples(); return;
      case 'goto': showTab(btn.dataset.to); $('#app').scrollIntoView(); return;
      case 'go-setup': showTab('setup'); return;
      case 'go-review': showTab('review'); return;
      case 'clear-all':
        if (!confirm('Delete all classes, dates and grades saved in this browser? This cannot be undone.')) return;
        state = blankState(); state.classes.push(newClass('')); save(); renderAll(); return;
      case 'add-class': var nc = newClass(''); nc.color = nextColor(); state.classes.push(nc); save(); renderSetup(); $('[data-cid="' + nc.id + '"] [data-file]').focus(); return;
      case 'remove-class':
        var rc = cls(card.dataset.cid);
        var n = state.items.filter(function (i) { return i.classId === rc.id; }).length;
        if (!confirm('Remove ' + (rc.name || 'this class') + (n ? ' and its ' + n + ' rows' : '') + '?')) return;
        state.classes = state.classes.filter(function (c) { return c !== rc; });
        state.items = state.items.filter(function (i) { return i.classId !== rc.id; });
        save(); renderAll(); return;
      case 'parse': parseClass(card.dataset.cid); return;
      case 'add-break': state.breaks.push({ id: uid(), label: 'No class', start: '', end: '' }); save(); renderSetup(); return;
      case 'del-break': var bid = btn.closest('[data-bid]').dataset.bid; state.breaks = state.breaks.filter(function (b) { return b.id !== bid; }); save(); renderSetup(); return;
      case 'ok': item.reviewed = true; save(); renderReview(); return;
      case 'ok-all': state.items.forEach(function (i) { if (cls(i.classId) && (state.ui.filterClass === 'all' || i.classId === state.ui.filterClass)) i.reviewed = true; }); save(); renderReview(); return;
      case 'del-row': state.items = state.items.filter(function (i) { return i !== item; }); save(); renderReview(); return;
      case 'add-row':
        var cid = state.ui.filterClass !== 'all' ? state.ui.filterClass : state.classes[0].id;
        var nid = uid(); state.items.push({ id: nid, classId: cid, title: 'New item', date: '', endDate: '', time: '', endTime: '', type: 'assignment', weight: null, include: true, flags: [], source: '', done: false, reviewed: true });
        save(); renderReview(); var inp = $('#panel-review tr[data-id="' + nid + '"] input[data-f=title]'); if (inp) { inp.focus(); inp.select(); } return;
      case 'add-meet': cls(card.dataset.cid).meetings.push({ id: uid(), kind: 'class', label: 'Class', days: [], start: '', end: '', location: '', flags: [] }); save(); renderReview(); return;
      case 'del-meet': var mc = cls(card.dataset.cid), mid = btn.closest('[data-mid]').dataset.mid; mc.meetings = mc.meetings.filter(function (m) { return m.id !== mid; }); save(); renderReview(); return;
      case 'print': window.print(); return;
      case 'add-comp': cls(state.ui.standClass).components.push({ id: uid(), name: 'New part', weight: '', drop: 0, scores: '' }); save(); renderStand(); return;
      case 'del-comp': var xc = cls(state.ui.standClass), xid = btn.closest('[data-xid]').dataset.xid; xc.components = xc.components.filter(function (x) { return x.id !== xid; }); save(); renderStand(); return;
      case 'abs-plus': case 'abs-minus':
        var pc = cls(state.ui.standClass).policies;
        pc.absUsed = Math.max(0, (pc.absUsed || 0) + (act === 'abs-plus' ? 1 : -1)); save(); renderStand(); return;
      case 'copy-prompt':
        copyText(situationPrompt()).then(function () { var c2 = $('#prompt-copied'); c2.hidden = false; setTimeout(function () { c2.hidden = true; }, 2500); });
        return;
      case 'download':
        var ics = ICS.build(buildEvents(), { calName: 'Semester (Syllabus Sync)' });
        download('my-semester.ics', ics, 'text/calendar;charset=utf-8');
        return;
      case 'make-link':
        encodeState().then(function (h) {
          var url = location.href.split('#')[0] + '#s=' + h;
          $('#share-out').hidden = false; $('#share-url').value = url; $('#share-url').select();
        });
        return;
      case 'copy-link': copyText($('#share-url').value).then(function () { btn.textContent = 'Copied!'; setTimeout(function () { btn.textContent = 'Copy'; }, 2000); }); return;
      case 'compare': runCompare(); return;
      case 'shared-replace':
        if (!confirm('Replace everything saved in this browser with the shared semester?')) return;
        state = Object.assign(pendingShared, { ui: state.ui }); state.ui.tab = 'semester';
        dismissBanner(); save(); showTab('semester'); return;
      case 'shared-compare':
        state.compare = (state.compare ? state.compare + '\n' : '') + location.href;
        state.ui.open = state.ui.open || {}; state.ui.open.share = true;
        dismissBanner(); save(); showTab('export'); runCompare(); return;
      case 'shared-dismiss': dismissBanner(); return;
    }
  });

  function setPath(obj, path, val) {
    var ks = path.split('.'), o = obj;
    for (var i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    o[ks[ks.length - 1]] = val;
  }

  function onField(e) {
    var t = e.target;
    var row, item;
    // Setup: class card fields
    if (t.dataset.f && t.closest('.class-card')) {
      var c = cls(t.closest('[data-cid]').dataset.cid);
      c[t.dataset.f] = t.value;
      if (t.dataset.f === 'color') t.closest('.class-card').style.setProperty('--c', t.value);
      save(); return;
    }
    if (t.id === 'term-start' || t.id === 'term-end') {
      state.term[t.id === 'term-start' ? 'start' : 'end'] = t.value; state.term.auto = false; save(); return;
    }
    if (t.dataset.bf) {
      var b = state.breaks.find(function (x) { return x.id === t.closest('[data-bid]').dataset.bid; });
      b[t.dataset.bf] = t.dataset.bf === 'classId' ? (t.value || null) : t.value;
      if (t.dataset.bf === 'start' && (!b.end || b.end < b.start)) { b.end = t.value; var endIn = t.closest('tr').querySelector('[data-bf=end]'); if (endIn) endIn.value = t.value; }
      save(); return;
    }
    // Review table
    if (t.dataset.f && (row = t.closest('tr[data-id]'))) {
      item = state.items.find(function (i) { return i.id === row.dataset.id; });
      var f = t.dataset.f;
      if (f === 'include') { item.include = t.checked; row.classList.toggle('off', !t.checked); }
      else if (f === 'weight') item.weight = num(t.value);
      else item[f] = t.value;
      if (f === 'date' || f === 'type') {
        if (f === 'date' && e.type === 'change') { item.reviewed = true; row.classList.remove('flag'); var fl = row.querySelector('.flags'); if (fl) fl.remove(); }
        if (f === 'type') { item.include = GRADED.indexOf(t.value) > -1 || item.include; row.querySelector('[data-f=include]').checked = item.include; }
      }
      if (f === 'classId') { var d0 = row.querySelector('.dot'); if (d0) d0.style.background = classColor(t.value); }
      save(); updateFlagBadge(); return;
    }
    // Meetings
    if ((t.dataset.mf || t.dataset.day) && t.closest('[data-mid]')) {
      var mc = cls(t.closest('[data-cid]').dataset.cid);
      var m = mc.meetings.find(function (x) { return x.id === t.closest('[data-mid]').dataset.mid; });
      if (t.dataset.day) {
        var set = m.days.filter(function (d) { return d !== t.dataset.day; });
        if (t.checked) set.push(t.dataset.day);
        m.days = DAYS.map(function (d) { return d[0]; }).filter(function (d) { return set.indexOf(d) > -1; });
      } else m[t.dataset.mf] = t.value;
      m.reviewed = true;
      save(); return;
    }
    // Review filters
    if (t.id === 'filter-class') { state.ui.filterClass = t.value; save(); renderReview(); return; }
    if (t.id === 'show-details') { state.ui.details = t.checked; save(); renderReview(); return; }
    // Guides
    if (t.id === 'guide-class') { state.ui.guideClass = t.value; save(); renderGuides(); return; }
    if (t.id === 'earlier-toggle') { var gc = cls(state.ui.guideClass), gt = gc && studyTargets(gc).find(function (x) { return x.key === state.ui.guideTest; }); if (gt) { studyState(gt.key).earlier = t.checked; save(); renderGuides(); } return; }
    if (t.dataset.gf === 'studyLink') { cls(t.dataset.cid).studyLink = t.value.trim(); save(); if (e.type === 'change') renderGuides(); return; }
    if (t.dataset.done) {
      var di = state.items.find(function (i) { return i.id === t.dataset.done; });
      di.done = t.checked; save();
      if (state.ui.tab === 'guides') renderGuides(); else renderStand();
      return;
    }
    // Stand
    if (t.id === 'stand-class') { state.ui.standClass = t.value; state.quiz.classId = t.value; state.quiz.current = ''; save(); renderStand(); return; }
    if (t.dataset.xf) {
      var xc = cls(state.ui.standClass), x = xc.components.find(function (k) { return k.id === t.closest('[data-xid]').dataset.xid; });
      x[t.dataset.xf] = t.dataset.xf === 'weight' ? num(t.value) : t.dataset.xf === 'drop' ? (num(t.value) || 0) : t.value;
      save(); if (e.type === 'change') rerenderKeepFocus(renderStand, t); return;
    }
    if (t.dataset.cut) { cls(state.ui.standClass).cutoffs[t.dataset.cut] = num(t.value) || 0; save(); if (e.type === 'change') rerenderKeepFocus(renderStand, t); return; }
    if (t.dataset.pf) { cls(state.ui.standClass).policies[t.dataset.pf] = t.value === '' ? null : num(t.value); save(); if (e.type === 'change') rerenderKeepFocus(renderStand, t); return; }
    if (t.id === 'q-class') { state.quiz.classId = t.value; state.quiz.current = ''; save(); rerenderKeepFocus(renderStand, t); return; }
    if (t.id === 'q-current' || t.id === 'q-hours' || t.id === 'q-target') {
      state.quiz[t.id.slice(2)] = t.value; save(); if (e.type === 'change') rerenderKeepFocus(renderStand, t); return;
    }
    // Export settings
    if (t.dataset.set) {
      var v = t.type === 'checkbox' ? t.checked : (t.tagName === 'SELECT' && /^\d+$/.test(t.value) ? +t.value : t.value);
      setPath(state.settings, t.dataset.set, v); save(); renderExport(); return;
    }
  }
  // Re-render a panel but put focus back on the same field (so Tab keeps working).
  function selectorFor(el) {
    if (!el || !el.closest || !el.closest('.panel')) return null;
    if (el.id) return '#' + el.id;
    var a = ['data-xf', 'data-cut', 'data-pf', 'data-act', 'data-done'].find(function (k) { return el.hasAttribute(k); });
    if (!a) return null;
    var rowEl = el.closest('[data-xid]');
    return (rowEl ? '[data-xid="' + rowEl.dataset.xid + '"] ' : '') + '[' + a + '="' + el.getAttribute(a) + '"]';
  }
  // Re-render after focus has moved (e.g. Tab), then put focus back where the user is.
  function rerenderKeepFocus(fn) {
    setTimeout(function () {
      var sel = selectorFor(document.activeElement);
      fn();
      var back = sel ? $(sel) : null;
      if (back) back.focus();
    }, 0);
  }
  document.addEventListener('change', function (e) {
    if (e.target.hasAttribute && e.target.hasAttribute('data-file')) { loadFile(e.target.closest('[data-cid]').dataset.cid, e.target.files[0]); return; }
    onField(e);
  });
  // Drag a file onto a class box. Dropping anywhere else does nothing (instead of leaving the page).
  ['dragover', 'drop'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') === -1) return;
      e.preventDefault();
      var card = e.target.closest && e.target.closest('.class-card');
      $$('.class-card.drag').forEach(function (x) { x.classList.remove('drag'); });
      if (type === 'dragover') { if (card) card.classList.add('drag'); }
      else if (card) loadFile(card.dataset.cid, e.dataTransfer.files[0]);
    });
  });
  document.addEventListener('toggle', function (e) {
    var k = e.target.dataset && e.target.dataset.fold;
    if (k && e.target.isConnected) { state.ui.open = state.ui.open || {}; state.ui.open[k] = e.target.open; save(); }
  }, true);
  document.addEventListener('input', function (e) {
    var t = e.target;
    // Only save on typing; heavy re-renders wait for "change".
    if (t.tagName === 'TEXTAREA' || t.type === 'text' || t.type === 'number' || t.type === 'url') onField(e);
  });

  // ---------- shared link on load ----------
  var pendingShared = null;
  function dismissBanner() {
    $('#share-banner').hidden = true; pendingShared = null;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
  }
  function checkHash() {
    var h = hashPart(location.hash);
    if (!h) return;
    decodeState(h).then(function (o) {
      pendingShared = unshare(o);
      var n = pendingShared.items.length;
      var b = $('#share-banner');
      b.innerHTML = '<p><strong>Someone shared their semester with you</strong> (' + pendingShared.classes.map(function (c) { return esc(c.name); }).join(', ') + ', ' + n + ' dates).</p>' +
        '<p><button class="btn primary" data-act="shared-compare">Compare free times with mine</button> <button class="btn" data-act="shared-replace">Open it as my semester</button> <button class="btn ghost" data-act="shared-dismiss">Ignore</button></p>';
      b.hidden = false;
    }).catch(function () {
      var b = $('#share-banner');
      b.innerHTML = '<p>That share link looks broken or cut off. <button class="btn ghost" data-act="shared-dismiss">OK</button></p>';
      b.hidden = false;
    });
  }

  // ---------- go ----------
  showTab(state.ui.tab && RENDER[state.ui.tab] ? state.ui.tab : 'setup');
  checkHash();
  window.addEventListener('hashchange', checkHash);

  // Exposed for tests/debugging only.
  window.SyllabusSync = { get state() { return state; }, buildEvents: buildEvents, planStudyBlocks: planStudyBlocks, planStartBy: planStartBy, gradeCalc: gradeCalc, situationPrompt: situationPrompt };
})();
