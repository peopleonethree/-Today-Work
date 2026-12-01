# 今日待办 · 功能测试版

版本 `1.0.68-lab1`，安卓包名 `com.todaytodo.lab`，桌面名称「今日待办 · 功能测试」。可以与原版 `com.todaytodo.app` 并存，两者各自保存账号和待办。

- 日程按「今天有提醒」「随时可做」分组，其他日期的提醒单独显示。点底部「新待办」打开录入面板。
- 清单支持连续录入、按提醒时间排序、全选和批量完成。两个视图共用原有待办和提醒字段，批量完成确认后一次保存。
- 浅紫色主按钮、悬浮底栏和轻量按压反馈已应用到测试界面。

## 验证记录

四项专项回归通过，覆盖提醒分组、真实提醒字段、返回键与草稿、批量保存失败后的重试，以及排序。360 CSS 像素的 Chromium 模拟键盘测试覆盖录入、视图切换和批量转入已办。全量回归 114 项通过 111 项。其余三项涉及 WAV 录音交接和联系人同步，在 ui9 对照包上同样失败。

APK 已在手机上独立安装并启动，装机字节和交付 APK 的 SHA-256 一致，原版安装路径和 APK 哈希保持不变。本轮未复测锁屏到点响铃。

发布 APK 的 SHA-256 为 `381886c5a23bc49fcd10b239b9c8ea138904f33bf86755a52a3815745490d60e`。

## 重建与测试

需要 Python 3.11 或更新版本、Git 和安卓 SDK Build Tools。重建以本地的 `TodayTodo-v1.0.68-ui9.apk` 为底包。版本名修正后的发布包 SHA-256 为 `231531ba01b4207a3efb1eda79aab6338c7bfd55305c8037911590cfc26a800a`，也可使用旧版底包 `97fb6e1575ee12c8b15defb48201d3141bc35f70106096461896acef781bc959`。

在此目录运行 `python build_android_test.py <ui9.apk> phone-unsigned.apk`。脚本验证底包哈希，应用 `workflow.patch` 并核对 `assets.sha256`，再写入测试包名、独立的内容提供者地址和启动器名称。编译后的原生 DEX、共享库和离线语音模型沿用底包。使用 SDK 的 `zipalign` 对齐，然后用本机测试证书签名并运行 `apksigner verify`。安装前可用 `aapt dump badging` 确认包名为 `com.todaytodo.lab`。

运行浏览器逻辑测试时，先在 `voice-session-fix-20261026` 安装 Node 依赖，再回到此目录。把 `NODE_PATH` 设为该项目的 `node_modules` 绝对路径，执行 `python prepare_assets.py <ui9.apk> --web` 和 `node --test tests/todo-workflow.test.cjs`。
