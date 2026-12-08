/*
 * Syllabus Sync — .ics (iCalendar, RFC 5545) writer.
 * Takes a plain list of event objects and returns calendar text.
 * Times are "floating" (no time zone), so they show at the same clock time
 * in whatever time zone the student's calendar uses.
 */
(function (root) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  // Fold lines at 75 octets (RFC 5545 §3.1), never splitting a UTF-8 character.
  function fold(line) {
    var enc = new TextEncoder();
    if (enc.encode(line).length <= 75) return line;
    var out = '', cur = '', len = 0, limit = 75;
    for (var ch of line) {
      var l = enc.encode(ch).length;
      if (len + l > limit) { out += cur + '\r\n '; cur = ''; len = 0; limit = 74; }
      cur += ch; len += l;
    }
    return out + cur;
  }

  function d8(iso) { return iso.replace(/-/g, ''); }
  function dt(iso, hm) { return d8(iso) + 'T' + hm.replace(':', '') + '00'; }
  function nextDay(iso) {
    var p = iso.split('-'), d = new Date(+p[0], +p[1] - 1, +p[2] + 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function stamp(now) { return (now || new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }

  /*
   * event: { uid, summary, description?, location?, category?, date, allDay, start?, end?,
   *          rrule?, exdates?: [iso], alarms?: ['-PT15H', ...], busy?: bool }
   */
  function build(events, opts) {
    opts = opts || {};
    var st = stamp(opts.now);
    var L = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Syllabus Sync//Semester Export//EN',
      'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + esc(opts.calName || 'My semester')
    ];
    events.forEach(function (ev) {
      L.push('BEGIN:VEVENT', 'UID:' + ev.uid, 'DTSTAMP:' + st);
      if (ev.allDay) {
        L.push('DTSTART;VALUE=DATE:' + d8(ev.date), 'DTEND;VALUE=DATE:' + d8(nextDay(ev.endDate || ev.date)));
      } else {
        L.push('DTSTART:' + dt(ev.date, ev.start), 'DTEND:' + dt(ev.date, ev.end));
      }
      if (ev.rrule) L.push('RRULE:' + ev.rrule);
      if (ev.exdates && ev.exdates.length) L.push('EXDATE:' + ev.exdates.map(function (d) { return dt(d, ev.start); }).join(','));
      L.push('SUMMARY:' + esc(ev.summary));
      if (ev.description) L.push('DESCRIPTION:' + esc(ev.description));
      if (ev.location) L.push('LOCATION:' + esc(ev.location));
      if (ev.category) L.push('CATEGORIES:' + esc(ev.category));
      L.push('TRANSP:' + (ev.busy ? 'OPAQUE' : 'TRANSPARENT'));
      (ev.alarms || []).forEach(function (t) {
        L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(ev.summary), 'TRIGGER:' + t, 'END:VALARM');
      });
      L.push('END:VEVENT');
    });
    L.push('END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }

  var api = { build: build, esc: esc, fold: fold };
  root.SyllabusICS = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
