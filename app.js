/*
 * Quiz da PDF
 * Legge un PDF nel browser (pdf.js da CDN) e crea domande di completamento
 * e vero/falso usando SOLO frasi presenti nel testo.
 * Nessun dato viene inviato a un server. Nessuna chiave o segreto nel codice.
 */
(function (global) {
  'use strict';

  /* =====================================================================
   *  MOTORE (funzioni pure, testabili anche senza browser)
   * ===================================================================== */

  var STOPWORDS = new Set((
    'a ad ai al alla alle allo anche avere aveva avevano avevi avuto che chi ci ' +
    'con cosa come da dal dai dalla dalle dallo davanti dei del della delle dello ' +
    'dentro dopo dove due e ed era erano essere fra gli ha hanno hai ho i il in ' +
    'infatti inoltre io la le lei lo loro ma me mi mia mie mio nei nel nella nelle ' +
    'nello noi non nostra nostro o ogni per perché percio perciò più poco poi ' +
    'prima qua quale quali quando quanto quella quelle quelli quello questa queste ' +
    'questi questo qui quindi se sei senza si sia siamo siete sono sopra sotto sta ' +
    'stato su sua sue suo sui sul sulla sulle sullo tra tre tu tua tue tuo tutti ' +
    'tutto un una uno vi voi vostra vostro mentre tuttavia cio cioè viene vengono ' +
    'venga fatto fare molto molti molte sempre ancora già solo così cui ne ' +
    'attraverso durante verso entro secondo mediante grazie invece allora dunque ' +
    'poiché affinché soprattutto qualcosa qualcuno ciascuno nessuno '
  ).split(/\s+/).filter(Boolean));

  var TOKEN_RE = /[A-Za-zÀ-ÖØ-öø-ÿ]+(?:['’][A-Za-zÀ-ÖØ-öø-ÿ]+)*|\d+(?:[.,]\d+)?/g;

  function makeRng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(list, rng) {
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
    return list;
  }

  function fixLigatures(s) {
    var map = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' };
    return String(s)
      .replace(/\u00ad/g, '')
      .replace(/[\uFB00-\uFB06]/g, function (ch) {
        if (map[ch]) return map[ch];
        var low = ch.toLowerCase();
        return map[low] || ch;
      });
  }

  /* Ricostruisce il testo di una pagina dagli elementi restituiti da pdf.js. */
  function textContentToPageText(items) {
    var out = '';
    var lastY = null;
    var lastH = 10;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (typeof item.str !== 'string' || item.str.length === 0) {
        if (item.hasEOL) out += '\n';
        continue;
      }
      var t = Array.isArray(item.transform) ? item.transform : null;
      var y = t ? t[5] : null;
      var h = typeof item.height === 'number' && item.height > 0 ? item.height : null;
      if (out && y !== null && lastY !== null && out.charAt(out.length - 1) !== '\n') {
        var tol = Math.max(2, (h || lastH || 10) * 0.55);
        if (Math.abs(y - lastY) > tol) out += '\n';
      }
      out += item.str;
      if (item.hasEOL) out += '\n';
      if (y !== null) lastY = y;
      if (h) lastH = h;
    }
    return out;
  }

  function cleanLine(line) {
    return fixLigatures(String(line))
      .replace(/\s+/g, ' ')
      .replace(/^[•●▪■◦·*\-–—]\s+/, '')
      .trim();
  }

  function isPageFurniture(line) {
    return /^\d{1,4}$/.test(line) ||
      /^pag(ina|\.)?\s*\d+(\s*(di|\/)\s*\d+)?$/i.test(line) ||
      /^\d{1,4}\s*\/\s*\d{1,4}$/.test(line);
  }

  function pagesToLines(pages) {
    var lines = [];
    for (var p = 0; p < pages.length; p++) {
      var rawLines = String(pages[p]).split(/\r?\n/);
      for (var i = 0; i < rawLines.length; i++) {
        var line = cleanLine(rawLines[i]);
        if (!line) continue;
        if (isPageFurniture(line)) continue;
        lines.push(line);
      }
    }
    return lines;
  }

  var NAMED_HEADING = /^(capitolo|unit[aà]|lezione|sezione|paragrafo|modulo|parte|tema|argomento|appendice|scheda|approfondimento)\s+([0-9]+|[ivxlcdm]+|[a-z])\b/i;

  function isHeading(line) {
    var len = line.length;
    if (len < 3 || len > 90) return false;
    var words = line.split(' ');
    if (words.length > 12) return false;
    var letters = (line.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;
    if (letters < 3) return false;

    var alpha = line.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, '');
    var upper = line.replace(/[^A-ZÀ-ÖØ-Þ]/g, '');
    var capsRatio = alpha.length ? upper.length / alpha.length : 0;

    // Una riga che finisce come una frase non è un titolo (tranne se è tutta maiuscola).
    if (/[.!?,;]$/.test(line) && capsRatio < 0.8) return false;

    var core = line.replace(/[:.\s]+$/, '').trim();

    // 1) Titoli con parola chiave: "Capitolo 3", "Unità 2 - La cellula", "Lezione 4"
    if (NAMED_HEADING.test(core) && words.length <= 10) return true;

    // 2) Titoli numerati: "1. Titolo", "2) Titolo", "1.2 Titolo", "IV. Titolo"
    if (words.length <= 11) {
      if (/^\d+[.)]\s+\S/.test(core)) return true;
      if (/^\d+(?:\.\d+)+\.?\s+\S/.test(core)) return true;
      if (/^[IVXLCDM]+[.)]\s+\S/.test(core)) return true;
    }

    // 3) Titoli tutti in maiuscolo: "LA CELLULA"
    if (capsRatio >= 0.85 && alpha.length >= 4 && words.length <= 10 && len <= 70) return true;

    return false;
  }

  function joinLines(lines) {
    var out = '';
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!out) { out = line; continue; }
      if (/[a-zà-öø-ÿ]-$/.test(out) && /^[a-zà-öø-ÿ]/.test(line)) {
        out = out.slice(0, -1) + line;
      } else {
        out += ' ' + line;
      }
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  function rawSplitSentences(text) {
    var flat = String(text).replace(/\s+/g, ' ').trim();
    if (!flat) return [];
    return flat
      .split(/(?<=[.!?])\s+(?=[A-ZÀ-ÖØ-Þ«"“(])/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  function countLetters(text) {
    return (String(text).match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;
  }

  function isValidSentence(s) {
    if (!s || s.length < 45 || s.length > 230) return false;
    if (!/^[A-ZÀ-ÖØ-Þ«"“(]/.test(s)) return false;
    var core = s.replace(/[»"”]+$/, '');
    if (!/[.!?]$/.test(core)) return false;
    if (/https?:|www\.|@/.test(s)) return false;
    if (/___/.test(s)) return false;
    var letters = countLetters(s);
    if (letters < 20) return false;
    if (letters / s.length < 0.72) return false;
    var words = s.split(/\s+/);
    if (words.length < 8 || words.length > 34) return false;
    if (/\b(figura|tabella|pagina)\s+\d+/i.test(s)) return false;
    var contentWords = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i].replace(/^[^\wÀ-ÖØ-öø-ÿ]+|[.,;:!?»"”)]+$/g, '');
      if (/^[A-Za-zÀ-ÖØ-öø-ÿ]{4,}$/.test(w) && !STOPWORDS.has(w.toLowerCase())) contentWords++;
    }
    return contentWords >= 2;
  }

  function fallbackParts(text) {
    var flat = String(text).replace(/\s+/g, ' ').trim();
    if (!flat) return [];
    var sents = rawSplitSentences(flat);
    var total = flat.length;
    if (total < 1500 || sents.length < 6) return [{ title: 'Testo completo', content: flat }];
    var n = Math.min(6, Math.max(2, Math.round(total / 1800)));
    var target = total / n;
    var parts = [];
    var cur = [];
    var curLen = 0;
    for (var i = 0; i < sents.length; i++) {
      var s = sents[i];
      cur.push(s);
      curLen += s.length + 1;
      var remaining = sents.length - i - 1;
      var partsLeft = n - parts.length;
      if (parts.length < n - 1 && curLen >= target && remaining >= partsLeft) {
        parts.push(cur);
        cur = [];
        curLen = 0;
      }
    }
    if (cur.length) parts.push(cur);
    return parts.map(function (arr, idx) {
      return { title: 'Parte ' + (idx + 1), content: arr.join(' ') };
    });
  }

  /* Divide il documento in capitoli/sezioni usando i titoli trovati nel testo. */
  function buildSections(pages) {
    var lines = pagesToLines(pages);
    var allText = joinLines(lines);
    var raw = [];
    var current = null;
    var preamble = [];

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (isHeading(line)) {
        if (current) raw.push(current);
        current = { title: line.replace(/[:.\s]+$/, '').trim(), lines: [] };
      } else if (current) {
        current.lines.push(line);
      } else {
        preamble.push(line);
      }
    }
    if (current) raw.push(current);

    var sections = raw.map(function (sec) {
      return { title: sec.title, content: joinLines(sec.lines) };
    });
    var preText = joinLines(preamble);

    if (sections.length === 0) {
      sections = fallbackParts(allText);
    } else {
      if (preText.length >= 200) {
        sections.unshift({ title: 'Introduzione', content: preText });
      } else if (preText.length > 0) {
        sections[0].content = joinLines([preText, sections[0].content]);
      }
      // Unisce le sezioni troppo piccole (solo titolo o poche parole) alla precedente.
      var merged = [];
      for (var k = 0; k < sections.length; k++) {
        var sec = sections[k];
        if (sec.content.length < 140) {
          if (merged.length) merged[merged.length - 1].content = joinLines([merged[merged.length - 1].content, sec.content]);
          continue;
        }
        merged.push(sec);
      }
      sections = merged.length ? merged : fallbackParts(allText);
    }

    // Titoli duplicati: aggiunge un numero.
    var seen = {};
    for (var m = 0; m < sections.length; m++) {
      var title = sections[m].title || 'Sezione';
      if (seen[title]) {
        seen[title] += 1;
        title = title + ' (' + seen[title] + ')';
      } else {
        seen[title] = 1;
      }
      sections[m].title = title;
    }

    var totalChars = 0;
    for (var n = 0; n < sections.length; n++) totalChars += sections[n].content.length;

    return { sections: sections, totalChars: totalChars, allText: allText };
  }

  /* ------------------------- Vocabolario e domande ------------------------- */

  function tokenize(text) {
    var out = [];
    TOKEN_RE.lastIndex = 0;
    var m;
    while ((m = TOKEN_RE.exec(text))) {
      out.push({ text: m[0], start: m.index, end: m.index + m[0].length, index: out.length });
    }
    return out;
  }

  var LOWER_WORD = /^[a-zà-öø-ÿ]+$/;
  var PROPER_WORD = /^[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]+$/;
  var DIGIT_START = /^\d/;

  function isAllCaps(word) {
    return word.length > 1 && word === word.toUpperCase() && /[A-ZÀ-ÖØ-Þ]/.test(word);
  }

  function buildVocabulary(sentences) {
    var words = new Map();
    var numbers = new Set();
    for (var s = 0; s < sentences.length; s++) {
      var toks = tokenize(sentences[s]);
      for (var i = 0; i < toks.length; i++) {
        var text = toks[i].text;
        if (DIGIT_START.test(text)) {
          if (text.length <= 8) numbers.add(text);
          continue;
        }
        if (/['’]/.test(text)) continue;
        if (text.length < 4) continue;
        if (isAllCaps(text)) continue;
        var lower = text.toLowerCase();
        if (STOPWORDS.has(lower)) continue;
        var entry = words.get(lower);
        if (!entry) {
          entry = { lower: lower, normal: null, normalCount: 0, proper: null, properCount: 0 };
          words.set(lower, entry);
        }
        if (LOWER_WORD.test(text)) {
          entry.normal = text;
          entry.normalCount++;
        } else if (i > 0 && PROPER_WORD.test(text)) {
          entry.proper = text;
          entry.properCount++;
        }
      }
    }
    return { words: words, numbers: numbers };
  }

  /* Parole (o numeri) della frase che possono diventare la parte da indovinare. */
  function candidateTokens(sentence) {
    var toks = tokenize(sentence);
    var counts = new Map();
    for (var i = 0; i < toks.length; i++) {
      var low = toks[i].text.toLowerCase();
      counts.set(low, (counts.get(low) || 0) + 1);
      // Conta anche la parte dopo l'apostrofo: "dell'energia" contiene "energia".
      var pieces = low.split(/['’]/);
      for (var p = 1; p < pieces.length; p++) {
        if (pieces[p]) counts.set(pieces[p], (counts.get(pieces[p]) || 0) + 1);
      }
    }
    var out = [];
    for (var j = 1; j < toks.length; j++) {
      var t = toks[j];
      var text = t.text;
      if (counts.get(text.toLowerCase()) !== 1) continue;
      if (DIGIT_START.test(text)) {
        if (text.length <= 8) out.push({ tok: t, kind: 'number' });
        continue;
      }
      if (/['’]/.test(text)) continue;
      if (text.length < 5) continue;
      if (isAllCaps(text)) continue;
      if (STOPWORDS.has(text.toLowerCase())) continue;
      if (LOWER_WORD.test(text)) out.push({ tok: t, kind: 'normal' });
      else if (PROPER_WORD.test(text)) out.push({ tok: t, kind: 'proper' });
    }
    return out;
  }

  /* Insieme delle parole della frase (minuscole), comprese le parole dopo l'apostrofo. */
  function sentenceWordSet(toks) {
    var set = new Set();
    for (var i = 0; i < toks.length; i++) {
      var low = toks[i].text.toLowerCase();
      set.add(low);
      var pieces = low.split(/['’]/);
      for (var p = 1; p < pieces.length; p++) {
        if (pieces[p]) set.add(pieces[p]);
      }
    }
    return set;
  }

  function commonPrefix(a, b) {
    var n = 0;
    var len = Math.min(a.length, b.length);
    while (n < len && a.charAt(n) === b.charAt(n)) n++;
    return n;
  }

  function poolForKind(vocab, kind, blockedLower) {
    var map = new Map();
    vocab.words.forEach(function (e) {
      if (blockedLower.has(e.lower)) return;
      var display = kind === 'proper' ? e.proper : e.normal;
      if (!display) return;
      if (!map.has(e.lower)) map.set(e.lower, display);
    });
    return Array.from(map.values());
  }

  function pickWordDistractors(vocab, kind, keyword, sentenceLower, n, rng) {
    var kwLower = keyword.toLowerCase();
    var blocked = new Set(sentenceLower);
    blocked.add(kwLower);
    var pool = poolForKind(vocab, kind, blocked).filter(function (w) {
      return commonPrefix(w.toLowerCase(), kwLower) < 3;
    });
    // Preferisce parole di lunghezza simile alla risposta giusta.
    var byLen = pool.filter(function (w) { return Math.abs(w.length - keyword.length) <= 2; });
    if (byLen.length >= n) {
      pool = byLen;
    } else {
      var wide = pool.filter(function (w) { return Math.abs(w.length - keyword.length) <= 4; });
      if (wide.length >= n) pool = wide;
    }
    if (pool.length < n) return null;
    shuffle(pool, rng);
    // Preferisce parole con la stessa desinenza (verbo con verbo, aggettivo con aggettivo).
    var suffix = kwLower.length >= 6 ? kwLower.slice(-3) : '';
    if (suffix) {
      var same = pool.filter(function (w) { return w.toLowerCase().slice(-3) === suffix; });
      var rest = pool.filter(function (w) { return w.toLowerCase().slice(-3) !== suffix; });
      shuffle(same, rng);
      pool = same.concat(rest);
    }
    return pool.slice(0, n);
  }

  function pickNumberDistractors(vocab, keyword, sentenceNumbers, n, rng) {
    var pool = Array.from(vocab.numbers).filter(function (x) {
      return x !== keyword && !sentenceNumbers.has(x);
    });
    var byLen = pool.filter(function (x) { return Math.abs(x.length - keyword.length) <= 1; });
    if (byLen.length >= n) pool = byLen;
    if (pool.length < n) return null;
    shuffle(pool, rng);
    return pool.slice(0, n);
  }

  function rankCandidates(cands, rng) {
    for (var i = 0; i < cands.length; i++) {
      cands[i].rank = cands[i].tok.text.length + rng() * 2.5;
    }
    cands.sort(function (a, b) { return b.rank - a.rank; });
    return cands;
  }

  /* Domanda "completa la frase": toglie una parola e mette 3 scelte. */
  function makeCloze(sentence, sectionTitle, vocab, rng) {
    var toks = tokenize(sentence);
    var sentenceLower = sentenceWordSet(toks);
    var sentenceNumbers = new Set(toks.filter(function (t) { return DIGIT_START.test(t.text); }).map(function (t) { return t.text; }));
    var cands = rankCandidates(candidateTokens(sentence), rng);
    for (var i = 0; i < Math.min(cands.length, 10); i++) {
      var c = cands[i];
      var distractors = null;
      if (c.kind === 'number') {
        distractors = pickNumberDistractors(vocab, c.tok.text, sentenceNumbers, 2, rng);
      } else {
        distractors = pickWordDistractors(vocab, c.kind, c.tok.text, sentenceLower, 2, rng);
      }
      if (!distractors) continue;
      var keyword = c.tok.text;
      var withBlank = sentence.slice(0, c.tok.start) + '______' + sentence.slice(c.tok.end);
      var choices = [{ text: keyword, correct: true }];
      for (var d = 0; d < distractors.length; d++) choices.push({ text: distractors[d], correct: false });
      shuffle(choices, rng);
      var correctIndex = -1;
      for (var k = 0; k < choices.length; k++) if (choices[k].correct) correctIndex = k;
      return {
        type: 'cloze',
        section: sectionTitle || '',
        prompt: withBlank,
        answer: keyword,
        options: choices.map(function (x) { return x.text; }),
        correctIndex: correctIndex,
        source: sentence
      };
    }
    return null;
  }

  /* Domanda vero/falso: frase vera dal testo, oppure frase con una parola cambiata. */
  function makeTrueFalse(sentence, sectionTitle, vocab, rng, wantFalse) {
    if (!wantFalse) {
      return {
        type: 'tf',
        section: sectionTitle || '',
        prompt: sentence,
        answer: true,
        options: ['Vero', 'Falso'],
        correctIndex: 0,
        source: sentence
      };
    }
    var toks = tokenize(sentence);
    var sentenceLower = sentenceWordSet(toks);
    var sentenceNumbers = new Set(toks.filter(function (t) { return DIGIT_START.test(t.text); }).map(function (t) { return t.text; }));
    var cands = rankCandidates(candidateTokens(sentence), rng);
    for (var i = 0; i < Math.min(cands.length, 10); i++) {
      var c = cands[i];
      var replacement = null;
      if (c.kind === 'number') {
        var dn = pickNumberDistractors(vocab, c.tok.text, sentenceNumbers, 1, rng);
        if (dn) replacement = dn[0];
      } else {
        var dw = pickWordDistractors(vocab, c.kind, c.tok.text, sentenceLower, 1, rng);
        if (dw) replacement = dw[0];
      }
      if (!replacement) continue;
      var modified = sentence.slice(0, c.tok.start) + replacement + sentence.slice(c.tok.end);
      if (modified === sentence) continue;
      return {
        type: 'tf',
        section: sectionTitle || '',
        prompt: modified,
        answer: false,
        options: ['Vero', 'Falso'],
        correctIndex: 1,
        source: sentence
      };
    }
    return null;
  }

  function buildPool(sentences, vocab, rng, sectionTitle) {
    var valid = sentences.filter(isValidSentence);
    shuffle(valid, rng);
    var clozes = [];
    var tfs = [];
    var wantFalse = rng() < 0.5;
    var limit = Math.min(valid.length, 250);
    for (var i = 0; i < limit; i++) {
      var s = valid[i];
      var cloze = makeCloze(s, sectionTitle, vocab, rng);
      if (cloze) clozes.push(cloze);
      if (rng() < 0.65 || !cloze) {
        var tf = makeTrueFalse(s, sectionTitle, vocab, rng, wantFalse);
        if (!tf) tf = makeTrueFalse(s, sectionTitle, vocab, rng, !wantFalse);
        if (tf) {
          tfs.push(tf);
          // La prossima frase vero/falso prova la direzione opposta.
          wantFalse = tf.answer === true;
        }
      }
    }
    return { clozes: clozes, tfs: tfs };
  }

  /*
   * sections: [{title, content}], vocab: da buildVocabulary, count: numero domande.
   * Restituisce {questions, requested, available, availableCloze, availableTF}.
   */
  function generateQuiz(opts) {
    var sections = opts.sections || [];
    var vocab = opts.vocab || { words: new Map(), numbers: new Set() };
    var count = Math.max(1, Math.floor(opts.count || 10));
    var seed = opts.seed == null ? (Date.now() ^ Math.floor(Math.random() * 1e9)) : opts.seed;
    var rng = makeRng(seed);

    var clozes = [];
    var tfs = [];
    for (var i = 0; i < sections.length; i++) {
      var sents = rawSplitSentences(sections[i].content).slice(0, 400);
      var pool = buildPool(sents, vocab, rng, sections[i].title);
      for (var a = 0; a < pool.clozes.length; a++) clozes.push(pool.clozes[a]);
      for (var b = 0; b < pool.tfs.length; b++) tfs.push(pool.tfs[b]);
    }
    shuffle(clozes, rng);
    shuffle(tfs, rng);

    var total = clozes.length + tfs.length;
    var target = Math.min(count, total);
    var questions = [];
    var ci = 0;
    var ti = 0;
    var preferCloze = rng() < 0.5;
    while (questions.length < target) {
      var canCloze = ci < clozes.length;
      var canTf = ti < tfs.length;
      var takeCloze;
      if (canCloze && canTf) takeCloze = preferCloze;
      else takeCloze = canCloze;
      if (takeCloze) questions.push(clozes[ci++]);
      else questions.push(tfs[ti++]);
      if (canCloze && canTf) preferCloze = !preferCloze;
    }
    for (var q = 0; q < questions.length; q++) questions[q].id = 'q' + (q + 1);

    return {
      questions: questions,
      requested: count,
      available: total,
      availableCloze: clozes.length,
      availableTF: tfs.length
    };
  }

  var engine = {
    textContentToPageText: textContentToPageText,
    pagesToLines: pagesToLines,
    isHeading: isHeading,
    buildSections: buildSections,
    rawSplitSentences: rawSplitSentences,
    isValidSentence: isValidSentence,
    buildVocabulary: buildVocabulary,
    generateQuiz: generateQuiz,
    countLetters: countLetters,
    makeRng: makeRng
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = engine;
  global.QuizEngine = engine;

  if (typeof document === 'undefined') return; // test in Node: niente interfaccia

  /* =====================================================================
   *  INTERFACCIA
   * ===================================================================== */

  var PDF_JS_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';

  var state = {
    fileName: '',
    numPages: 0,
    sections: [],
    vocab: null,
    allSentences: [],
    fullQuiz: [],
    quiz: [],
    index: 0,
    answers: [],
    mode: 'quiz',
    wrongQuestions: []
  };

  function $(id) { return document.getElementById(id); }

  function show(viewName) {
    var views = ['upload', 'loading', 'config', 'quiz', 'result'];
    for (var i = 0; i < views.length; i++) {
      var el = $('view-' + views[i]);
      if (el) el.hidden = views[i] !== viewName;
    }
    window.scrollTo(0, 0);
  }

  function setAlert(el, message, kind) {
    if (!message) {
      el.hidden = true;
      el.textContent = '';
      el.className = 'alert';
      return;
    }
    el.hidden = false;
    el.textContent = message;
    el.className = 'alert alert-' + (kind || 'error');
  }

  function setBar(el, fraction) {
    var f = Math.max(0, Math.min(1, Number(fraction) || 0));
    el.style.width = Math.round(f * 100) + '%';
  }

  function pdfErrorMessage(err) {
    var name = (err && err.name) || '';
    if (name === 'PasswordException') return 'Questo PDF è protetto da password. Togli la password al file e riprova.';
    if (name === 'InvalidPDFException') return 'Questo file non sembra un PDF valido. Controllalo e riprova.';
    if (name === 'MissingPDFException') return 'Non trovo il file. Prova a selezionarlo di nuovo.';
    return 'Non sono riuscito a leggere questo PDF. Il file potrebbe essere danneggiato.';
  }

  async function extractPdf(file, onProgress) {
    var buffer = await file.arrayBuffer();
    var task = pdfjsLib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false });
    var pdf = await task.promise;
    var pages = [];
    for (var i = 1; i <= pdf.numPages; i++) {
      var page = await pdf.getPage(i);
      var content = await page.getTextContent();
      pages.push(textContentToPageText(content.items));
      if (onProgress) onProgress(i, pdf.numPages);
    }
    return { pages: pages, numPages: pdf.numPages };
  }

  async function handleFile(file) {
    setAlert($('upload-alert'), '');
    if (!file) return;

    var isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    if (!isPdf) {
      setAlert($('upload-alert'), 'Scegli un file PDF (estensione .pdf).');
      return;
    }
    if (typeof pdfjsLib === 'undefined') {
      setAlert($('upload-alert'), 'La libreria per leggere i PDF non si è caricata. Controlla la connessione a internet e ricarica la pagina.');
      return;
    }

    show('loading');
    $('loading-title').textContent = 'Sto leggendo il PDF…';
    $('loading-detail').textContent = file.name;
    setBar($('loading-bar'), 0);

    try {
      var res = await extractPdf(file, function (done, total) {
        setBar($('loading-bar'), done / total);
        $('loading-detail').textContent = 'Pagina ' + done + ' di ' + total;
      });
      var built = buildSections(res.pages);

      // Controllo scansione: senza testo sufficiente il PDF è probabilmente una scansione.
      if (countLetters(built.allText) < 120 || built.totalChars < 120) {
        show('upload');
        setAlert($('upload-alert'),
          'Questo PDF sembra una scansione senza testo: non contiene abbastanza testo leggibile per creare domande. ' +
          'Prova con un PDF di appunti o di un libro in cui puoi selezionare il testo con il mouse.', 'warning');
        return;
      }

      var allSentences = rawSplitSentences(built.sections.map(function (s) { return s.content; }).join(' '));
      var validCount = allSentences.filter(isValidSentence).length;
      if (validCount < 3) {
        show('upload');
        setAlert($('upload-alert'),
          'Nel PDF ho trovato troppo poco testo utilizzabile per creare un quiz. ' +
          'Servono almeno 3 frasi complete e leggibili.', 'warning');
        return;
      }

      state.fileName = file.name || 'documento.pdf';
      state.numPages = res.numPages;
      state.sections = built.sections;
      state.allSentences = allSentences;
      state.vocab = buildVocabulary(allSentences);
      state.fullQuiz = [];
      state.wrongQuestions = [];

      populateConfig();
      show('config');
    } catch (err) {
      show('upload');
      setAlert($('upload-alert'), pdfErrorMessage(err));
    }
  }

  function addStat(container, value, label) {
    var box = document.createElement('div');
    box.className = 'stat';
    var strong = document.createElement('strong');
    strong.textContent = String(value);
    var span = document.createElement('span');
    span.textContent = label;
    box.append(strong, span);
    container.appendChild(box);
  }

  function populateConfig() {
    setAlert($('config-alert'), '');
    $('config-filename').textContent = state.fileName;

    var wordCount = state.allSentences.join(' ').split(/\s+/).filter(Boolean).length;
    $('config-meta').textContent = state.numPages + (state.numPages === 1 ? ' pagina' : ' pagine') +
      ' · ' + wordCount.toLocaleString('it-IT') + ' parole';

    var stats = $('config-stats');
    stats.innerHTML = '';
    addStat(stats, state.sections.length, state.sections.length === 1 ? 'sezione trovata' : 'sezioni trovate');
    addStat(stats, state.allSentences.filter(isValidSentence).length, 'frasi utilizzabili');

    var select = $('section-select');
    select.innerHTML = '';
    var allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = 'Tutto il documento (' + state.sections.length + (state.sections.length === 1 ? ' sezione' : ' sezioni') + ')';
    select.appendChild(allOpt);
    state.sections.forEach(function (sec, i) {
      var opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = sec.title.length > 64 ? sec.title.slice(0, 61) + '…' : sec.title;
      select.appendChild(opt);
    });
    $('count-select').value = '10';
  }

  function startQuiz() {
    setAlert($('config-alert'), '');
    var sel = $('section-select').value;
    var count = parseInt($('count-select').value, 10) || 10;
    var chosen = sel === 'all' ? state.sections : [state.sections[Number(sel)]];
    if (!chosen.length || !chosen[0]) {
      setAlert($('config-alert'), 'Scegli una sezione con del testo.');
      return;
    }

    var result = generateQuiz({ sections: chosen, vocab: state.vocab, count: count });
    if (!result.questions.length) {
      setAlert($('config-alert'),
        'In questa sezione non ho trovato abbastanza frasi adatte per creare domande. ' +
        'Prova con "Tutto il documento" o con un altro PDF.', 'warning');
      return;
    }

    if (result.questions.length < count) {
      setAlert($('config-alert'),
        'In questa selezione ho trovato ' + result.questions.length + ' domande possibili: il quiz avrà ' +
        result.questions.length + ' domande.', 'info');
    }

    state.fullQuiz = result.questions;
    state.quiz = result.questions;
    state.index = 0;
    state.answers = [];
    state.wrongQuestions = [];
    state.mode = 'quiz';
    show('quiz');
    renderQuestion();
  }

  function currentScore() {
    var n = 0;
    for (var i = 0; i < state.answers.length; i++) if (state.answers[i] && state.answers[i].correct) n++;
    return n;
  }

  function renderQuestion() {
    var q = state.quiz[state.index];
    var total = state.quiz.length;

    $('quiz-progress-text').textContent = (state.mode === 'review' ? 'Ripasso degli errori · ' : '') +
      'Domanda ' + (state.index + 1) + ' di ' + total;
    $('quiz-score-live').textContent = 'Punteggio: ' + currentScore();
    setBar($('quiz-bar'), state.index / total);

    $('q-type').textContent = q.type === 'cloze' ? 'Completa la frase' : 'Vero o falso';
    $('q-section').textContent = q.section ? 'Sezione: ' + q.section : '';

    var prompt = $('q-prompt');
    prompt.innerHTML = '';
    prompt.className = 'q-prompt' + (q.type === 'cloze' ? ' q-cloze' : '');
    if (q.type === 'cloze') {
      var parts = q.prompt.split('______');
      for (var i = 0; i < parts.length; i++) {
        if (i > 0) {
          var blank = document.createElement('span');
          blank.className = 'blank';
          blank.textContent = '________';
          blank.setAttribute('aria-label', 'parola mancante');
          prompt.appendChild(blank);
        }
        prompt.appendChild(document.createTextNode(parts[i]));
      }
    } else {
      prompt.textContent = q.prompt;
    }

    var box = $('q-options');
    box.innerHTML = '';
    q.options.forEach(function (opt, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn' + (q.type === 'tf' ? ' option-tf' : '');
      btn.dataset.index = String(idx);

      var key = document.createElement('span');
      key.className = 'opt-key';
      key.setAttribute('aria-hidden', 'true');
      key.textContent = q.type === 'tf' ? (idx === 0 ? 'V' : 'F') : String.fromCharCode(65 + idx);

      var txt = document.createElement('span');
      txt.className = 'opt-text';
      txt.textContent = opt;

      btn.append(key, txt);
      btn.addEventListener('click', function () { answerQuestion(idx); });
      box.appendChild(btn);
    });

    var fb = $('q-feedback');
    fb.hidden = true;
    fb.innerHTML = '';
    fb.className = 'feedback';

    var next = $('next-btn');
    next.hidden = true;
    next.textContent = state.index === total - 1 ? 'Vedi il risultato' : 'Prossima domanda';
    $('quit-btn').hidden = false;
  }

  function answerQuestion(selected) {
    var q = state.quiz[state.index];
    if (state.answers[state.index]) return;

    var correct = selected === q.correctIndex;
    state.answers[state.index] = { selected: selected, correct: correct };

    var buttons = $('q-options').querySelectorAll('.option-btn');
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      b.disabled = true;
      if (i === q.correctIndex) b.classList.add('is-correct');
      if (i === selected && !correct) b.classList.add('is-wrong');
      if (i === selected) b.setAttribute('aria-pressed', 'true');
    }

    var fb = $('q-feedback');
    fb.innerHTML = '';
    var title = document.createElement('strong');
    title.textContent = correct ? 'Giusto!' : 'Non è così.';
    var body = document.createElement('p');
    if (q.type === 'cloze') {
      body.textContent = 'La parola esatta è «' + q.answer + '».';
    } else {
      body.textContent = q.answer === true
        ? 'Questa frase è presa dal testo.'
        : 'Questa frase è stata modificata: nel testo c’è una parola diversa.';
    }
    var quote = document.createElement('p');
    quote.className = 'quote';
    quote.textContent = 'Dal testo: «' + q.source + '»';
    fb.append(title, body, quote);
    fb.className = 'feedback ' + (correct ? 'feedback-ok' : 'feedback-bad');
    fb.hidden = false;

    $('quiz-score-live').textContent = 'Punteggio: ' + currentScore();
    setBar($('quiz-bar'), (state.index + 1) / state.quiz.length);

    var next = $('next-btn');
    next.hidden = false;
    next.focus({ preventScroll: true });
  }

  function nextQuestion() {
    if (state.index < state.quiz.length - 1) {
      state.index++;
      renderQuestion();
      var first = $('q-options').querySelector('.option-btn');
      if (first) first.focus({ preventScroll: true });
      $('q-prompt').scrollIntoView({ block: 'nearest' });
    } else {
      showResult();
    }
  }

  function makeReviewItem(q, answer, number) {
    var item = document.createElement('article');
    item.className = 'review-item';

    var meta = document.createElement('p');
    meta.className = 'review-meta';
    meta.textContent = 'Domanda ' + number + ' · ' + (q.type === 'cloze' ? 'Completa la frase' : 'Vero o falso');

    var question = document.createElement('p');
    question.className = 'review-q';
    question.textContent = q.type === 'cloze' ? q.prompt.replace('______', '________') : q.prompt;

    var your = document.createElement('p');
    your.className = 'review-answer review-your';
    var yourText = answer && answer.selected != null ? q.options[answer.selected] : 'nessuna risposta';
    your.textContent = 'La tua risposta: “' + yourText + '”';

    var right = document.createElement('p');
    right.className = 'review-answer review-right';
    right.textContent = 'Risposta giusta: “' + q.options[q.correctIndex] + '”';

    var source = document.createElement('p');
    source.className = 'review-source';
    source.textContent = 'Dal testo: «' + q.source + '»';

    item.append(meta, question, your, right, source);
    return item;
  }

  function showResult() {
    var total = state.quiz.length;
    var wrongIdx = [];
    var correctCount = 0;
    for (var i = 0; i < total; i++) {
      var a = state.answers[i];
      if (a && a.correct) correctCount++;
      else wrongIdx.push(i);
    }
    var pct = total ? Math.round((correctCount / total) * 100) : 0;

    $('result-score').textContent = correctCount + ' / ' + total;
    $('result-percent').textContent = pct + '% di risposte corrette';
    $('stat-correct').textContent = String(correctCount);
    $('stat-wrong').textContent = String(total - correctCount);

    var title;
    if (pct === 100) title = 'Punteggio pieno!';
    else if (pct >= 80) title = 'Ottimo lavoro!';
    else if (pct >= 60) title = 'Buon lavoro!';
    else if (pct >= 40) title = 'Puoi migliorare.';
    else title = 'C’è da ripassare.';
    $('result-title').textContent = title;

    var reviewSection = $('review-section');
    var list = $('review-list');
    list.innerHTML = '';
    if (wrongIdx.length) {
      reviewSection.hidden = false;
      $('review-title').textContent = wrongIdx.length === 1
        ? 'La domanda sbagliata'
        : 'Le domande sbagliate (' + wrongIdx.length + ')';
      for (var w = 0; w < wrongIdx.length; w++) {
        var idx = wrongIdx[w];
        list.appendChild(makeReviewItem(state.quiz[idx], state.answers[idx], idx + 1));
      }
    } else {
      reviewSection.hidden = true;
    }

    state.wrongQuestions = wrongIdx.map(function (idx) { return state.quiz[idx]; });
    var retry = $('retry-wrong-btn');
    retry.hidden = state.wrongQuestions.length === 0;
    retry.textContent = state.wrongQuestions.length === 1
      ? 'Ripassa l’errore'
      : 'Ripassa gli errori (' + state.wrongQuestions.length + ')';

    show('result');
  }

  function goToUpload() {
    $('file-input').value = '';
    setAlert($('upload-alert'), '');
    show('upload');
  }

  function init() {
    if (typeof pdfjsLib !== 'undefined') {
      pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_JS_BASE + 'pdf.worker.min.js';
    }

    var input = $('file-input');
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      if (f) handleFile(f);
      input.value = '';
    });

    var dropzone = $('dropzone');
    ['dragenter', 'dragover'].forEach(function (evt) {
      dropzone.addEventListener(evt, function (e) {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.add('drag-over');
      });
    });
    ['dragleave', 'dragend'].forEach(function (evt) {
      dropzone.addEventListener(evt, function (e) {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.remove('drag-over');
      });
    });
    dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('drag-over');
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        if (files.length > 1) {
          setAlert($('upload-alert'), 'Carica un PDF alla volta. Uso il primo file.');
        }
        handleFile(files[0]);
      }
    });

    // Evita che il browser apra il PDF se viene lasciato fuori dalla zona di caricamento.
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    $('start-btn').addEventListener('click', startQuiz);
    $('change-file-btn').addEventListener('click', goToUpload);
    $('next-btn').addEventListener('click', nextQuestion);

    $('quit-btn').addEventListener('click', function () {
      var answered = state.answers.some(function (a) { return !!a; });
      if (answered && !window.confirm('Vuoi uscire dal quiz? Le risposte di questo tentativo non verranno salvate.')) return;
      setAlert($('config-alert'), '');
      show('config');
    });

    $('retry-wrong-btn').addEventListener('click', function () {
      if (!state.wrongQuestions.length) return;
      state.quiz = state.wrongQuestions.slice();
      state.index = 0;
      state.answers = [];
      state.mode = 'review';
      show('quiz');
      renderQuestion();
    });

    $('restart-btn').addEventListener('click', function () {
      state.quiz = state.fullQuiz.slice();
      state.index = 0;
      state.answers = [];
      state.mode = 'quiz';
      show('quiz');
      renderQuestion();
    });

    $('new-quiz-btn').addEventListener('click', function () {
      setAlert($('config-alert'), '');
      show('config');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
