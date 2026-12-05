(function (global) {
  'use strict';
  var core = global.VoiceCorrection;
  var doc = global.document;
  var MAX_GLOSSARY_LENGTH = 400000;
  var SYNC_TIMEOUT = 15000;
  var body = function () { return doc.getElementById('memo-body-input'); };
  if (!core || !doc) return;

  function make(tag, text, parent) {
    var node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }

  function button(label, parent, handler) {
    var node = make('button', label, parent);
    node.type = 'button';
    node.addEventListener('click', handler);
    return node;
  }

  function remember(event) {
    var pair = global.VoiceArchive.diffPair(event.raw, event.corrected);
    if (!pair || pair.from.length < 2 || pair.from.length > 30 || pair.to.length > 30) return false;
    return !!global.VoiceArchive.learn(pair);
  }

  function confirm(event, shouldRemember) {
    if (!event.userId || event.userId !== core.currentUser()) {
      core.notify('账号已切换，本次未确认');
      return false;
    }
    if (event.raw === event.corrected) {
      core.notify('文字与识别原文一致');
      return true;
    }
    if (!core.record(event)) {
      core.notify('纠错记录保存失败，请重试');
      return false;
    }
    core.notify(shouldRemember && remember(event) ? '已确认，并记入常用词档案' :
      shouldRemember ? '已确认。整句编辑可在纠错记录中查看' : '已确认，纠错记录已保存在本机');
    return true;
  }

  function addOptIn(parent) {
    var label = make('label', '', parent);
    var choice = make('input', '', label);
    choice.type = 'checkbox';
    label.appendChild(doc.createTextNode('记住这组常见误识别'));
    return choice;
  }

  core.showVoiceReview = function () {
    var field = doc.getElementById('voice-edit');
    if (!field || !core.pending.voice.length) return;
    var row = doc.getElementById('vc-voice-review');
    var segments = core.pending.voice.slice();
    var account = core.currentUser();
    if (!account || segments.some(function (part) { return part.userId !== account; })) {
      if (row) row.remove();
      core.notify('账号已切换，请重新打开语音助手再确认');
      return;
    }
    if (!row) {
      row = make('div');
      row.id = 'vc-voice-review';
      row.className = 'vc-review';
      field.insertAdjacentElement('afterend', row);
    }
    row.replaceChildren();
    var original = segments.map(function (part) { return part.raw; }).join('\n');
    var last = segments[segments.length - 1];
    var displayed = field.value;
    var fixes = segments.reduce(function (count, part) { return count + part.fixCount; }, 0);
    var preview = make('details', '', row);
    make('summary', fixes ? '已自动纠正 ' + fixes + ' 处 · 查看识别原文' : '查看识别原文', preview);
    make('pre', original, preview);
    var learn = addOptIn(row);
    button('确认修正', row, function () {
      if (!field.value.trim() || core.pending.voice[core.pending.voice.length - 1] !== last) return;
      var event = {
        userId: last.userId, raw: original, corrected: field.value, scene: last.scene,
        source: last.source, confidence: segments.length === 1 ? last.confidence : null,
        trigger: field.value === displayed && segments.some(function (part) { return part.raw !== part.corrected; })
          ? 'automatic' : 'manual', confirmed: true,
        ruleIds: [].concat.apply([], segments.map(function (part) { return part.ruleIds; }))
      };
      if (confirm(event, learn.checked)) row.remove();
    });
  };

  core.showMemoReview = function () {
    var field = body();
    var item = core.pending.memo;
    if (!field || !item || !item.anchor) return;
    var review = doc.getElementById('vc-memo-review');
    if (!review) {
      review = make('details');
      review.id = 'vc-memo-review';
      review.className = 'vc-review';
      field.insertAdjacentElement('afterend', review);
    }
    review.open = false;
    review.replaceChildren();
    make('summary', '修正最近一段语音', review);
    make('p', '识别原文：' + item.event.raw, review);
    var text = make('textarea', '', review);
    text.setAttribute('aria-label', '修正最近一段语音');
    text.value = item.anchor.text;
    var learn = addOptIn(review);
    button('确认并写回本段', review, function () {
      var next = text.value.trim();
      if (!next) return;
      if (item !== core.pending.memo || field.value !== item.anchor.body) {
        core.notify('笔记内容已变化，请在正文里手动修改');
        return;
      }
      var event = Object.assign({}, item.event, { corrected: next,
        trigger: next === item.anchor.text && item.event.raw !== item.event.corrected ? 'automatic' : 'manual', confirmed: true });
      if (!confirm(event, learn.checked)) return;
      var anchor = item.anchor;
      field.setRangeText(next, anchor.start, anchor.start + anchor.text.length, 'end');
      field.dispatchEvent(new global.Event('input', { bubbles: true }));
      review.remove();
      core.reset('memo');
    });
  };

  function rawGithubURL(input) {
    var url = new URL(input);
    if (url.protocol !== 'https:' || url.hostname !== 'raw.githubusercontent.com' || url.username || url.password ||
        url.port || url.search || url.hash || !/^\/[\w.-]+\/[\w.-]+\/.+\.json$/.test(url.pathname)) {
      throw new Error('请输入 GitHub Raw 的 HTTPS JSON 地址');
    }
    return url.href;
  }

  function fetchPublicGlossary(url) {
    var api = global.TodoNative;
    var native = api && typeof api.isNative === 'function' && api.isNative();
    var abort = !native && typeof global.AbortController === 'function' ? new global.AbortController() : null;
    var forgetNative;
    var timer;
    return new Promise(function (resolve, reject) {
      timer = global.setTimeout(function () {
        reject(new Error('同步超时'));
        if (abort) abort.abort();
      }, SYNC_TIMEOUT);
      if (native) {
        var network = global.LlmNet;
        if (!network || typeof network.getPublicGlossary !== 'function') {
          reject(new Error('原生网络桥不可用'));
          return;
        }
        forgetNative = network.getPublicGlossary(url, SYNC_TIMEOUT, function (error, status, text) {
          if (error) reject(new Error(error));
          else if (status < 200 || status >= 300) reject(new Error('读取失败（HTTP ' + status + '）'));
          else resolve(text);
        });
        return;
      }
      global.fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: abort ? abort.signal : undefined })
        .then(function (response) {
          if (!response.ok) throw new Error('读取失败（HTTP ' + response.status + '）');
          return response.text();
        }).then(resolve, reject);
    }).finally(function () {
      global.clearTimeout(timer);
      if (forgetNative) forgetNative();
    });
  }

  function syncDialog(dlg) {
    var menu = dlg.querySelector('.va-actions');
    if (!menu) return;
    var hidden = ['.va-tools', '.va-overview', '.va-list', '.va-actions'];
    var panel = make('section');
    var syncing = false;
    var updateGlossary = null;
    var refreshRuleSource = mountRuleSource(dlg);
    panel.className = 'vc-archive-panel is-hidden';
    panel.hidden = true;
    menu.insertAdjacentElement('afterend', panel);
    function close() {
      updateGlossary = null;
      panel.hidden = true;
      panel.classList.add('is-hidden');
      hidden.forEach(function (selector) { dlg.querySelectorAll(selector).forEach(function (el) { el.classList.remove('vc-hidden'); }); });
      if (refreshRuleSource) refreshRuleSource();
    }
    function open(title) {
      panel.replaceChildren();
      hidden.forEach(function (selector) { dlg.querySelectorAll(selector).forEach(function (el) { el.classList.add('vc-hidden'); }); });
      panel.hidden = false;
      panel.classList.remove('is-hidden');
      make('h3', title, panel);
      button('返回档案', panel, close);
      return panel;
    }
    dlg.addEventListener('close', close);
    button('纠错记录', menu, function () {
      var target = open('本机纠错记录');
      var history = core.history(core.currentUser());
      if (!history.length) make('p', '当前账号暂无纠错记录。', target);
      history.forEach(function (event) {
        var entry = make('details', '', target);
        make('summary', event.scene + ' · ' + (event.confirmed ? '已确认' : '自动纠正') + ' · ' + new Date(event.createdAt).toLocaleString(), entry);
        make('p', '来源：' + event.source + ' · 触发：' + (event.trigger === 'manual' ? '手动' : '自动') + ' · 识别置信度：' +
          (event.confidence === null ? '引擎未提供' : Math.round(event.confidence * 100) + '%'), entry);
        make('pre', '原文：' + event.raw + '\n修正：' + event.corrected + (event.truncated ? '\n长文本仅保留前段' : ''), entry);
      });
    });
    button('GitHub 共享词表', menu, function () {
      var target = open('GitHub 共享词表');
      make('p', '可导入公开词表。导出时由你选择共享条目并确认，原始转写、账号、场景、时间和备注保存在本机。', target);
      var addr = make('input', '', target);
      addr.type = 'url';
      addr.placeholder = 'GitHub Raw JSON 地址';
      var previousSource = core.shared().source || '';
      addr.value = previousSource.startsWith('https://') ? previousSource :
        'https://raw.githubusercontent.com/peopleonethree/Ji-Yi-Xia/main/shared/voice-corrections.json';
      var message = make('p', '', target);
      message.setAttribute('role', 'status');
      function show(result) {
        message.textContent = '当前共享词表 ' + result.rules.length + ' 条；冲突 ' + result.conflicts.length + ' 处。冲突项保留本地规则。';
        if (result.conflicts.length) message.textContent += ' ' + result.conflicts.slice(0, 5).map(function (entry) {
          return entry.alias + ' → ' + entry.alternatives.join('／');
        }).join('；');
      }
      var sync = button('读取并同步公开词表', target, function () {
        if (syncing) return;
        syncing = true;
        updateGlossary();
        Promise.resolve().then(function () {
          var url = rawGithubURL(addr.value.trim());
          return fetchPublicGlossary(url).then(function (text) {
            if (text.length > MAX_GLOSSARY_LENGTH) throw new Error('词表过大');
            return core.syncPublic(JSON.parse(text), url);
          });
        }).then(function () {
          finishSync();
        }, function (error) {
          finishSync(error.message + '。已保留原词表。');
        });
        function finishSync(error) {
          syncing = false;
          if (updateGlossary) updateGlossary(error);
        }
      });
      var offline = make('details', '', target);
      make('summary', '粘贴公开 JSON', offline);
      var input = make('textarea', '', offline);
      input.setAttribute('aria-label', '要导入的公共词表 JSON');
      var paste = button('校验并导入', offline, function () {
        if (syncing) return;
        try {
          if (input.value.length > MAX_GLOSSARY_LENGTH) throw new Error('词表过大');
          show(core.syncPublic(JSON.parse(input.value), '粘贴导入'));
          input.value = '';
        } catch (error) { message.textContent = error.message + '。已保留原词表。'; }
      });
      updateGlossary = function (error) {
        sync.disabled = paste.disabled = syncing;
        if (syncing) message.textContent = '正在同步公开词表…';
        else if (error) message.textContent = error;
        else show(core.shared());
      };
      updateGlossary();
      make('p', '选择要分享的常用词。导出后可在 GitHub 向公共词表提交 PR。', target);
      var selected = [];
      global.VoiceArchive.load().entries.filter(function (item) { return item.enabled && item.wrong.length; })
        .forEach(function (entry) {
          var label = make('label', '', target);
          var check = make('input', '', label);
          check.type = 'checkbox';
          label.appendChild(doc.createTextNode(entry.correct + ' · ' + entry.wrong.join('、')));
          selected.push({ check: check, entry: entry });
        });
      var exported = make('textarea', '', target);
      exported.readOnly = true;
      exported.hidden = true;
      exported.setAttribute('aria-label', '公开词表 JSON 预览');
      function clearPreview() {
        exported.hidden = true;
        exported.value = '';
      }
      selected.forEach(function (entry) {
        entry.check.addEventListener('change', function () {
          if (exported.hidden) return;
          clearPreview();
          message.textContent = '勾选已变化，请重新预览公开 JSON。';
        });
      });
      button('预览公开 JSON', target, function () {
        clearPreview();
        try {
          var chosen = selected.filter(function (entry) { return entry.check.checked; });
          if (!chosen.length) throw new Error('请先勾选需要公开的词条');
          exported.value = JSON.stringify(core.exportPublic(chosen.map(function (entry) { return entry.entry; })), null, 2);
          exported.hidden = false;
          message.textContent = '核对预览后复制 JSON，提交到 GitHub 的 shared/voice-corrections.json。';
        } catch (error) { message.textContent = error.message; }
      });
    });
  }

  function mountRuleSource(dlg) {
    if (typeof core.getRuleSource !== 'function' || typeof core.setRuleSource !== 'function') return;
    var tools = dlg.querySelector('.va-tools');
    var group = make('div');
    group.className = 'vc-rule-source va-overview';
    tools.insertAdjacentElement('beforebegin', group);
    var label = make('label', '纠错词库来源', group);
    label.htmlFor = 'vc-rule-source';
    var choice = make('select', '', group);
    choice.id = label.htmlFor;
    var labels = {
      local: '只用本地词库',
      shared: '只用 GitHub 共享词库',
      both: '两者都用（本地优先）'
    };
    Object.keys(labels).forEach(function (value) {
      make('option', labels[value], choice).value = value;
    });
    var status = make('p', '', group);
    status.id = 'vc-rule-source-status';
    status.className = 'va-meta';
    status.setAttribute('role', 'status');
    choice.setAttribute('aria-describedby', status.id);
    function refresh(prefix) {
      var value = core.getRuleSource();
      choice.value = value;
      status.textContent = (prefix || '') + '当前来源：' + labels[value] + '。';
      if (value !== 'local' && !core.shared().rules.length) {
        status.textContent += '当前没有可用的共享词条，可在「GitHub 共享词表」同步。';
      }
    }
    choice.addEventListener('change', function () {
      var saved = core.setRuleSource(choice.value);
      refresh(saved === false ? '词库来源保存失败。' : '词库来源已保存。');
    });
    var entry = doc.getElementById('open-voice-archive');
    if (entry) entry.addEventListener('click', function () { refresh(); });
    refresh();
    return refresh;
  }

  function mount() {
    var css = make('style', '', doc.head);
    css.textContent = '#va-dialog .vc-hidden,#va-dialog .vc-archive-panel[hidden],#va-dialog .vc-archive-panel textarea[hidden]{display:none}' +
      '#va-dialog .vc-archive-panel{min-height:0;overflow:auto;overscroll-behavior:contain}' +
      '#va-dialog .vc-rule-source{flex:none;display:grid;gap:4px}' +
      '#va-dialog .vc-rule-source.vc-hidden,#va-dialog.is-focused .vc-rule-source{display:none}' +
      '#va-dialog .vc-rule-source label{font-size:12px;color:var(--text-2)}' +
      '.vc-archive-panel label,.vc-archive-panel textarea{display:block;margin:5px 0}' +
      '#va-dialog .vc-archive-panel input[type=checkbox],.vc-review input[type=checkbox]{width:auto;margin-right:6px}' +
      '.vc-review{font-size:12px;margin:4px 0}.vc-review label{display:inline-block;margin:4px}' +
      '.vc-review pre,.vc-archive-panel pre{white-space:pre-wrap;overflow-wrap:anywhere}' +
      '.vc-review textarea{display:block;width:100%;min-height:3em}';
    var dlg = doc.getElementById('va-dialog');
    if (dlg) syncDialog(dlg);
  }

  core.closeMemoReview = function () {
    var panel = doc.getElementById('vc-memo-review');
    if (panel) panel.remove();
    core.reset('memo');
  };

  core.closeVoiceReview = function () {
    var panel = doc.getElementById('vc-voice-review');
    if (panel) panel.remove();
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', mount);
  else mount();
})(window);
