/*
 * Syllabus Sync — rules-based syllabus parser.
 * Runs entirely in the browser (and in Node for tests). No network calls.
 *
 * Rule: nothing uncertain is silently guessed or dropped. Every row carries
 * its source line and a list of human-readable flags explaining any guess.
 */
(function (root) {
  'use strict';

  var MON3 = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  var NUMWORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  var DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  var WEEKDAY_WORD = /\b(mon(?:day)?s?|tue(?:s(?:day)?)?s?|wed(?:nesday|s)?s?|thu(?:r(?:s(?:day)?)?)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)\b\.?,?/gi;

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function valid(y, m, d) {
    var dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  }
  function toDate(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function fromDate(dt) { return iso(dt.getFullYear(), dt.getMonth() + 1, dt.getDate()); }
  function addDays(s, n) { var d = toDate(s); d.setDate(d.getDate() + n); return fromDate(d); }
  function mondayOf(s) { var d = toDate(s); var dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return fromDate(d); }
  function monthNum(s) { return MON3.indexOf(String(s).toLowerCase().slice(0, 3)) + 1; }
  function numWord(s) { s = String(s).toLowerCase(); return NUMWORDS[s] || parseInt(s, 10) || null; }

  // ---------- Dates ----------

  function findDates(line) {
    var found = [];
    var taken = [];
    function overlaps(s, e) { return taken.some(function (t) { return s < t[1] && e > t[0]; }); }
    function push(o) { found.push(o); taken.push([o.s, o.e]); }
    var m;

    var reMD = new RegExp('\\b' + MONTH + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?', 'gi');
    while ((m = reMD.exec(line))) {
      var mo = monthNum(m[1]), d = +m[2];
      if (!mo || d < 1 || d > 31) continue;
      var o = { s: m.index, e: m.index + m[0].length, m: mo, d: d, y: m[3] ? +m[3] : null };
      // "Mar 15-19" style ranges
      var tail = /^\s*(?:-|–|—|to|through|thru)\s*(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*[:\/\d])(?:,?\s+(\d{4})\b)?/i.exec(line.slice(o.e));
      if (tail && +tail[1] > d && +tail[1] <= 31) {
        o.rangeEnd = { m: mo, d: +tail[1] };
        if (tail[2] && !o.y) o.y = +tail[2];
        o.e += tail[0].length;
      }
      push(o);
    }

    var reDM = new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + MONTH + '\\b\\.?(?:,?\\s+(\\d{4})\\b)?', 'gi');
    while ((m = reDM.exec(line))) {
      var s = m.index, e = s + m[0].length;
      if (overlaps(s, e)) continue;
      var mo2 = monthNum(m[2]), d2 = +m[1];
      if (!mo2 || d2 < 1 || d2 > 31) continue;
      push({ s: s, e: e, m: mo2, d: d2, y: m[3] ? +m[3] : null });
    }

    var reISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
    while ((m = reISO.exec(line))) {
      if (overlaps(m.index, m.index + m[0].length)) continue;
      push({ s: m.index, e: m.index + m[0].length, m: +m[2], d: +m[3], y: +m[1] });
    }

    var reNum = /(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?/g;
    while ((m = reNum.exec(line))) {
      var s3 = m.index, e3 = s3 + m[0].length;
      var before = line[s3 - 1], after = line[e3];
      if (before && /[\d\/.$]/.test(before)) continue;
      if (after && /[\d\/]/.test(after)) continue;
      if (/^\s*(points?|pts|pages?|marks?)\b/i.test(line.slice(e3))) continue;
      if (overlaps(s3, e3)) continue;
      var mo3 = +m[1], d3 = +m[2];
      if (mo3 < 1 || mo3 > 12 || d3 < 1 || d3 > 31) continue;
      var y3 = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null;
      push({ s: s3, e: e3, m: mo3, d: d3, y: y3, numeric: true });
    }

    found.sort(function (a, b) { return a.s - b.s; });

    // Merge "3/15 - 3/19" or "Mar 30 - Apr 3" into one range.
    var merged = [];
    for (var i = 0; i < found.length; i++) {
      var cur = found[i], nxt = found[i + 1];
      if (nxt && !cur.rangeEnd && /^\s*(?:-|–|—|to|through|thru)\s*$/i.test(line.slice(cur.e, nxt.s))) {
        cur.rangeEnd = { m: nxt.m, d: nxt.d, y: nxt.y };
        cur.e = nxt.e;
        i++;
      }
      merged.push(cur);
    }
    return merged;
  }

  function detectYearContext(text, today) {
    var ctx = { seasonYear: null, season: null, docYear: null, today: today };
    var sm = /\b(spring|summer|fall|autumn|winter)\s*(?:semester|term|quarter|session)?\s*'?(20\d{2})\b/i.exec(text);
    if (sm) { ctx.season = sm[1].toLowerCase(); ctx.seasonYear = +sm[2]; }
    var counts = {}, best = null, m, re = /\b(20[2-4]\d)\b/g;
    while ((m = re.exec(text))) { counts[m[1]] = (counts[m[1]] || 0) + 1; }
    Object.keys(counts).forEach(function (y) { if (!best || counts[y] > counts[best]) best = y; });
    if (best) ctx.docYear = +best;
    return ctx;
  }

  // Returns { iso, assumed } or null if not a real date.
  function resolve(m, d, y, ctx) {
    var assumed = false;
    if (!y) {
      var base = ctx.seasonYear || ctx.docYear;
      if (base) {
        y = base;
        if (ctx.season === 'fall' || ctx.season === 'autumn') { if (m <= 2) y = base + 1; }
      } else {
        var t = ctx.today;
        y = t.getFullYear();
        var cand = new Date(y, m - 1, d);
        if (cand < new Date(t.getFullYear(), t.getMonth(), t.getDate() - 90)) y += 1;
        assumed = true;
      }
    }
    if (!valid(y, m, d)) return null;
    return { iso: iso(y, m, d), assumed: assumed };
  }

  // ---------- Classification ----------

  function classify(text) {
    var s = text.toLowerCase();
    if (/\bbreak\b(?!-even)|\bno\s+(regular\s+)?class(es)?\b|\bholiday\b|\brecess\b|\bno\s+school\b|\b(campus|university|college)\s+closed\b|\bclass(es)?\s+(cancel+ed|will\s+not\s+meet)/.test(s)) return 'break';
    var finalExam = /\bfinal\s+exam/.test(s) ||
      (/(^|\bthe\s+)\W*final\b/.test(s) && !/\bfinal\s+(project|paper|presentation|draft|report|portfolio|essay|version|read|grade)/.test(s));
    if (finalExam || /\b(mid-?terms?|exams?|examination|tests?)\b/.test(s)) {
      if (/\b(review|study\s+guide|prep|preparation|practice)\b/.test(s) && !/\bdue\b/.test(s)) return 'topic';
      return 'exam';
    }
    if (/\bquiz(zes)?\b/.test(s)) return 'quiz';
    if (/\bpresentations?\b/.test(s)) return 'presentation';
    if (/\bprojects?\b/.test(s)) return 'project';
    if (/\blab\s+reports?\b|\bresponses?\b|\bdiscussion\s+posts?\b/.test(s)) return 'assignment';
    if (/\b(papers?|essays?|reports?|thesis|portfolios?)\b/.test(s)) return 'paper';
    if (/\b(homework|hw\s*#?\s*\d*|assignments?|problem\s+sets?|psets?|labs?|worksheets?|due|submit)\b/.test(s)) return 'assignment';
    if (/\b(read|reading|readings|chapters?|ch\.\s*\d|pp\.)\b/.test(s)) return 'reading';
    return 'topic';
  }

  var TYPE_LABEL = { exam: 'Exam', quiz: 'Quiz', paper: 'Paper', project: 'Project', presentation: 'Presentation', assignment: 'Assignment', reading: 'Reading', topic: 'Class topic', break: 'No class' };

  // ---------- Times ----------

  var RE_TRANGE = /(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*(?:-|–|—|to|until)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/gi;

  function h24(h, ap) {
    if (!ap) return h;
    var pm = ap.charAt(0).toLowerCase() === 'p';
    if (h === 12) return pm ? 12 : 0;
    return pm ? h + 12 : h;
  }

  function findTimeRanges(line) {
    var out = [], m;
    RE_TRANGE.lastIndex = 0;
    while ((m = RE_TRANGE.exec(line))) {
      var hasColon = m[2] != null || m[5] != null;
      var sap = m[3], eap = m[6];
      if (!hasColon && !sap && !eap) continue;
      var sh = +m[1], sm = +(m[2] || 0), eh = +m[4], em = +(m[5] || 0);
      if (sh > 23 || eh > 23 || sm > 59 || em > 59) continue;
      var guessed = false;
      var end = h24(eh, eap), start;
      if (sap) {
        start = h24(sh, sap);
        if (!eap) { end = h24(eh, sap); if (end * 60 + em <= start * 60 + sm) end = h24(eh, /^a/i.test(sap) ? 'pm' : 'am'); }
      } else if (eap) {
        start = h24(sh, eap);
        if (start * 60 + sm >= end * 60 + em) start = h24(sh, /^p/i.test(eap) ? 'am' : 'pm');
      } else {
        // No am/pm anywhere: 1–7 o'clock is almost always afternoon.
        start = sh >= 1 && sh <= 7 ? sh + 12 : sh;
        end = eh >= 1 && eh <= 7 ? eh + 12 : eh;
        if (end * 60 + em <= start * 60 + sm && end + 12 < 24) end += 12;
        guessed = true;
      }
      if (end * 60 + em <= start * 60 + sm) continue;
      out.push({ s: m.index, e: m.index + m[0].length, start: pad(start) + ':' + pad(sm), end: pad(end) + ':' + pad(em), guessed: guessed });
    }
    return out;
  }

  var FULL_DAY = { mon: 'MO', tue: 'TU', wed: 'WE', thu: 'TH', fri: 'FR', sat: 'SA', sun: 'SU' };
  function parseDays(seg) {
    var set = {}, m;
    var reFull = /\b(mon|tue|wed|thu|fri|sat|sun)(?:days?|s|\.|(?:s?day)|(?:nesday|rsday|r|rs|urday|sday))?s?\b/gi;
    while ((m = reFull.exec(seg))) set[FULL_DAY[m[1].toLowerCase()]] = true;
    var reCompact = /\b((?:M|Tu|TU|Th|TH|T|W|R|F)(?:\s*\/?\s*(?:M|Tu|TU|Th|TH|T|W|R|F)){1,4})\b/g;
    while ((m = reCompact.exec(seg))) {
      var toks = m[1].replace(/[\s\/]/g, '').match(/Th|TH|Tu|TU|M|T|W|R|F/g) || [];
      toks.forEach(function (t) {
        var map = { M: 'MO', T: 'TU', Tu: 'TU', TU: 'TU', W: 'WE', R: 'TH', Th: 'TH', TH: 'TH', F: 'FR' };
        set[map[t]] = true;
      });
    }
    return ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'].filter(function (d) { return set[d]; });
  }

  function findLocation(seg) {
    var m = /\b([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?\s+(?:Hall|Building|Bldg\.?|Center|Centre|Library|Annex|Lab)(?:\s+[A-Z]?\d+[A-Za-z0-9-]*)?)/.exec(seg) ||
      /\b((?:room|rm\.?)\s*[a-z]?\d+[a-z0-9-]*|online|via zoom|zoom|microsoft teams)\b/i.exec(seg);
    return m ? m[1].trim() : '';
  }

  // ---------- Titles ----------

  function cleanTitle(line, spans) {
    var t = line;
    spans.slice().sort(function (a, b) { return b.s - a.s; }).forEach(function (sp) {
      t = t.slice(0, sp.s) + ' ' + t.slice(sp.e);
    });
    t = t.replace(/^\s*(?:week|wk)\.?\s*\d{1,2}\b\s*[:\-–—.)]?/i, ' ');
    t = t.replace(WEEKDAY_WORD, ' ');
    t = t.replace(/\(\s*\)/g, ' ');
    for (var i = 0; i < 3; i++) t = t.replace(/[,;:|]\s*(?=[,;:|]|$)/g, '');
    t = t.replace(/^[\s\-–—*•·|:;,.()\[\]#>]+|[\s\-–—*•·|:;,(\[]+$/g, '');
    t = t.replace(/\s{2,}/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
    if (t.length > 90) t = t.slice(0, 87).trim() + '…';
    return t;
  }

  // ---------- Grading ----------

  var GRADE_EXCLUDE = /\blate\b|per\s+day|each\s+day|a\s+day\b|deduct|penalt|\boff\b|curve|at\s+least|minimum|above|below|or\s+higher|cutoff|absence|tardy|extra\s+credit|plagiar|\bscale\b/i;
  var LABEL_PREFIX = /grade|grading|weight|breakdown|evaluat|calculat|assessment|distribution/i;

  function parseGradeLine(line, flagsOut) {
    if (GRADE_EXCLUDE.test(line)) return [];
    if (/\d+\s*[-–]\s*\d+\s*%/.test(line)) return []; // grade scale like A 90-100%
    if (/^\s*[A-F][+-]?\s*[:=\-–(]?\s*\d/.test(line)) return [];
    var comps = [];
    var segs = line.split(/;|\||\t|\s{3,}(?=\D)|,(?![^(]*\))/);
    segs.forEach(function (seg) {
      var pm = /(\d{1,3}(?:\.\d+)?)\s*%/.exec(seg);
      if (!pm) return;
      var w = +pm[1];
      if (w <= 0 || w > 100) return;
      var name = seg.replace(pm[0], ' ');
      var colon = name.indexOf(':');
      if (colon > -1 && LABEL_PREFIX.test(name.slice(0, colon))) name = name.slice(colon + 1);
      var each = /\beach\b/i.test(seg);
      var countM = /\b(two|three|four|five|six|\d)\s+(?:mid-?terms?|exams?|tests?|quizzes|papers?|essays?|projects?)/i.exec(seg);
      var flags = [];
      if (each && countM) { var n = numWord(countM[1]); if (n) { w = w * n; flags.push('Read as ' + pm[1] + '% each × ' + n); } }
      name = name.replace(/\([^)]*\b(drop|dropped|each|best|lowest)\b[^)]*\)/gi, ' ')
        .replace(/\.{2,}|…+/g, ' ')
        .replace(/\b(worth|of\s+(?:the|your)\s+(?:final|course|total)\s+grade|of\s+grade|each)\b/gi, ' ')
        .replace(/^[\s\-–—*•·|:;,.=]+|[\s\-–—*•·|:;,.=(]+$/g, '')
        .replace(/\s{2,}/g, ' ').trim();
      if (!name || name.length > 60 || !/[a-z]/i.test(name)) return;
      comps.push({ name: name, weight: w, flags: flags, source: line.trim() });
    });
    return comps;
  }

  function gradeKey(s) {
    var m = /\b(paper|essay|exam|midterm|quiz|project|lab\s+report|homework|hw|assignment|test)\s*#?\s*(\d+)\b/i.exec(s);
    if (!m) return null;
    var k = m[1].toLowerCase().replace(/\s+/g, ' ');
    if (k === 'hw') k = 'homework';
    return k + ' ' + m[2];
  }

  function assignWeights(items, comps) {
    var weighable = items.filter(function (it) {
      return ['exam', 'quiz', 'paper', 'project', 'presentation', 'assignment'].indexOf(it.type) > -1 &&
        !/\b(draft|assigned|workshop|review|begins?|conference|outline)\b/i.test(it.title);
    });
    var taken = {};
    // Specific components first (those with a number, then "final"/"midterm").
    var order = comps.slice().sort(function (a, b) { return score(b) - score(a); });
    function score(c) { return gradeKey(c.name) ? 3 : /final|midterm/i.test(c.name) ? 2 : 1; }
    order.forEach(function (c) {
      var key = gradeKey(c.name), matches;
      var lname = c.name.toLowerCase();
      if (key) {
        matches = weighable.filter(function (it) { return !taken[it._k] && gradeKey(it.title) === key; });
      } else {
        var ctype = classify(c.name);
        if (ctype === 'topic' || ctype === 'reading') ctype = /read/i.test(c.name) ? 'assignment' : ctype;
        matches = weighable.filter(function (it) {
          if (taken[it._k] || it.type !== ctype) return false;
          if (ctype === 'exam') {
            if (/final/.test(lname)) return /final/i.test(it.title);
            if (/midterm/.test(lname)) return !/final/i.test(it.title);
          }
          if (/\blab\b/.test(lname) && !/\blab\b/i.test(it.title)) return false;
          if (/\bhomework|\bhw\b/.test(lname) && !/\b(homework|hw)\b/i.test(it.title)) return false;
          return true;
        });
      }
      if (!matches.length) { c.matched = 0; return; }
      var each = Math.round((c.weight / matches.length) * 100) / 100;
      matches.forEach(function (it) {
        taken[it._k] = true;
        if (it.weight == null) {
          it.weight = each;
          if (matches.length > 1) it.notes.push('Weight: "' + c.name + '" ' + c.weight + '% split evenly over ' + matches.length + ' items');
        }
      });
      c.matched = matches.length;
    });
  }

  // Spring break, holidays etc. apply to every class; "no class this week" only to this one.
  function isCampusBreak(line) { return /\b(spring|fall|autumn|winter|thanksgiving|mid-?term|reading)\s+break\b|holiday|recess|\b(university|campus|college)\s+closed|labor day|memorial day|mlk|martin luther king|presidents'? day|veterans day/i.test(line); }

  // Tables often paste as one cell per line, leaving a date alone on its own line.
  // Join each lone date to its description: the next line, or the line before it when
  // the block ends on a date. Every joined row is flagged so the student checks it.
  function pairLoneDates(lines) {
    var out = { text: {}, skip: {}, above: false };
    function lone(l) {
      var d = findDates(l);
      if (!d.length) return false;
      var rest = l;
      d.slice().reverse().forEach(function (x) { rest = rest.slice(0, x.s) + ' ' + rest.slice(x.e); });
      return !/[a-z0-9]/i.test(rest.replace(/\b(mon|tues?|wed(nes)?|thu(rs?)?|fri|sat(ur)?|sun)(day)?\b|\band\b/gi, ''));
    }
    function partner(l) {
      if (l === undefined || !l.trim() || l.length > 160 || findDates(l).length || /^\s*(week|wk)\b/i.test(l)) return false;
      // "MWF 11:00-11:50" under a date is a meeting time, not something due.
      return !(findTimeRanges(l).length && classify(l) === 'topic');
    }
    for (var i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      var end = i;
      while (end + 1 < lines.length && lines[end + 1].trim()) end++;
      var last = lone(lines[end]);
      for (var j = i; j <= end; j++) {
        if (!lone(lines[j])) continue;
        var p = last ? j - 1 : j + 1;
        if (p < i || p > end || out.text[p] !== undefined || !partner(lines[p])) continue;
        out.text[p] = lines[j].trim() + '    ' + lines[p].trim();
        out.skip[j] = true;
        if (last) out.above = true;
      }
      i = end;
    }
    return out;
  }

  // ---------- Main ----------

  function parse(text, opts) {
    opts = opts || {};
    var today = opts.today ? toDate(opts.today) : new Date();
    today = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    text = String(text || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
    var lines = text.split('\n');
    var ctx = detectYearContext(text, today);
    var res = {
      className: '', items: [], components: [], meetings: [], breaks: [],
      policies: { absAllowed: null, latePerDay: null, lateNote: '', drops: [], sources: [] },
      termGuess: { start: '', end: '' }, notes: [],
      stats: { lines: 0, datedLines: 0, rows: 0, flagged: 0 }
    };
    var k = 0;

    // Class name: first course code, else first non-empty line.
    var code = /\b([A-Z]{2,5})\s?-?\s?(\d{3}[A-Z]?)\b/.exec(text);
    var firstLine = (lines.find(function (l) { return l.trim(); }) || '').trim();
    if (code) {
      var codeLine = lines.find(function (l) { return l.indexOf(code[0]) > -1; }) || '';
      var rest = codeLine.slice(codeLine.indexOf(code[0]) + code[0].length).replace(/^[\s:\-–—.]+/, '').split(/[(|·•,]| - | — /)[0].trim();
      res.className = code[1] + ' ' + code[2] + (rest && rest.length <= 40 && !/\d{4}/.test(rest) ? ': ' + rest : '');
    } else {
      res.className = firstLine.slice(0, 40);
    }

    // Pre-pass: term start/end and week anchor dates.
    var termStart = opts.termStart || '', lastClassDay = '';
    var weekDates = {};
    lines.forEach(function (raw) {
      var ds = findDates(raw);
      if (!ds.length) return;
      var r = resolve(ds[0].m, ds[0].d, ds[0].y, ctx);
      if (!r) return;
      if (/first\s+day\s+of\s+(class|classes|the\s+semester|semester|term)|class(es)?\s+(begin|start)|semester\s+(begins|starts)|term\s+(begins|starts)/i.test(raw) && !opts.termStart) termStart = r.iso;
      if (/last\s+day\s+of\s+(class|classes|instruction)|class(es)?\s+end\b|last\s+class\b/i.test(raw)) lastClassDay = r.iso;
      var wk = /^\s*(?:week|wk)\.?\s*(\d{1,2})\b/i.exec(raw);
      if (wk && !weekDates[+wk[1]]) weekDates[+wk[1]] = mondayOf(r.iso);
    });
    function weekDate(w) {
      if (weekDates[w]) return { iso: weekDates[w], how: 'Week ' + w + ' (from the date on its header)' };
      var known = Object.keys(weekDates).map(Number);
      if (known.length) {
        var w0 = known.reduce(function (a, b) { return Math.abs(b - w) < Math.abs(a - w) ? b : a; });
        return { iso: addDays(weekDates[w0], (w - w0) * 7), how: 'Week ' + w + ' (counted from Week ' + w0 + ')' };
      }
      if (termStart) return { iso: addDays(mondayOf(termStart), (w - 1) * 7), how: 'Week ' + w + ' (counted from the term start)' };
      return null;
    }

    var currentWeek = null;
    var ctxDate = null, ctxAge = 0;
    var prevLine = '';
    var gradeLines = [];

    function addItem(o) {
      o._k = ++k;
      if (!o.notes) o.notes = [];
      if (o.flags.length) res.stats.flagged++;
      res.items.push(o);
    }

    var paired = pairLoneDates(lines);
    lines.forEach(function (raw, idx) {
      if (paired.skip[idx]) return;
      var wasPaired = paired.text[idx] !== undefined;
      var line = (wasPaired ? paired.text[idx] : raw).replace(/\s+$/, '');
      if (!line.trim()) { prevLine = ''; ctxDate = null; return; }
      res.stats.lines++;
      var wk = /^\s*(?:week|wk)\.?\s*(\d{1,2})\b/i.exec(line);
      if (wk) { currentWeek = +wk[1]; ctxDate = null; }

      var dates = findDates(line);
      var resolved = [];
      dates.forEach(function (dt) {
        var r = resolve(dt.m, dt.d, dt.y, ctx);
        if (!r) return;
        var o = { span: dt, iso: r.iso, assumed: r.assumed };
        if (dt.rangeEnd) {
          var r2 = resolve(dt.rangeEnd.m, dt.rangeEnd.d, dt.rangeEnd.y || (dt.y || null), ctx);
          if (r2 && r2.iso >= r.iso) o.endIso = r2.iso;
        }
        resolved.push(o);
      });
      var times = findTimeRanges(line);
      var type = classify(line);
      var hasPct = /\d\s*%/.test(line);

      // ---- Policies ----
      var abs = /\b(\d+|one|two|three|four|five|six|seven|eight)\s+(?:unexcused\s+|unexplained\s+)?(?:absences?|missed\s+classes)\b/i.exec(line);
      if (abs && res.policies.absAllowed == null) { res.policies.absAllowed = numWord(abs[1]); res.policies.sources.push(line.trim()); }
      var late = /(\d{1,2})\s*%\s*(?:per|each|a|for\s+each)\s+(?:calendar\s+|school\s+|business\s+)?day/i.exec(line);
      if (late && res.policies.latePerDay == null) { res.policies.latePerDay = +late[1]; res.policies.sources.push(line.trim()); }
      else if (/\blate\b/i.test(line) && /(not\s+(be\s+)?accepted|letter\s+grade|per\s+day|each\s+day)/i.test(line) && !res.policies.lateNote) {
        res.policies.lateNote = line.trim(); res.policies.sources.push(line.trim());
      }
      if (/\bdrop(s|ped)?\b/i.test(line) && /\blowest\b/i.test(line)) {
        var cnt = /\b(\d|one|two|three|four)\s+lowest\b/i.exec(line) || /\blowest\s+(\d|one|two|three|four)\b/i.exec(line);
        var dtype = classify(line.replace(/\b(scores?|grades?)\b/gi, ''));
        if (/quiz/i.test(line)) dtype = 'quiz';
        else if (/homework|\bhw\b/i.test(line)) dtype = 'homework';
        else if (/response/i.test(line)) dtype = 'response';
        else if (/lab/i.test(line)) dtype = 'lab';
        res.policies.drops.push({ match: dtype, count: cnt ? numWord(cnt[1]) : 1, source: line.trim() });
      }

      // ---- Dated lines ----
      if (resolved.length) {
        res.stats.datedLines++;
        var spans = resolved.map(function (r) { return r.span; }).concat(times);
        var title = cleanTitle(line, spans);
        var headerOnly = title.replace(/\b(week|wk)\b\.?\s*\d*/gi, '').replace(/[^a-z]/gi, '').length < 3;
        if (headerOnly) { ctxDate = resolved[0].iso; ctxAge = 0; prevLine = line; return; }
        ctxDate = null;

        var series = resolved.length > 1 && resolved.every(function (r, i) {
          if (i === 0) return true;
          return /^[\s,;&]*(and\s*)?[\s,;&]*$/i.test(line.slice(resolved[i - 1].span.e, r.span.s));
        });
        var pctW = /(\d{1,3}(?:\.\d+)?)\s*%/.exec(line);
        resolved.forEach(function (r, i) {
          var flags = [];
          if (wasPaired) flags.push('The date was on a separate line — check it goes with this');
          if (r.assumed) flags.push('No year in the syllabus — assumed ' + r.iso.slice(0, 4));
          if (resolved.length > 1 && !series) flags.push('This line has ' + resolved.length + ' dates — check this is the right one');
          if (r.endIso && type !== 'break') flags.push('Date range (' + r.iso + ' to ' + r.endIso + ') — used the first day');
          var notes = type === 'topic' ? ['No assignment keyword, so it is treated as a class topic and left off the calendar'] : [];
          var t = times[0];
          if (t && t.guessed) flags.push('Time had no am/pm — guessed ' + t.start);
          var itemTitle = title || TYPE_LABEL[type];
          if (series && resolved.length > 1) itemTitle += ' (' + (i + 1) + ' of ' + resolved.length + ')';
          if (type === 'break') {
            res.breaks.push({ label: title || 'No class', start: r.iso, end: r.endIso || r.iso, source: line.trim(), global: isCampusBreak(line) });
          }
          addItem({
            title: itemTitle, date: r.iso, endDate: r.endIso || '', time: t ? t.start : '', endTime: t ? t.end : '',
            type: type, weight: pctW && !series && type !== 'break' && type !== 'topic' ? +pctW[1] : null,
            include: ['exam', 'quiz', 'paper', 'project', 'presentation', 'assignment'].indexOf(type) > -1,
            flags: flags, notes: notes, source: line.trim(), line: idx + 1
          });
        });
        // More work can be listed under the same date.
        if (wasPaired && !paired.above) { ctxDate = resolved[0].iso; ctxAge = 0; }
        prevLine = line;
        return;
      }

      // ---- Grading lines (no date, has %) ----
      if (hasPct) {
        var comps = parseGradeLine(line);
        if (comps.length) { gradeLines.push(line); res.components = res.components.concat(comps); }
        prevLine = line;
        return;
      }

      // ---- Meeting times (no date, has a time range) ----
      if (times.length) {
        var isOffice = /office\s+hours?|\bOH\b|student\s+hours/i.test(line) || /office\s+hours?|student\s+hours/i.test(prevLine);
        var lastEnd = 0;
        var labelM = /^\s*([A-Za-z][A-Za-z ]{1,20}):/.exec(line);
        times.forEach(function (t, ti) {
          var segBefore = line.slice(lastEnd, t.s);
          var nextStart = times[ti + 1] ? times[ti + 1].s : line.length;
          var segAfter = line.slice(t.e, nextStart);
          var days = parseDays(segBefore);
          if (!days.length) days = parseDays(segAfter.split(/,|;| and /)[0]);
          lastEnd = t.e;
          if (!days.length) return;
          var flags = [];
          if (t.guessed) flags.push('Time had no am/pm — guessed ' + t.start + '–' + t.end);
          var label = isOffice ? 'Office hours' : (labelM && !/office/i.test(labelM[1]) && labelM[1].trim().length < 20 ? labelM[1].trim() : 'Class');
          if (/^(class meetings?|meets|meeting times?|time|schedule|when)$/i.test(label)) label = 'Class';
          res.meetings.push({
            kind: isOffice ? 'office' : 'class', label: label, days: days, start: t.start, end: t.end,
            location: findLocation(segAfter) || findLocation(line), flags: flags, source: line.trim()
          });
        });
        prevLine = line;
        return;
      }

      // ---- Undated lines that name an assignment ----
      var big = ['exam', 'quiz', 'paper', 'project', 'presentation', 'assignment'].indexOf(type) > -1;
      var isPolicy = /\blate\b.*\b(lose|loses|penalt|deduct|accepted|grade)|\babsences?\b|\bwill\s+be\s+dropped\b/i.test(line);
      var isTBA = /\b(tba|tbd|to\s+be\s+(announced|determined)|finals?\s+week)\b/i.test(line);
      if (isPolicy) { prevLine = line; return; }
      if (big || (type === 'break' && currentWeek) || (type === 'reading' && currentWeek)) {
        var title2 = cleanTitle(line, times);
        // Inherit a date from a date-only line just above (PDF tables pasted as columns).
        if (ctxDate && ctxAge < 4 && !wk) {
          ctxAge++;
          addItem({
            title: title2 || TYPE_LABEL[type], date: ctxDate, endDate: '', time: '', endTime: '', type: type, weight: null,
            include: big, flags: ['Date taken from a line above — check it'], source: line.trim(), line: idx + 1
          });
          prevLine = line;
          return;
        }
        if (currentWeek && !isTBA && (wk || line.length <= 80)) {
          var wd = weekDate(currentWeek);
          if (type === 'break' && wd) {
            res.breaks.push({ label: title2 || 'No class', start: wd.iso, end: addDays(wd.iso, 4), source: line.trim(), global: isCampusBreak(line) });
          }
          addItem({
            title: title2 || TYPE_LABEL[type], date: wd ? wd.iso : '', endDate: '', time: '', endTime: '', type: type, weight: null,
            include: big,
            flags: [wd ? 'No exact date — estimated as the Monday of ' + wd.how : 'Listed under Week ' + currentWeek + ' but there is no date — set the term start and re-read, or type the date'],
            source: line.trim(), line: idx + 1
          });
          prevLine = line;
          return;
        }
        if (big && line.length <= 70 && /\b(tba|tbd|to\s+be\s+(announced|determined)|finals?\s+week|see\s+(canvas|schedule|blackboard)|due)\b/i.test(line)) {
          addItem({
            title: title2 || TYPE_LABEL[type], date: '', endDate: '', time: '', endTime: '', type: type, weight: null,
            include: big, flags: ['No date found — type it in, or delete this row if it is not a real assignment'],
            source: line.trim(), line: idx + 1
          });
        }
      }
      prevLine = line;
    });

    // Points-based grading fallback.
    if (!res.components.length) {
      var pts = [];
      lines.forEach(function (l) {
        if (findDates(l).length || GRADE_EXCLUDE.test(l)) return;
        var m = /^\s*[-*•]?\s*([A-Za-z][A-Za-z0-9 &'\/()-]{2,40}?)[\s.:\-–—]*(\d{2,4})\s*(?:points|pts)\b/i.exec(l);
        if (m && !/total/i.test(m[1])) pts.push({ name: m[1].trim(), pts: +m[2], source: l.trim() });
      });
      var tot = pts.reduce(function (a, p) { return a + p.pts; }, 0);
      if (pts.length >= 2 && tot > 0) {
        res.components = pts.map(function (p) {
          return { name: p.name, weight: Math.round(p.pts / tot * 1000) / 10, flags: ['Converted from ' + p.pts + ' of ' + tot + ' points'], source: p.source };
        });
      }
    }

    // Drop-lowest policies onto components.
    res.components.forEach(function (c) {
      c.drop = 0;
      res.policies.drops.forEach(function (d) {
        var n = c.name.toLowerCase();
        if ((d.match === 'quiz' && /quiz/.test(n)) || (d.match === 'homework' && /homework|\bhw\b/.test(n)) ||
            (d.match === 'response' && /response/.test(n)) || (d.match === 'lab' && /\blab/.test(n)) ||
            (d.source === c.source)) c.drop = d.count;
      });
    });
    var total = res.components.reduce(function (a, c) { return a + c.weight; }, 0);
    if (res.components.length && Math.abs(total - 100) > 0.6) {
      res.notes.push('Grade weights add up to ' + Math.round(total * 10) / 10 + '%, not 100% — check the grading table.');
    }

    assignWeights(res.items, res.components);
    res.items.forEach(function (it) { delete it._k; });

    // Term guess.
    var dated = res.items.filter(function (i) { return i.date; }).map(function (i) { return i.date; }).sort();
    res.termGuess.start = termStart || dated[0] || '';
    res.termGuess.end = lastClassDay || dated[dated.length - 1] || '';
    res.termGuess.fromText = { start: !!termStart, end: !!lastClassDay };

    // Dedupe meetings.
    var seen = {};
    res.meetings = res.meetings.filter(function (m) {
      var key = m.kind + m.days.join() + m.start + m.end;
      if (seen[key]) return false;
      seen[key] = true; return true;
    });

    res.stats.rows = res.items.length;
    return res;
  }

  var api = {
    parse: parse, findDates: findDates, classify: classify, findTimeRanges: findTimeRanges, parseDays: parseDays,
    addDays: addDays, mondayOf: mondayOf, toDate: toDate, fromDate: fromDate, DAY_CODES: DAY_CODES, TYPE_LABEL: TYPE_LABEL
  };
  root.SyllabusParser = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
