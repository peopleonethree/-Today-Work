// 把补丁应用到冻结的原始文件上，产出测试用资源。
//   node build.mjs            → 产出优化版（styles.css / app.js / index.html）
//   node build.mjs --base     → 还原成原始版，用于对照测试
// 只读 orig/，只写 assets/，不碰 G:/About。
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expandIs } from './lib/css-expand.mjs';

const must = (cond, message) => { if (!cond) throw new Error(message); };

const ROOT = fileURLToPath(new URL('.', import.meta.url));

/* 行尾必须以「装机字节」为准，不能跟随检出结果。
   踩过的坑：core.autocrlf、GitHub 归档包、编辑器保存都可能改掉 orig/ 的行尾，
   而旧实现用 eolOf() 把「检出时的行尾」当真值、悄悄照着产，
   结果整条产物哈希漂移，却只有末端的 sha256sum -c 能发现，离根因已经很远。
   这里按 .gitattributes 同源的常量钉死：styles.css / index.html 是 LF，app.js 是 CRLF。 */
const CANON_EOL = { 'styles.css': '\n', 'index.html': '\n', 'message-workbench.css': '\n', 'app.js': '\r\n' };
const warned = new Set();
const eolOf = (name) => {
  const eol = CANON_EOL[name];
  must(eol, `未知文件 ${name}：请先在 build.mjs 的 CANON_EOL 里登记它的行尾`);
  return eol;
};
// 统一行尾：先把 CRLF 和孤立 CR 都归一成 LF，再按目标行尾重写（混合行尾也能收敛）
const toEol = (text, eol) => text.replace(/\r\n?/g, '\n').replace(/\n/g, eol);
const orig = (name) => {
  const raw = readFileSync(join(ROOT, 'orig', name), 'utf8');
  const eol = eolOf(name);
  const crlf = (raw.match(/\r\n/g) || []).length;
  const loneLf = (raw.match(/\n/g) || []).length - crlf;
  const loneCr = (raw.match(/\r(?!\n)/g) || []).length; // 老 Mac 风格的孤立 CR
  const off = eol === '\n' ? crlf > 0 || loneCr > 0 : loneLf > 0 || crlf === 0;
  if (off && !warned.has(name)) {
    warned.add(name);
    console.warn('[warn] orig/%s 的行尾不是预期值（%s），多半是 core.autocrlf 或归档工具改的；已按规范行尾归一，产物仍可复现',
      name, eol === '\n' ? 'LF' : 'CRLF');
  }
  return toEol(raw, eol);
};
const patch = (name) => readFileSync(join(ROOT, 'patches', name), 'utf8');
// 全新克隆里没有 assets/（生成物不入库），写出前按需建目录
const out = (name, text) => {
  const file = join(ROOT, 'assets', name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
// 补丁块按目标文件的行尾重写；目标行尾来自 CANON_EOL，不来自检出
const matchEol = (target, text) => toEol(text, eolOf(target));

// index.html 重排选项行时用（插入的行要和目标文件行尾一致）
const EOL = eolOf('index.html');

function applyApprovedWorkflow() {
  const stage = mkdtempSync(join(tmpdir(), 'jiyixia-workflow-'));
  try {
    const names = ['index.html', join('js', 'app.js')];
    for (const name of names) {
      const target = join(stage, 'assets', name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, toEol(readFileSync(join(ROOT, 'assets', name), 'utf8'), '\n'));
    }
    execFileSync('git', ['apply', '--whitespace=nowarn', join(ROOT, 'patches', 'approved-workflow.patch')], { cwd: stage });
    for (const name of names) {
      const eol = name.endsWith('.js') ? '\r\n' : '\n';
      out(name, toEol(readFileSync(join(stage, 'assets', name), 'utf8'), eol));
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  for (const name of ['brand/app-icon-192.png', 'brand/app-icon-32.png', 'brand/startup-cover.png', 'todo-workflow-bright.css',
    'guide/01.png', 'guide/07.png', 'js/guide-v2.js']) {
    out(name, readFileSync(join(ROOT, 'brand', 'workflow', name)));
  }
  out('todo-workflow.css', readFileSync(join(ROOT, '..', 'lab1', 'styles', 'todo-workflow.css')));
}

function applyCorrectionHooks() {
  const name = join('js', 'app.js');
  let script = toEol(readFileSync(join(ROOT, 'assets', name), 'utf8'), '\n');
  const hooks = [
    [`          req.body || null, req.timeout || 20000)) return;
      } catch (error) {
        /* 落到 fetch */
      }
    }
    fetchRequest(id, req);`, `          req.body || null, req.timeout || 20000)) {
          return function () { delete llmNetPending[id]; };
        }
      } catch (error) {
        /* 通用请求仍可回退到 fetch。 */
      }
    }
    if (req.nativeOnly) {
      delete llmNetPending[id];
      cb('原生网络桥不可用', 0, '');
      return;
    }
    fetchRequest(id, req);`],
    ['  global.LlmNet = {', `  global.LlmNet = {
    getPublicGlossary: function (url, timeout, cb) {
      var builtIn = url === 'https://raw.githubusercontent.com/peopleonethree/Ji-Yi-Xia/main/shared/voice-corrections.json';
      return legacyNetRequest({
        method: 'GET',
        url: builtIn ? 'https://api.github.com/repos/peopleonethree/Ji-Yi-Xia/contents/shared/voice-corrections.json?ref=main' : url,
        headers: builtIn ? { Accept: 'application/vnd.github.raw+json' } : {},
        timeout: timeout,
        nativeOnly: true
      }, cb);
    },`],
    ['function openVoiceLayer(keep) {\n    if (!keep) {', `function openVoiceLayer(keep) {\n    if (!keep) {\n      if (global.VoiceCorrection) global.VoiceCorrection.reset('voice');`],
    ['function closeVoiceLayer() {', `function closeVoiceLayer() {\n    if (global.VoiceCorrection) { global.VoiceCorrection.closeVoiceReview(); global.VoiceCorrection.reset('voice'); }`],
    ["    if (!quiet) toast('已取消语音输入');", "    if (!quiet) {\n      clearVoiceDraft();\n      toast('已取消语音输入');\n    }"],
    [": undefined);\n  }\n\n  /** 识别失败 / 引擎不开放", ": undefined);\n    if (voiceText && global.VoiceCorrection) global.VoiceCorrection.showVoiceReview();\n  }\n\n  /** 识别失败 / 引擎不开放"],
    ['      absorbDictationText(text);', '      absorbDictationText(text, parsed && parsed.confidence);'],
    ['function absorbDictationText(text) {\n    text = panelSpokenText(text);',
      `function absorbDictationText(text, confidence) {\n    if (global.VoiceCorrection) text = global.VoiceCorrection.receive(text, 'voice', 'voice-dictation', confidence);\n    text = panelSpokenText(text);`],
    ["      voiceText = joinVoiceParts(edited, text);\n      if (el.voiceEdit) el.voiceEdit.value = voiceText;\n      renderVoiceText();",
      "      voiceText = joinVoiceParts(edited, text);\n      if (el.voiceEdit) el.voiceEdit.value = voiceText;\n      renderVoiceText();\n      if (global.VoiceCorrection) global.VoiceCorrection.showVoiceReview();"],
    ["    result: function (text) {\n      if (voiceOwner === 'memo') return memoVoiceEvent('result', text);",
      "    result: function (text, source, confidence) {\n      if (voiceOwner === 'memo') return memoVoiceEvent('result', text);"],
    ["      var seg = String(text == null ? '' : text).trim();\n      seg = panelSpokenText(seg);",
      "      var seg = String(text == null ? '' : text).trim();\n      if (seg && global.VoiceCorrection) seg = global.VoiceCorrection.receive(seg, 'voice', source === 'voice-web' ? source : 'voice-realtime', confidence);\n      seg = panelSpokenText(seg);"],
    [`      var isFinal = true;
      try {
        var last = event.results[event.results.length - 1];
        text = (last && last[0] && last[0].transcript) || '';
        isFinal = !!(last && last.isFinal);`, `      var isFinal = true;
      var confidence = null;
      try {
        var last = event.results[event.results.length - 1];
        text = (last && last[0] && last[0].transcript) || '';
        isFinal = !!(last && last.isFinal);
        confidence = last && last[0] && last[0].confidence;`],
    ['      if (global.VoiceHost && global.VoiceHost.result) global.VoiceHost.result(text);',
      "      if (global.VoiceHost && global.VoiceHost.result) global.VoiceHost.result(text, 'voice-web', confidence);"],
    ['host[name] = function (a) { voiceLog(name, a); return raw.call(this, a); };',
      'host[name] = function (a) { voiceLog(name, a); return raw.apply(this, arguments); };'],
    ['function openMemoSheet(id) {', 'function openMemoSheet(id) {\n    if (global.VoiceCorrection) global.VoiceCorrection.closeMemoReview();'],
    ['    show(el.memoLayer, false);\n    memoUi.id = \'\';\n  }',
      '    if (global.VoiceCorrection) global.VoiceCorrection.closeMemoReview();\n    show(el.memoLayer, false);\n    memoUi.id = \'\';\n  }'],
    ['function memoVoiceAbsorb(text) {\n    memoVoicePaintText(text);',
      `function memoVoiceAbsorb(text, prepared) {\n    var correction = global.VoiceCorrection;\n    if (!prepared) {\n      if (correction) text = correction.receive(text, 'memo', 'memo-realtime', null);\n      text = restoreVoiceNames(text);\n    }\n    var insert = memoVoice.pos + memoVoice.glue.length;\n    memoVoicePaintText(text);\n    if (correction && el.memoBodyInput) {\n      correction.anchorMemo(text, insert, el.memoBodyInput.value);\n      correction.showMemoReview();\n    }`],
    ['if (text) memoVoiceAbsorb(restoreVoiceNames(text));', 'if (text) memoVoiceAbsorb(text);'],
    ['          memoDictCommit(mtext);', '          memoDictCommit(mtext, mparsed && mparsed.confidence);'],
    ['function memoDictCommit(text) {', 'function memoDictCommit(text, confidence) {'],
    ['    var digits = spokenDigitCandidate(restoreVoiceNames(text));', `    if (global.VoiceCorrection) text = global.VoiceCorrection.receive(text, 'memo', 'memo-dictation', confidence);\n    var digits = spokenDigitCandidate(restoreVoiceNames(text));`],
    ['    memoVoiceAbsorb(text);\n    if (memoDigits)', '    memoVoiceAbsorb(text, true);\n    if (memoDigits)']
  ];
  for (const [from, to] of hooks) {
    const first = script.indexOf(from);
    must(first >= 0 && script.indexOf(from, first + 1) < 0, `语音纠错挂钩未唯一命中：${from.slice(0, 70)}`);
    script = script.slice(0, first) + to + script.slice(first + from.length);
  }
  out(name, toEol(script + '\n' + patch('voice-correction.js') + '\n' + patch('correction-ui.js'), '\r\n'));
}

/* 静态资源：assets/ 是生成物、不入库，全新克隆里只有本脚本写出的那几个文件，
   而 index.html 还引用 js/storage.js、js/ai/*、js/data/*、message-workbench.css 等，
   缺一个就是 404、页面起不来。这里先把基线 assets/ 整树复制过来（保留 js/ai、js/data 等
   子目录结构，按字节复制，不经过编码转换），再由下面的代码写出本层产出的文件覆盖同名项。
   基线位置默认取仓库里的 voice-session-fix-20261026/assets，可用 UI_BASE_ASSETS 覆盖。 */
const BASE_ASSETS = process.env.UI_BASE_ASSETS || join(ROOT, '..', '..', 'voice-session-fix-20261026', 'assets');
/* 这几个由构建产出，复制阶段直接跳过（避免先拷旧字节再覆盖的无谓写入） */
const GENERATED = new Set(['styles.css', 'index.html', 'message-workbench.css', join('js', 'app.js')]);
let copied = 0;

function copyStatic(dir, rel = '') {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? join(rel, ent.name) : ent.name;
    const src = join(dir, ent.name);
    if (ent.isDirectory()) { copyStatic(src, relPath); continue; }
    if (GENERATED.has(relPath)) continue;
    const dst = join(ROOT, 'assets', relPath);
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
    copied++;
  }
}

must(existsSync(BASE_ASSETS), `基线资源目录不存在：${BASE_ASSETS}（可用 UI_BASE_ASSETS 指定）`);
copyStatic(BASE_ASSETS);


function moveOptions(html) {
  // 1) 「消息提醒与词库」从独占一行，挪到选项行右端
  const entryRe = /[ \t]*<button type="button" class="btn btn--ghost btn--sm" id="open-message-workbench">消息提醒与词库<\/button>\r?\n/;
  // 2) 「添加附件」从输入行，挪到选项行，变成带文字的选项标签
  const drawRe = /[ \t]*<button class="addbar__mic" id="draw-btn" type="button" aria-label="添加附件" title="添加附件">\r?\n[\s\S]*?<\/button>\r?\n/;
  must(entryRe.test(html), 'index.html：找不到词库入口按钮');
  must(drawRe.test(html), 'index.html：找不到附件按钮');
  html = html.replace(entryRe, '');
  html = html.replace(drawRe, '');

  const hintAt = html.indexOf('<p class="addbar__hint" id="add-hint" role="alert"></p>');
  must(hintAt > 0, 'index.html：找不到 addmeta 结尾');
  const divAt = html.lastIndexOf('</div>', hintAt);
  must(divAt > 0 && hintAt - divAt < 80, 'index.html：addmeta 结构和预期不符');
  // 插在 </div> 那一行的行首，缩进才对得上
  const closeAt = html.lastIndexOf(EOL, divAt) + EOL.length;
  const chips = [
    '            <button type="button" class="optchip" id="draw-btn" aria-label="添加附件" title="添加附件">',
    '              <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">',
    '                <path d="M8.5 12.5l5.7-5.7a2.4 2.4 0 0 1 3.4 3.4l-7.5 7.5a4 4 0 0 1-5.7-5.7l7.1-7.1" fill="none"',
    '                      stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />',
    '              </svg>',
    '              <span>添加附件</span>',
    '            </button>',
    '            <button type="button" class="optlink" id="open-message-workbench">消息提醒与词库</button>',
    '          ',
  ].join(EOL);
  return html.slice(0, closeAt) + chips + html.slice(closeAt);
}

if (process.argv.includes('--base')) {
  out('styles.css', orig('styles.css'));
  out(join('js', 'app.js'), orig('app.js'));
  out('index.html', orig('index.html'));
  out('message-workbench.css', orig('message-workbench.css'));
  console.log('已还原为原始版（静态资源 %d 个已就位）', copied);
} else {
  const cssEol = eolOf('styles.css');
  let css = orig('styles.css');
  if (!css.endsWith(cssEol)) css += cssEol;
  /* 二分定位用：UI_SECTIONS="0,2,5" 只带第 0/2/5 段；UI_NOJS=1 不带脚本补丁。平时不设这两个变量。 */
  let ui = patch('ui-v2.css');
  if (process.env.UI_SECTIONS) {
    const keep = new Set(process.env.UI_SECTIONS.split(','));
    ui = ui.split(/(?=^\/\* -+ \d+\. )/m).filter((part) => {
      const m = part.match(/^\/\* -+ (\d+)\./);
      return !m || keep.has(m[1]);
    }).join('');
  }
  if (!process.env.UI_NOEXPAND) {
    const before = ui;
    ui = expandIs(ui);
    must(!/:is\(/.test(ui.replace(/\/\*[\s\S]*?\*\//g, '')), 'expandIs：展开后仍有 :is(');
    console.log('已展开 :is()：源文件 %d 处，规则块 %d → %d', (before.match(/:is\(/g) || []).length, (before.match(/\{/g) || []).length, (ui.match(/\{/g) || []).length);
  }
  /* 二分定位用：UI_DROPVAR=1 把所有带 var() 的声明整条去掉（只为量「变量解析」在样式重算里占多少，产出的页面不可用）。 */
  if (process.env.UI_DROPVAR) {
    const { walkRules } = await import('./lib/css-expand.mjs');
    let dropped = 0;
    ui = walkRules(ui, (sel, body) => {
      const kept = body.split('\n').filter((l) => { if (!/^\s*[^/]*?var\(/.test(l)) return true; dropped++; return false; });
      return [[sel, kept.join('\n')]];
    });
    console.log('UI_DROPVAR：去掉了 %d 条带 var() 的声明', dropped);
  }
  out('styles.css', css + matchEol('styles.css', ui));

  const jsEol = eolOf('app.js');
  let js = orig('app.js');
  if (!js.endsWith(jsEol)) js += jsEol;
  /* 「常用人名」已由常用词档案库取代并整体下线：识别纠错不再读 prefs.voiceNames，
     加载时把遗留值清成空串（下一次保存偏好时旧数据随之从存储里消失）。
     orig/ 是冻结原件，所以用定点替换而不是改源码；每条必须恰好命中一次，命中不了就报错。 */
  const REPLACES = [
    ['var configured = normalizeVoiceNames([prefs.voiceNames || \'\', libraryNames].join(\'、\'));',
     'var configured = normalizeVoiceNames(libraryNames);'],
    ['prefs.voiceNames = normalizeVoiceNames(raw.voiceNames);',
     'prefs.voiceNames = \'\';'],
  ];
  for (const [from, to] of REPLACES) {
    const first = js.indexOf(from);
    must(first >= 0 && js.indexOf(from, first + 1) < 0, `app.js 定点替换未唯一命中：${from.slice(0, 40)}…`);
    js = js.slice(0, first) + to + js.slice(first + from.length);
  }
  /* 补丁按顺序拼接：键盘稳定层 → 常用词档案 → 遗留功能清理（清理要在档案之后，
     档案库入口按钮挂在设置页旧控件旁边，清理只删旧控件、不动入口按钮） */
  const jsPatches = ['kb-stable.js', 'voice-archive.js', 'cleanup-legacy.js'];
  if (!process.env.UI_NOJS) {
    out(join('js', 'app.js'), js + jsPatches.map((name) => matchEol('app.js', patch(name))).join(''));
  } else {
    out(join('js', 'app.js'), js);
  }
  execFileSync(process.execPath, ['--check', join(ROOT, 'assets', 'js', 'app.js')], { stdio: 'inherit' });

  const brandIcon = readFileSync(join(ROOT, '..', '..', 'docs', 'brand-icon.png'));
  out(join('brand', 'app-icon.png'), brandIcon);
  const html = moveOptions(orig('index.html'))
    .replace(/<meta name="description" content="[^"]+" \/>/,
      '<meta name="description" content="记一下，随手记语音、笔记和待办，需要时设置提醒。" />')
    .replace('<title>今日待办</title>', '<title>记一下</title>' + EOL +
      '  <link rel="icon" href="brand/app-icon.png" type="image/png" />')
    .replace(/(<div class="auth__logo" aria-hidden="true">)[\s\S]*?(<\/div>)/,
      '$1<img width="40" height="40" src="brand/app-icon.png" alt="" />$2')
    .replace('auth__title">今日待办', 'auth__title">记一下')
    .replace(/\s*<img class="auth__cover"[\s\S]*?\/>/, '')
    .replace('topbar__title">今日待办', 'topbar__title">记一下');
  out('index.html', html);
  if (!process.env.UI_NOJS) {
    applyApprovedWorkflow();
    applyCorrectionHooks();
    execFileSync(process.execPath, ['--check', join(ROOT, 'assets', 'js', 'app.js')], { stdio: 'inherit' });
  }
  // 消息工作台样式本层不改，但要跟着产物一起就位（orig/ 是冻结原件，原样写出）
  out('message-workbench.css', orig('message-workbench.css'));
  console.log('已产出优化版（styles.css +%d 行，app.js +%d 行，index.html 已调整选项行，静态资源 %d 个已就位）',
    ui.split('\n').length,
    jsPatches.reduce((n, name) => n + patch(name).split('\n').length, 0),
    copied);
}
