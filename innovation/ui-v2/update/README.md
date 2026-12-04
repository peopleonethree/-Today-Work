# 「记一下」应用更新测试

手机从用户菜单进入「设置 → 应用更新」，当前版本取自 Android 安装包。点击「检查应用更新」时查询 GitHub 的最新正式发布，只有版本更新且正式 APK 的地址、大小和 SHA-256 齐全时，才显示「下载 APK」。设置页原有的 AI 模型列表更新保留独立入口。

点击下载后交给 Android 下载服务，离开设置页后也可继续传输。返回设置页可查看进度。下载完成时应用核对文件大小和 SHA-256，校验通过后显示文件在系统「下载」中的位置。安装由用户在 Android 中主动发起。

## 打包和验证

- `build_update_apk.py` 需要已归档的 `TodayTodo-1.0.68-lab3.apk`、JDK、Apktool 2.9.3、Android 编译依赖、JSON 编译依赖和 Android Build Tools。运行 `python build_update_apk.py --help` 查看参数。生成的 APK 需先对齐，再用测试签名签署。
- 测试包使用独立的 `com.todaytodo.updatelab`，以 `1.0.68-ui11` 为检查基线，能用线上已有的 `v1.0.68-ui11-cover` 验证发现新版，测试期间无需发布新正式版。
- `ReleaseInfoTest.java` 可与 `ReleaseInfo.java` 一起编译，使用 org.json 依赖和 `java -ea` 验证版本比较及异常发布数据。
- 正式上线遵循项目根目录 `AGENTS.md`。独立测试包只用于测试上线。

- 正式包使用 --production，以已验签的 UI11 封面包为底包，输出 1.0.68-ui12（版本号 73）。发布前核对测试包的更新组件、正式包签名及公开下载摘要。
