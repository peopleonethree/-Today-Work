import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../patches/voice-correction.js', import.meta.url), 'utf8');

function fixtures(data = new Map()) {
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

test('the phone import sample reports each conflicting alias once with all candidates', () => {
  const { window, core } = fixtures();
  const archive = { settings: { auto: true }, entries: [] };
  window.VoiceArchive = { load: () => archive };
  const payload = { schemaVersion: 1, rules: [
    { kind: 'place', correct: 'QACloud', wrong: ['QAClod'] },
    { kind: 'place', correct: 'QAOne', wrong: ['QADupe'] },
    { kind: 'place', correct: 'QATwo', wrong: ['QADupe'] }
  ] };
  const imported = core.syncPublic(payload, '粘贴导入');
  assert.deepEqual(imported.rules.map(rule => rule.correct), ['QACloud']);
  assert.deepEqual(imported.conflicts.map(({ alias, alternatives }) => [alias, alternatives]), [
    ['QADupe', ['QAOne', 'QATwo']]
  ]);
  assert.equal(core.receive('QAClod QADupe', 'voice', 'voice-realtime'), 'QACloud QADupe');

  archive.entries.push({ kind: 'phrase', correct: 'QALocal', wrong: ['QAClod', 'QADupe'] });
  const reread = core.shared();
  assert.deepEqual(reread.rules, []);
  assert.deepEqual(reread.conflicts.map(({ alias, alternatives }) => [alias, alternatives]), [
    ['QAClod', ['QALocal', 'QACloud']], ['QADupe', ['QALocal', 'QAOne', 'QATwo']]
  ]);
  assert.equal(core.receive('QAClod QADupe', 'voice', 'voice-realtime'), 'QALocal QALocal');
});

test('legacy cached conflict rows retain all candidates without counting an alias twice', () => {
  const { window, core } = fixtures();
  window.VoiceArchive = { load: () => ({ entries: [] }) };
  window.AppStorage.write('voiceCorrectionShared', { rules: [], conflicts: [
    { alias: 'QADupe', proposed: 'QAOne', alternatives: ['QAOne', 'QATwo'] },
    { alias: 'QADupe', proposed: 'QATwo', alternatives: ['QAOne', 'QATwo', 'QAThree'] }
  ] });
  assert.deepEqual(core.shared().conflicts.map(({ alias, alternatives }) => [alias, alternatives]), [
    ['QADupe', ['QAOne', 'QATwo', 'QAThree']]
  ]);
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

test('cached public aliases follow current local rules after edits and reload', () => {
  const storage = new Map();
  const { window, core } = fixtures(storage);
  const archive = { settings: { auto: true }, entries: [] };
  window.VoiceArchive = { load: () => archive };
  const local = { id: 'l', kind: 'place', correct: '青岛', wrong: ['清岛'] };
  const payload = { schemaVersion: 1, rules: [{ kind: 'place', correct: '海岛', wrong: ['清岛'] }] };
  core.syncPublic(payload, 'test');
  archive.entries.push(local);
  assert.equal(core.receive('去清岛', 'voice', 'voice-realtime'), '去青岛');
  assert.equal(core.shared().conflicts.length, 1);
  core.syncPublic(payload, 'test');
  const restarted = fixtures(storage);
  restarted.window.VoiceArchive = window.VoiceArchive;
  local.enabled = false;
  assert.equal(restarted.core.receive('去清岛', 'voice', 'voice-realtime'), '去海岛');
  assert.equal(restarted.core.shared().conflicts.length, 0);
});

test('invalid payload and failed cache write preserve the last usable public rules', () => {
  const { window, core } = fixtures();
  window.VoiceArchive = { load: () => ({ settings: { auto: true }, entries: [] }) };
  const payload = { schemaVersion: 1, rules: [{ kind: 'place', correct: '青岛', wrong: ['清岛'] }] };
  core.syncPublic(payload, 'last good');
  assert.throws(() => core.syncPublic({ ...payload, schemaVersion: 2 }, 'invalid'));
  window.AppStorage.write = () => false;
  assert.throws(() => core.syncPublic({ ...payload, rules: [] }, 'write failed'));
  assert.equal(core.shared().source, 'last good');
  assert.equal(core.receive('去清岛', 'voice', 'voice-realtime'), '去青岛');
});

test('rule source defaults to both and selects the correct archive after each switch', () => {
  const { window, core } = fixtures();
  window.AppAuth = { currentUser: () => ({ key: 'guest' }) };
  const archive = { settings: { auto: true }, entries: [
    { id: 'local', kind: 'place', correct: 'QALocal', wrong: ['QADupe', 'QAHome'] }
  ] };
  window.VoiceArchive = { load: () => archive };
  const payload = { schemaVersion: 1, rules: [
    { kind: 'place', correct: 'QACloud', wrong: ['QADupe', 'QAClod', 'QASplit'] },
    { kind: 'place', correct: 'QATwo', wrong: ['QASplit'] }
  ] };
  core.syncPublic(payload, 'fixture');
  const text = 'QADupe QAHome QAClod QASplit';
  const recognize = () => core.receive(text, 'voice', 'voice-realtime');
  assert.equal(core.getRuleSource(), 'both');
  assert.equal(recognize(), 'QALocal QALocal QACloud QASplit');
  const initialHistory = core.history('guest');

  assert.equal(core.setRuleSource('local'), true);
  assert.deepEqual(core.history('guest'), initialHistory);
  assert.equal(recognize(), 'QALocal QALocal QAClod QASplit');

  assert.equal(core.setRuleSource('shared'), true);
  assert.deepEqual(core.shared().conflicts.map(entry => entry.alias), ['QASplit']);
  assert.deepEqual(core.syncPublic(payload, 'fixture').conflicts.map(entry => entry.alias), ['QASplit']);
  assert.equal(recognize(), 'QACloud QAHome QACloud QASplit');

  archive.settings.auto = false;
  assert.equal(recognize(), text);
  assert.equal(core.setRuleSource('both'), true);
  assert.equal(recognize(), text);
  archive.settings.auto = true;
  assert.equal(recognize(), 'QALocal QALocal QACloud QASplit');
  assert.equal(archive.entries.length, 1);
  assert.deepEqual(core.history('guest').slice(-1), initialHistory);
});

test('rule source persists through reload and failed writes keep the previous setting', () => {
  const disk = new Map();
  const first = fixtures(disk);
  assert.equal(first.core.setRuleSource('shared'), true);
  const restarted = fixtures(disk);
  assert.equal(restarted.core.getRuleSource(), 'shared');
  assert.equal(restarted.core.setRuleSource('invalid'), false);
  restarted.window.AppStorage.write = () => false;
  assert.equal(restarted.core.setRuleSource('local'), false);
  assert.equal(restarted.core.getRuleSource(), 'shared');
  assert.equal(fixtures(new Map([['voiceCorrectionRuleSource', 'old-unknown']])).core.getRuleSource(), 'both');
});

test('legacy archive and shared cache remain usable across reload and account change', () => {
  const storageSource = readFileSync(new URL('../../../voice-session-fix-20261026/assets/js/storage.js', import.meta.url), 'utf8');
  const archiveSource = readFileSync(new URL('../patches/voice-archive.js', import.meta.url), 'utf8');
  const disk = new Map();
  const localStorage = { getItem: key => disk.get(key) ?? null, setItem: (key, value) => disk.set(key, value) };
  function launch(key) {
    const window = { localStorage, AppAuth: { currentUser: () => ({ key }) } };
    for (const script of [storageSource, archiveSource, source]) new Function('window', script)(window);
    return window;
  }
  const first = launch('a');
  const oldArchive = { v: 1, entries: [{ id: 'old-local', correct: '青岛', wrong: ['清岛'], note: '私人备注' }] };
  first.AppStorage.write('voiceArchive', oldArchive);
  first.AppStorage.write('voiceCorrectionShared', { source: 'old', rules: [{ id: 'old-shared', kind: 'place', correct: '西门', wrong: ['西蒙'] }], conflicts: [] });
  assert.equal(first.VoiceCorrection.receive('清岛西蒙', 'voice', 'voice-realtime'), '青岛西门');
  assert.deepEqual(first.AppStorage.read('voiceArchive'), oldArchive);
  const restarted = launch('a');
  assert.equal(restarted.VoiceArchive.load().entries[0].note, '私人备注');
  assert.equal(restarted.VoiceCorrection.shared().rules.length, 1);
  assert.equal(restarted.VoiceCorrection.history(restarted.VoiceCorrection.currentUser())[0].raw, '清岛西蒙');
  const switched = launch('b');
  assert.deepEqual(switched.VoiceCorrection.history(switched.VoiceCorrection.currentUser()), []);
  assert.equal(switched.VoiceCorrection.receive('清岛西蒙', 'voice', 'voice-realtime'), '青岛西门');
  assert.equal(switched.VoiceCorrection.history('a').length, 1);
});
