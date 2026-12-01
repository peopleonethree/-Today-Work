(function (global) {
  'use strict';

  var HISTORY = 'voiceCorrectionHistory';
  var SHARED = 'voiceCorrectionShared';
  var MAX_TEXT = 8000;
  var MAX_RULES = 500;
  var KINDS = ['person', 'place', 'time', 'number', 'term', 'phrase', 'other'];
  var SOURCES = ['voice-realtime', 'voice-web', 'voice-dictation', 'memo-realtime', 'memo-dictation'];

  function read(key, fallback) {
    return global.AppStorage.read(key, fallback);
  }

  function clipped(value, limit) {
    return typeof value === 'string' ? value.slice(0, limit) : '';
  }

  function applyExact(raw, rules) {
    var input = String(raw == null ? '' : raw);
    var protectedText = new Set();
    var aliases = new Map();
    var conflicts = new Set();
    (rules || []).forEach(function (rule) {
      if (!rule || rule.enabled === false || !rule.correct) return;
      protectedText.add(rule.correct);
      (rule.wrong || []).forEach(function (alias) {
        if (typeof alias !== 'string' || alias.length < 2 || alias === rule.correct) return;
        if (aliases.has(alias) && aliases.get(alias).correct !== rule.correct) conflicts.add(alias);
        else if (!aliases.has(alias)) aliases.set(alias, rule);
      });
    });
    conflicts.forEach(function (alias) { aliases.delete(alias); });
    var options = Array.from(new Set(Array.from(aliases.keys()).concat(Array.from(protectedText))));
    options.sort(function (a, b) { return b.length - a.length; });
    var applied = [];
    if (!options.length) return { text: input, applied: applied };
    var pattern = new RegExp(options.map(function (term) {
      return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('|'), 'g');
    var output = input.replace(pattern, function (from, index) {
      var rule = aliases.get(from);
      if (!rule || protectedText.has(from)) return from;
      if (/^[0-9０-９]+$/.test(from) &&
          (/[0-9０-９.,，．]/.test(input.charAt(index - 1)) ||
           /[0-9０-９.,，．]/.test(input.charAt(index + from.length)))) return from;
      applied.push({ id: rule.id || null, from: from, to: rule.correct, index: index });
      return rule.correct;
    });
    return { text: output, applied: applied };
  }

  function record(input) {
    if (!input || !input.userId || typeof input.raw !== 'string' || typeof input.corrected !== 'string' ||
        !input.raw.trim() || !input.corrected.trim() || input.raw === input.corrected ||
        SOURCES.indexOf(input.source) === -1 || ['automatic', 'manual'].indexOf(input.trigger) === -1) return null;
    var event = {
      id: 'vc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10),
      userId: String(input.userId), scene: clipped(input.scene, 80), source: input.source,
      trigger: input.trigger, createdAt: Date.now(),
      confidence: typeof input.confidence === 'number' && Number.isFinite(input.confidence) &&
        input.confidence >= 0 && input.confidence <= 1 ? input.confidence : null,
      confidenceSource: 'recognizer', confirmed: input.confirmed === true,
      raw: clipped(input.raw, MAX_TEXT), corrected: clipped(input.corrected, MAX_TEXT),
      truncated: input.raw.length > MAX_TEXT || input.corrected.length > MAX_TEXT,
      ruleIds: (input.ruleIds || []).filter(Boolean).slice(0, 30)
    };
    var key = HISTORY + ':' + event.userId;
    var history = [event].concat(read(key, [])).slice(0, 200);
    while (history.length > 1 && JSON.stringify(history).length > 500000) history.pop();
    return global.AppStorage.write(key, history) ? event : null;
  }

  function plainRule(value, strict) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        (strict && Object.keys(value).some(function (k) { return ['kind', 'correct', 'wrong'].indexOf(k) === -1; }))) {
      throw new Error('共享规则只能包含类型、正确写法和误识别');
    }
    var text = function (s) {
      if (typeof s !== 'string' || !s.trim() || s.length > 40 || /[\r\n\x00-\x1f]/.test(s)) throw new Error('词条应为 1–40 字的单行文字');
      var clean = s.trim();
      if (/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|[0-9０-９]{9,}/.test(clean)) throw new Error('共享词条含疑似联系方式或长编号');
      return clean;
    };
    var correct = text(value.correct);
    if (!Array.isArray(value.wrong) || value.wrong.length > 8 || KINDS.indexOf(value.kind) === -1) throw new Error('共享条目格式不正确');
    var wrong = Array.from(new Set(value.wrong.map(text))).filter(function (alias) { return alias !== correct && alias.length >= 2; });
    if (!wrong.length) throw new Error('共享条目至少需要一个不同的误识别写法');
    return { kind: value.kind, correct: correct, wrong: wrong };
  }

  function exportPublic(rules) {
    if (!Array.isArray(rules) || rules.length > MAX_RULES) throw new Error('共享词表最多 500 条');
    return { schemaVersion: 1, rules: rules.map(function (rule) { return plainRule(rule, false); }) };
  }

  function mergePublic(payload, local, source) {
    if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.rules) || payload.rules.length > MAX_RULES ||
        Object.keys(payload).some(function (k) { return k !== 'schemaVersion' && k !== 'rules'; })) throw new Error('共享词表格式或版本不受支持');
    var incoming = payload.rules.map(function (rule) { return plainRule(rule, true); });
    var mapping = new Map();
    (local || []).concat(incoming).forEach(function (rule) {
      (rule.wrong || []).concat(rule.correct).forEach(function (term) {
        if (!mapping.has(term)) mapping.set(term, new Set());
        mapping.get(term).add(rule.correct);
      });
    });
    var conflicts = [];
    var rules = [];
    incoming.forEach(function (rule) {
      var clean = rule.wrong.filter(function (alias) {
        if (mapping.get(alias).size <= 1) return true;
        conflicts.push({ alias: alias, proposed: rule.correct, alternatives: Array.from(mapping.get(alias)) });
        return false;
      });
      if (clean.length) rules.push({ id: 'shared:' + rule.kind + ':' + rule.correct, kind: rule.kind,
        correct: rule.correct, wrong: clean, enabled: true });
    });
    return { source: String(source || ''), syncedAt: Date.now(), rules: rules, conflicts: conflicts };
  }

  function userId() {
    var user = global.AppAuth && global.AppAuth.currentUser();
    return user && user.key || '';
  }

  var pending = { voice: [], memo: null };
  function receive(raw, channel, source, confidence) {
    var archive = global.VoiceArchive.load();
    var shared = read(SHARED, { rules: [] });
    var used = archive.settings.auto ? applyExact(raw, archive.entries.concat(shared.rules || [])) : { text: raw, applied: [] };
    var event = { raw: String(raw || ''), corrected: String(used.text || ''), userId: userId(),
      scene: channel === 'memo' ? '笔记' : '待办语音转写', source: source, confidence: confidence,
      trigger: 'automatic', confirmed: false, fixCount: used.applied.length,
      ruleIds: used.applied.map(function (hit) { return hit.id; }) };
    if (channel === 'memo') pending.memo = { event: event, anchor: null };
    else if (event.raw) pending.voice.push(event);
    if (used.applied.length && event.userId && !record(event)) notify('已在文本中纠正，本次记录写入失败');
    return used.text;
  }

  function notify(message) {
    if (!global.document) return;
    var open = document.getElementById('va-dialog');
    var el = document.getElementById(open && open.open ? 'va-dialog-status' : 'toast');
    if (!el) return;
    el.textContent = message;
    if (el.id !== 'toast') return;
    el.classList.add('is-show');
    global.setTimeout(function () { if (el.textContent === message) el.classList.remove('is-show'); }, 2600);
  }

  global.VoiceCorrection = {
    applyExact: applyExact,
    record: record,
    history: function (account) { return account ? read(HISTORY + ':' + account, []) : []; },
    exportPublic: exportPublic,
    mergePublic: mergePublic,
    currentUser: userId,
    shared: function () { return read(SHARED, { rules: [], conflicts: [] }); },
    receive: receive,
    pending: pending,
    reset: function (channel) { pending[channel] = channel === 'voice' ? [] : null; },
    anchorMemo: function (text, start, body) {
      if (pending.memo && body.slice(start, start + text.length) === text) {
        pending.memo.anchor = { text: text, start: start, body: body };
      }
    },
    syncPublic: function (payload, source) {
      var next = mergePublic(payload, global.VoiceArchive.load().entries, source);
      if (!global.AppStorage.write(SHARED, next)) throw new Error('共享缓存保存失败，保留了旧版本');
      return next;
    },
    notify: notify
  };
})(window);
