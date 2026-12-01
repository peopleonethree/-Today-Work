import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../patches/voice-correction.js', import.meta.url), 'utf8');

function fixtures() {
  const data = new Map();
  const window = { AppStorage: {
    read: (key, fallback) => data.has(key) ? structuredClone(data.get(key)) : fallback,
    write: (key, value) => (data.set(key, structuredClone(value)), true)
  } };
  new Function('window', source)(window);
  return { window, core: window.VoiceCorrection };
}

test('passive correction skips conflicts, protected answers and pieces of numbers', () => {
  const { core } = fixtures();
  const rules = [
    { id: 'a', correct: '姜俊杰', wrong: ['姜俊结', '姜俊捷'] },
    { id: 'b', correct: '江俊杰', wrong: ['姜俊捷'] },
    { id: 'c', correct: '123', wrong: ['124'] },
    { id: 'd', correct: '答辩室', wrong: ['姜俊杰'] }
  ];
  assert.equal(core.applyExact('姜俊结见姜俊捷，01245、124', rules).text, '姜俊杰见姜俊捷，01245、123');
});

test('private records retain raw text and metadata and are scoped to the local account', () => {
  const { core } = fixtures();
  assert.ok(core.record({ userId: 'a', raw: '原始听写', corrected: '人工修正', trigger: 'manual',
    source: 'memo-dictation', scene: '笔记', confidence: null, confirmed: true }));
  const event = core.history('a')[0];
  assert.equal(event.raw, '原始听写');
  assert.equal(event.corrected, '人工修正');
  assert.equal(event.confidence, null);
  assert.ok(Number.isFinite(event.createdAt));
  assert.deepEqual(core.history('b'), []);
});

test('sync reports incompatible mappings, and public export omits private fields', () => {
  const { core } = fixtures();
  const local = [{ id: 'l', correct: '西门', wrong: ['西蒙'], kind: 'place', scene: '私人日程' }];
  const payload = { schemaVersion: 1, rules: [{ correct: '西门', wrong: ['西盟'], kind: 'place' },
    { correct: '南门', wrong: ['西蒙'], kind: 'place' }] };
  const result = core.mergePublic(payload, local, 'https://raw.githubusercontent.com/example/project/main/shared/voice-corrections.json');
  assert.equal(result.rules.length, 1);
  assert.equal(result.conflicts.length, 1);
  const exported = core.exportPublic(local);
  assert.equal(JSON.stringify(exported).includes('私人日程'), false);
  assert.throws(() => core.mergePublic({ schemaVersion: 1, rules: [{ correct: '保密', wrong: ['抱密'], raw: '原始转写' }] }, local, 'test'));
});

test('automatic records keep the actual engine confidence and manual recording still works with auto off', () => {
  const { window, core } = fixtures();
  window.AppAuth = { currentUser: () => ({ key: 'guest' }) };
  const data = { settings: { auto: true }, entries: [{ id: 'entry', enabled: true, correct: '青岛', wrong: ['清岛'] }] };
  window.VoiceArchive = { load: () => data };
  assert.equal(core.receive('明天去清岛', 'voice', 'voice-web', 0.63), '明天去青岛');
  assert.equal(core.history('guest')[0].confidence, 0.63);
  assert.equal(core.history('guest')[0].confirmed, false);
  data.settings.auto = false;
  assert.equal(core.receive('清岛', 'memo', 'memo-dictation'), '清岛');
  assert.equal(core.history('guest').length, 1);
  core.record({ ...core.pending.memo.event, corrected: '青岛', trigger: 'manual', confirmed: true });
  assert.equal(core.history('guest')[0].confirmed, true);
  assert.equal(core.history('guest')[0].confidence, null);
});

test('checked-in GitHub registry is shareable and has no ambiguous aliases', () => {
  const { core } = fixtures();
  const registry = JSON.parse(readFileSync(new URL('../../../shared/voice-corrections.json', import.meta.url), 'utf8'));
  const merged = core.mergePublic(registry, [], 'registry');
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.rules.length, registry.rules.length);
});
