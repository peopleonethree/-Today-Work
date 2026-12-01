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
  app.w.VoiceHost.result('清岛', 'voice-web', 0.72);
  const [event] = app.w.VoiceCorrection.history(app.user);
  assert.equal(event.corrected, '青岛');
  assert.equal(event.source, 'voice-web');
  assert.equal(event.confidence, 0.72);
});
