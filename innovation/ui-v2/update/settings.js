(function () {
  'use strict';
  var host = window.AndroidHost;
  var status = document.getElementById('app-update-status');
  var version = document.getElementById('app-update-version');
  var check = document.getElementById('app-update-check');
  var download = document.getElementById('app-update-download');
  var progress = document.getElementById('app-update-progress');
  var settings = document.getElementById('settings-layer');
  if (!host || typeof host.appUpdate !== 'function') {
    status.textContent = '请在 Android 应用中检查和下载新版本。';
    check.disabled = true;
    return;
  }
  version.textContent = host.appReleaseVersion();

  function paint(state) {
    if (!state.phase) return;
    var downloading = state.phase === 'downloading' || state.phase === 'verifying';
    check.disabled = downloading || state.phase === 'checking';
    download.hidden = state.phase !== 'available' && state.phase !== 'retry';
    progress.hidden = !downloading;
    progress.value = state.size > 0 ? Math.min(100, 100 * state.bytes / state.size) : 0;
    var message = state.message;
    if (state.phase === 'available' && state.size > 0) {
      message += '（' + (state.size / 1048576).toFixed(1) + ' MiB）';
    }
    if (status.textContent !== message) status.textContent = message;
  }

  function command(action, message) {
    check.disabled = true;
    download.hidden = true;
    status.textContent = message;
    host.appUpdate(action);
  }

  check.addEventListener('click', function () {
    command('check', '正在检查 GitHub 正式版…');
  });
  download.addEventListener('click', function () {
    command('download', '正在准备下载安装包…');
  });
  window.setInterval(function () {
    if (!document.hidden && !settings.classList.contains('is-hidden')) {
      paint(JSON.parse(host.appUpdate('status')));
    }
  }, 900);
})();
