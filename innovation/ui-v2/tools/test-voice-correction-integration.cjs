const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

process.env.APP_ASSETS_DIR = path.join(__dirname, '..', 'assets');
const { make, PREFS } = require('../../lab1/tests/app-env.cjs');

function seed(app) {
  app.w.AppStorage.write('voiceArchive', { settings: { auto: true }, entries: [
    { id: 'fixture', kind: 'place', correct: '青岛', wrong: ['清岛'], enabled: true }
  ] });
}

test('note dictation corrects a final segment and lets the user confirm a replacement', async (t) => {
  const app = await make(t);
  seed(app);
  const note = await app.memo('原来的正文：');
  app.start();
  app.done(app.segment(1), '清岛');
  assert.equal(app.w.MemoService.get(app.user, note).body, '原来的正文：青岛');
  const review = app.$('vc-memo-review');
  review.querySelector('textarea').value = '青岛市';
  review.querySelector('button').click();
  app.$('memo-close').click();
  assert.equal(app.w.MemoService.get(app.user, note).body, '原来的正文：青岛市');
  const history = app.w.VoiceCorrection.history(app.user);
  assert.equal(history[0].raw, '清岛');
  assert.equal(history[0].corrected, '青岛市');
  assert.equal(history[0].confirmed, true);
  assert.equal(history[1].confirmed, false);
});

test('a stale note review does not overwrite edits or confirm text that was not inserted', async (t) => {
  const app = await make(t);
  seed(app);
  await app.memo('原来的正文：');
  app.start();
  app.done(app.segment(1), '清岛');
  const review = app.$('vc-memo-review');
  app.$('memo-body-input').value = '用户随后编辑的正文';
  review.querySelector('textarea').value = '青岛市';
  review.querySelector('button').click();
  assert.equal(app.$('memo-body-input').value, '用户随后编辑的正文');
  assert.equal(app.w.VoiceCorrection.history(app.user).length, 1);
});

test('main assistant ignores realtime partials and corrects the recognized final result', async (t) => {
  const options = { store: {
    [PREFS]: JSON.stringify({ guideSeen: true, voiceEngine: 'local', voiceTodoMode: 'realtime' })
  } };
  const app = await make(t, options);
  seed(app);
  app.$('voice-btn').click();
  app.w.VoiceHost.partial('清岛');
  assert.equal(app.w.VoiceCorrection.history(app.user).length, 0);
  app.$('voice-stop').click();
  app.w.VoiceHost.result('清岛', 'voice-web', 0.72);
  const [event] = app.w.VoiceCorrection.history(app.user);
  assert.equal(event.corrected, '青岛');
  assert.equal(event.source, 'voice-web');
  assert.equal(event.confidence, 0.72);
  const review = app.$('vc-voice-review');
  assert.equal(review.querySelector('pre').textContent, '清岛');
  app.$('voice-edit').value = '青岛市';
  review.querySelector('button').click();
  const [confirmed] = app.w.VoiceCorrection.history(app.user);
  assert.equal(confirmed.raw, '清岛');
  assert.equal(confirmed.corrected, '青岛市');
  assert.equal(confirmed.confirmed, true);
});

test('explicitly canceling an offline recording does not restore it in the next recording', async (t) => {
  const app = await make(t, { store: {
    [PREFS]: JSON.stringify({ guideSeen: true, voiceEngine: 'local', voiceTodoMode: 'dict' })
  } });
  app.$('voice-btn').click();
  assert.equal(app.native.recording, true);
  app.done(app.segment(1), '测试记录');
  app.$('voice-stop').click();
  app.stopped();
  assert.equal(app.$('voice-edit').value, '测试记录');
  assert.equal(app.w.localStorage.getItem('voice.draft'), '测试记录');
  app.$('voice-cancel').click();
  assert.equal(app.w.localStorage.getItem('voice.draft'), null);
  app.$('voice-btn').click();
  app.done(app.segment(2), '周末见面');
  app.$('voice-stop').click();
  app.stopped();
  assert.equal(app.$('voice-edit').value, '周末见面');
  assert.equal(app.$('vc-voice-review').querySelector('pre').textContent, '周末见面');
  assert.equal(app.w.__onNativeBack(), 'handled');
  assert.equal(app.w.localStorage.getItem('voice.draft'), '周末见面');
});

function openGlossary(app) {
  app.$('open-voice-archive').click();
  const dialog = app.$('va-dialog');
  const button = label => [...dialog.querySelectorAll('button')].find(node => node.textContent === label);
  button('GitHub 共享词表').click();
  return { dialog, button };
}

test('archive shows the saved rule source and switching keeps the archive and shared cache intact', async (t) => {
  const app = await make(t);
  seed(app);
  app.$('open-voice-archive').click();
  const choice = app.$('vc-rule-source');
  const status = app.$('vc-rule-source-status');
  assert.deepEqual(Array.from(choice.options, option => option.textContent), [
    '只用本地词库', '只用 GitHub 共享词库', '两者都用（本地优先）'
  ]);
  assert.equal(choice.value, 'both');
  assert.match(status.textContent, /没有可用的共享词条.*同步/);

  const core = app.w.VoiceCorrection;
  const switchTo = value => {
    choice.value = value;
    choice.dispatchEvent(new app.w.Event('change', { bubbles: true }));
  };
  switchTo('local');
  assert.equal(core.getRuleSource(), 'local');
  assert.match(status.textContent, /已保存.*只用本地词库/);
  assert.doesNotMatch(status.textContent, /没有可用的共享词条/);

  const { button } = openGlossary(app);
  core.syncPublic({ schemaVersion: 1, rules: [{ kind: 'place', correct: '北京', wrong: ['北经'] }] }, '粘贴导入');
  button('返回档案').click();
  const savedArchive = JSON.stringify(app.w.AppStorage.read('voiceArchive'));
  const savedGlossary = JSON.stringify(app.w.AppStorage.read('voiceCorrectionShared'));
  switchTo('shared');
  assert.equal(core.getRuleSource(), 'shared');
  assert.match(status.textContent, /已保存.*只用 GitHub 共享词库/);
  assert.doesNotMatch(status.textContent, /没有可用的共享词条/);
  assert.equal(JSON.stringify(app.w.AppStorage.read('voiceArchive')), savedArchive);
  assert.equal(JSON.stringify(app.w.AppStorage.read('voiceCorrectionShared')), savedGlossary);

  const reopened = await make(t, { store: app.backing });
  reopened.$('open-voice-archive').click();
  assert.equal(reopened.$('vc-rule-source').value, 'shared');
});

test('public export clears its preview when the selected terms change', async (t) => {
  const app = await make(t);
  seed(app);
  const { dialog, button } = openGlossary(app);
  const choice = dialog.querySelector('.vc-archive-panel input[type="checkbox"]');
  const preview = dialog.querySelector('[aria-label="公开词表 JSON 预览"]');
  choice.click();
  button('预览公开 JSON').click();
  assert.deepEqual(JSON.parse(preview.value).rules, [{ kind: 'place', correct: '青岛', wrong: ['清岛'] }]);
  choice.click();
  assert.equal(preview.hidden, true);
  assert.equal(preview.value, '');
});

test('public glossary only allows one import while an online sync is in progress', async (t) => {
  const app = await make(t);
  app.w.TodoNative.isNative = () => false;
  const { dialog, button } = openGlossary(app);
  let finishFetch;
  app.w.fetch = (url, options) => {
    assert.equal(url, 'https://raw.githubusercontent.com/peopleonethree/Ji-Yi-Xia/main/shared/voice-corrections.json');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return new Promise(resolve => { finishFetch = resolve; });
  };
  const sync = button('读取并同步公开词表');
  sync.click();
  await Promise.resolve();
  const paste = button('校验并导入');
  assert.equal(paste.disabled, true);
  button('返回档案').click();
  button('GitHub 共享词表').click();
  assert.equal(button('读取并同步公开词表').disabled, true);
  assert.equal(button('校验并导入').disabled, true);
  finishFetch({ ok: true, text: async () => '{"schemaVersion":1,"rules":[]}' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(button('校验并导入').disabled, false);
  assert.match(dialog.querySelector('.vc-archive-panel [role="status"]').textContent, /当前共享词表 0 条/);
});

test('Android glossary sync uses the existing unauthenticated native GET and rejects unsafe responses', async (t) => {
  const app = await make(t);
  const { dialog, button } = openGlossary(app);
  const address = dialog.querySelector('input[type="url"]');
  const statusText = () => dialog.querySelector('.vc-archive-panel [role="status"]').textContent;
  const sync = button('读取并同步公开词表');
  const requests = [];
  let browserRequests = 0;
  app.w.fetch = async () => {
    browserRequests += 1;
    throw new Error('WebView crossed an origin boundary');
  };
  app.w.TodoNative.llmHttp = (...args) => { requests.push(args); return true; };
  const settled = () => new Promise(resolve => setTimeout(resolve, 0));

  const rawURL = address.value;
  address.value = 'https://raw.githubusercontent.com.evil.invalid/owner/repo/ref/public.json';
  sync.click();
  await settled();
  assert.equal(requests.length, 0);
  assert.match(statusText(), /GitHub Raw/);

  address.value = rawURL;
  sync.click();
  await settled();
  const [id, method, url, headers, body, timeout] = requests[0];
  assert.equal(method, 'GET');
  assert.equal(url, 'https://api.github.com/repos/peopleonethree/Ji-Yi-Xia/contents/shared/voice-corrections.json?ref=main');
  assert.equal(JSON.stringify(headers), '{"Accept":"application/vnd.github.raw+json"}');
  assert.equal(body, null);
  assert.equal(timeout, 15000);
  const response = JSON.stringify({ schemaVersion: 1, rules: [{ kind: 'place', correct: '青岛', wrong: ['清岛'] }] });
  app.w.LlmNet.done(id, 200, response);
  await settled();
  assert.match(statusText(), /当前共享词表 1 条/);
  assert.equal(app.w.VoiceCorrection.shared().source, rawURL);
  const saved = JSON.stringify(app.w.VoiceCorrection.shared());

  for (const [status, data, message] of [[302, response, /HTTP 302/],
    [200, ' '.repeat(400001), /词表过大/], [200, '{', /已保留原词表/]]) {
    sync.click();
    await settled();
    app.w.LlmNet.done(requests.at(-1)[0], status, data);
    await settled();
    assert.match(statusText(), message);
    assert.equal(JSON.stringify(app.w.VoiceCorrection.shared()), saved);
  }
  app.w.TodoNative.llmHttp = () => false;
  sync.click();
  await settled();
  assert.match(statusText(), /原生|已保留原词表/);
  assert.equal(browserRequests, 0);
  assert.equal(JSON.stringify(app.w.VoiceCorrection.shared()), saved);
});

test('Android custom Raw glossary URL keeps its ref and uses no extra headers', async (t) => {
  const app = await make(t);
  const { dialog, button } = openGlossary(app);
  const rawURL = 'https://raw.githubusercontent.com/peopleonethree/Ji-Yi-Xia/custom-ref/shared/voice-corrections.json';
  const requests = [];
  app.w.TodoNative.llmHttp = (...args) => { requests.push(args); return true; };
  dialog.querySelector('input[type="url"]').value = rawURL;
  button('读取并同步公开词表').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  const [id, method, url, headers] = requests[0];
  assert.equal(method, 'GET');
  assert.equal(url, rawURL);
  assert.equal(JSON.stringify(headers), '{}');
  app.w.LlmNet.done(id, 200, '{"schemaVersion":1,"rules":[]}');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(app.w.VoiceCorrection.shared().source, rawURL);
});

test('Android glossary sync times out and ignores a late native response', async (t) => {
  const app = await make(t);
  const { dialog, button } = openGlossary(app);
  const sync = button('读取并同步公开词表');
  let requestId;
  let expire;
  const originalTimeout = app.w.setTimeout;
  app.w.setTimeout = (callback, ms, ...args) => {
    if (ms !== 15000) return originalTimeout(callback, ms, ...args);
    expire = callback;
    return originalTimeout(callback, ms, ...args);
  };
  app.w.TodoNative.llmHttp = id => { requestId = id; return true; };
  const saved = JSON.stringify(app.w.VoiceCorrection.shared());
  sync.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(requestId);
  expire();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(sync.disabled, false);
  assert.match(dialog.querySelector('.vc-archive-panel [role="status"]').textContent, /同步超时/);
  app.w.LlmNet.done(requestId, 200, '{"schemaVersion":1,"rules":[]}');
  assert.equal(JSON.stringify(app.w.VoiceCorrection.shared()), saved);
});

test('a pending voice review cannot include a previous account’s transcript', async (t) => {
  const app = await make(t);
  const correction = app.w.VoiceCorrection;
  correction.pending.voice.push({ userId: 'previous', raw: '另一账号的文字', ruleIds: [] });
  correction.receive('当前账号的文字', 'voice', 'voice-web', null);
  app.$('voice-edit').value = '修正的文字';
  correction.showVoiceReview();
  assert.equal(app.$('vc-voice-review'), null);
});
