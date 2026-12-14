/*
 * Syllabus Sync: turns a syllabus file (PDF, Word .docx, or plain text) into text.
 * The file is read inside the browser and never uploaded. PDF files need the pdf.js
 * library, which is fetched from a public CDN only when a PDF is first chosen.
 */
(function (root) {
  'use strict';
  var PDF = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  var PDF_SRI = 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e';
  var MAX = 25 * 1024 * 1024;
  var loading = null;

  function loadPdfJs() {
    if (root.pdfjsLib) return Promise.resolve(root.pdfjsLib);
    if (!loading) {
      loading = new Promise(function (ok, fail) {
        var s = document.createElement('script');
        s.src = PDF + 'pdf.min.js'; s.integrity = PDF_SRI; s.crossOrigin = 'anonymous';
        s.onload = function () { root.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF + 'pdf.worker.min.js'; ok(root.pdfjsLib); };
        s.onerror = function () { loading = null; s.remove(); fail(new Error('Could not load the PDF reader. Check your internet, or paste the text instead.')); };
        document.head.appendChild(s);
      });
    }
    return loading;
  }

  // Rebuild lines from positioned text so table rows stay on one line.
  function pageLines(items) {
    var lines = [];
    items.forEach(function (it) {
      if (!it.str || !it.str.trim()) return;
      var x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
      var line = null;
      for (var i = lines.length - 1; i >= 0; i--) { if (Math.abs(lines[i].y - y) < h * 0.45) { line = lines[i]; break; } }
      if (!line) { line = { y: y, h: h, parts: [] }; lines.push(line); }
      line.parts.push({ x: x, end: x + (it.width || 0), s: it.str });
    });
    lines.sort(function (a, b) { return b.y - a.y; });
    var out = [], prevY = null;
    lines.forEach(function (l) {
      l.parts.sort(function (a, b) { return a.x - b.x; });
      var t = '', end = null;
      l.parts.forEach(function (p) {
        if (end !== null) { var gap = p.x - end; t += gap > l.h * 1.5 ? '    ' : gap > l.h * 0.12 ? ' ' : ''; }
        t += p.s; end = p.end;
      });
      if (prevY !== null && prevY - l.y > l.h * 2.2) out.push('');
      prevY = l.y;
      out.push(t);
    });
    // Web pages saved as PDF carry a print date and address on every page. Those are not due dates.
    return out.filter(function (l) {
      return !/^\s*\d{1,2}\/\d{1,2}\/\d{2,4},\s+\d{1,2}:\d{2}\s*[AP]M\b/i.test(l) && !/^\s*(https?|file):\/\/\S+(\s+\d+\/\d+)?\s*$/i.test(l);
    }).join('\n');
  }

  function readPdf(buf) {
    return loadPdfJs().then(function (lib) {
      return lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
    }).then(function (doc) {
      var pages = [], chain = Promise.resolve();
      for (var n = 1; n <= doc.numPages; n++) (function (k) {
        chain = chain.then(function () { return doc.getPage(k); }).then(function (p) { return p.getTextContent(); })
          .then(function (c) { pages.push(pageLines(c.items)); });
      })(n);
      return chain.then(function () { doc.destroy(); return pages.join('\n\n'); });
    }).catch(function (e) {
      if (e && e.name === 'PasswordException') throw new Error('That PDF is password protected. Paste the text instead.');
      if (e && e.name === 'InvalidPDFException') throw new Error('That PDF looks damaged. Try downloading it again.');
      throw e;
    });
  }

  // A .docx is a zip file. Find word/document.xml inside it and unzip just that part.
  function readDocx(buf) {
    var v = new DataView(buf), u = new Uint8Array(buf), dec = new TextDecoder();
    var bad = new Error('Could not read that Word file. Save it as a PDF, or paste the text.');
    var e = buf.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) return Promise.reject(bad);
    var count = v.getUint16(e + 10, true), p = v.getUint32(e + 16, true), data = null, method = 0;
    for (var i = 0; i < count && v.getUint32(p, true) === 0x02014b50; i++) {
      var nl = v.getUint16(p + 28, true);
      if (dec.decode(u.subarray(p + 46, p + 46 + nl)) === 'word/document.xml') {
        var off = v.getUint32(p + 42, true);
        var start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
        method = v.getUint16(p + 10, true);
        data = u.slice(start, start + v.getUint32(p + 20, true));
        break;
      }
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    if (!data || (method === 8 && !root.DecompressionStream)) return Promise.reject(bad);
    var xml = method === 8
      ? new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
      : Promise.resolve(dec.decode(data));
    return xml.then(function (x) {
      var W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      var doc = new DOMParser().parseFromString(x, 'application/xml');
      function kids(n) { return Array.prototype.slice.call(n.childNodes).filter(function (c) { return c.nodeType === 1; }); }
      function para(n) {
        return kids(n).map(function (c) {
          if (c.localName === 't') return c.textContent;
          if (c.localName === 'tab') return '    ';
          if (c.localName === 'br' || c.localName === 'cr') return '\n';
          if (/^(pPr|rPr|del|instrText)$/.test(c.localName)) return '';
          return para(c);
        }).join('');
      }
      function block(n) {
        return kids(n).map(function (c) {
          if (c.localName === 'p') return para(c);
          if (c.localName === 'tr') {
            return kids(c).filter(function (t) { return t.localName === 'tc'; })
              .map(function (t) { return block(t).replace(/\s*\n\s*/g, '; ').trim(); }).join('    ');
          }
          return /^(tbl|sdt|sdtContent|ins)$/.test(c.localName) ? block(c) : null;
        }).filter(function (t) { return t !== null; }).join('\n');
      }
      var body = doc.getElementsByTagNameNS(W, 'body')[0];
      if (!body) throw bad;
      return block(body);
    });
  }

  function read(file) {
    var name = file.name.toLowerCase(), job;
    if (file.size > MAX) return Promise.reject(new Error('That file is over 25 MB. Paste the text instead.'));
    if (/\.pdf$/.test(name) || file.type === 'application/pdf') job = file.arrayBuffer().then(readPdf);
    else if (/\.docx$/.test(name)) job = file.arrayBuffer().then(readDocx);
    else if (/\.(txt|md)$/.test(name) || file.type === 'text/plain') job = file.text();
    else return Promise.reject(new Error('Use a PDF, Word (.docx) or text file. For anything else, paste the text.'));
    return job.then(function (t) {
      if (t.replace(/\s/g, '').length < 40) throw new Error('No text found in that file. It may be a scanned picture, so paste or type the dates instead.');
      return t;
    });
  }

  root.SyllabusFiles = { read: read };
})(window);
