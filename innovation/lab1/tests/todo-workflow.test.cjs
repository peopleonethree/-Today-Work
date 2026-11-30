const { test } = require('node:test');
const assert = require('node:assert/strict');
const { make, sleep } = require('./app-env.cjs');

const now = +new Date(2026, 10, 30, 9, 0);

function submit(env, text) {
  env.$('new-todo').value = text;
  env.$('form-add').dispatchEvent(new env.w.Event('submit', { bubbles: true, cancelable: true }));
}

function pending(env, text) {
  return [...env.$('todo-list').querySelectorAll('.todo')].find(row => row.querySelector('.todo__text').textContent === text);
}

function stored(env) {
  return env.w.AppStorage.read('todos:' + env.user, []);
}

test('the journal uses the real add form and separates todays, other and unscheduled reminders', async t => {
  const env = await make(t);
  env.w.Date.now = () => now;
  submit(env, '在0805时准备早点');
  submit(env, '买牛奶');
  env.$('todo-mode-journal').click();
  assert.equal(env.$('todo-composer').classList.contains('is-hidden'), true);
  env.$('todo-journal-add').click();
  assert.equal(env.$('todo-composer').getAttribute('role'), 'dialog');
  env.$('new-todo').value = '保留草稿';
  assert.equal(env.w.__onNativeBack(), 'handled');
  assert.equal(env.$('todo-composer').classList.contains('is-hidden'), true);
  env.$('todo-journal-add').click();
  assert.equal(env.$('new-todo').value, '保留草稿');
  submit(env, '在1630时交报告');
  assert.equal(env.$('todo-composer').classList.contains('is-hidden'), true);
  assert.equal(pending(env, '交报告').dataset.todoGroup, 'today');
  assert.equal(pending(env, '准备早点').dataset.todoGroup, 'other');
  assert.equal(pending(env, '买牛奶').dataset.todoGroup, 'anytime');
  assert.equal(stored(env).find(todo => todo.text === '交报告').dueAt, +new Date(2026, 10, 30, 16, 30));
  env.$('todo-mode-list').click();
  assert.equal(env.$('todo-composer').classList.contains('is-hidden'), false);
  assert.equal(env.$('todo-list').querySelectorAll('.todo').length, 3);
});

test('batch completion asks once, saves the same tasks and appears in the archive', async t => {
  const env = await make(t);
  const updates = [];
  env.w.TodoNative.sync = rows => updates.push(rows.map(todo => todo.done));
  submit(env, '核对报告');
  submit(env, '整理文件');
  env.$('todo-select').click();
  env.$('todo-all').click();
  assert.match(env.$('todo-selection-count').textContent, /2/);
  assert.equal(stored(env).filter(todo => todo.done).length, 0);
  env.$('todo-selection-complete').click();
  env.$('confirm-cancel').click();
  await sleep(0);
  assert.equal(stored(env).filter(todo => todo.done).length, 0);
  env.$('todo-selection-complete').click();
  const before = updates.length;
  env.$('confirm-ok').click();
  await sleep(0);
  assert.equal(stored(env).filter(todo => todo.done).length, 2);
  assert.equal(updates.length - before, 1);
  assert.deepEqual(Array.from(updates.at(-1)), [true, true]);
  env.$('tab-archive').click();
  assert.equal(env.$('archive-list').querySelectorAll('.arc').length, 2);
});

test('batch storage failure keeps every task pending and keeps the selection for retry', async t => {
  const env = await make(t);
  submit(env, '核对报告');
  submit(env, '整理文件');
  env.$('todo-select').click();
  env.$('todo-all').click();
  const storage = env.w.AppStorage;
  const realWrite = storage.write;
  storage.write = (key, value) => key.startsWith('todos:') ? false : realWrite(key, value);
  env.$('todo-selection-complete').click();
  env.$('confirm-ok').click();
  await sleep(0);
  assert.equal(stored(env).filter(todo => todo.done).length, 0);
  assert.match(env.$('todo-selection-count').textContent, /2/);
  assert.match(env.$('toast').textContent, /保存失败/);
  storage.write = realWrite;
  env.$('todo-selection-complete').click();
  env.$('confirm-ok').click();
  await sleep(0);
  assert.equal(stored(env).filter(todo => todo.done).length, 2);
});

test('the active list can sort by reminder time with unscheduled items last', async t => {
  const env = await make(t);
  env.w.Date.now = () => now;
  submit(env, '在1700时交晚班');
  submit(env, '在1030时拿钥匙');
  submit(env, '整理抽屉');
  env.$('sort-btn-active').click();
  [...env.$('sort-list').querySelectorAll('button')].find(button => button.textContent.includes('提醒时间')).click();
  assert.deepEqual([...env.$('todo-list').querySelectorAll('.todo__text')].map(text => text.textContent),
    ['拿钥匙', '交晚班', '整理抽屉']);
  env.$('tab-archive').click();
  env.$('sort-btn-archive').click();
  assert.doesNotMatch(env.$('sort-list').textContent, /提醒时间/);
});
