# 雨课堂课件PDF下载工具 (增强版)

**在雨课堂页面自动生成PDF版本课件提供下载**

本项目基于 **章鱼DS（PillarsZhang）** 原创开发的 [Rain-Classroom-PDF-Direct-Download](https://github.com/PillarsZhang/Rain-Classroom-PDF-Direct-Download)（[Greasy Fork #424050](https://greasyfork.org/scripts/424050)）以及 **Nanboom233** 维护的上游仓库 [Nanboom233/yuketang_pdf](https://github.com/Nanboom233/yuketang_pdf)（[Greasy Fork #595311](https://greasyfork.org/scripts/595311)），严格依据 **MIT License** Fork 并继续增强维护。

## 注意 / Attention

推送的脚本代码由 `src/` 通过 webpack 无压缩打包生成，所有源代码均可在 [GitHub](https://github.com/chaohanxuanplus-a11y/yuketang_pdf) 上查验！

The published userscript is packaged from `src/` by webpack without compression. All source code can be inspected on [GitHub](https://github.com/chaohanxuanplus-a11y/yuketang_pdf)!

## 简介

雨课堂虽然有原生的打印功能，但是存在设置页面、拉伸图像、打印PDF等各种麻烦。于是乎给雨课堂加了个下载按钮，该脚本能够自动生成课件的PDF版本，只需要点击一下~

![Rain-Classroom-PDF-Direct-Download-Screenshot-1](./docs/images/screenshot_pizyds_rain_v1.3.0.png)

## 安装与反馈

- 一键安装（GitHub Raw，Tampermonkey 可自动识别安装与更新）：  
  [点击安装 rain-classroom-pdf-direct-download.user.js](https://raw.githubusercontent.com/chaohanxuanplus-a11y/yuketang_pdf/main/dist/rain-classroom-pdf-direct-download.user.js)
- 版本发布页：[GitHub Releases](https://github.com/chaohanxuanplus-a11y/yuketang_pdf/releases)
- 仓库与问题反馈：[chaohanxuanplus-a11y/yuketang_pdf](https://github.com/chaohanxuanplus-a11y/yuketang_pdf)（[Issues](https://github.com/chaohanxuanplus-a11y/yuketang_pdf/issues)）

## 增强与更新说明

适配了 [雨课堂网页版 v2](https://www.yuketang.cn/v2/web)、[新版课堂报告页](https://www.yuketang.cn/v2/web/student-lesson-report/) 以及 `/pro/lms/...`、`/v2/web/xcloud/...` 等图文课件页，关键更新如下：

- *1.5.0* **增强版正式发布**：
  - **按课件原页码重排并自动去重**：自动读取网页端标注的原课件页码标识（如 `P1`、`P2`），按原课件文件顺序重排并去除老师回翻、重复播放产生的冗余页，同步精确重映射客观题答案索引；支持在配置面板中通过“按课件原页码重排去重”开关随时开启/关闭（默认开启）。
  - **稳定可靠的外部依赖源**：全量切换 `jsPDF`、`html2canvas` 与 `jQuery` 为经过 SHA-256 校验的 `cdnjs.cloudflare.com` 镜像源，解决部分网络环境下原 CDN 失效导致脚本无法加载的问题。
  - **课堂报告页跳页与无打印菜单容错**：支持包含跳页、单份课件非首页开讲以及未开启打印菜单的报告正常拆分与导出；并将非传统页面的按钮注入超时提示改为控制台警告，避免阻塞弹窗。
  - **通用课件悬浮导出兜底模块**：新增右下角可拖拽悬浮按钮 `📥 导出课件 PDF`，适配 `/pro/lms/...`、`/v2/web/xcloud/...` 等仅支持单张保存的课件页面，支持自动滚动触发懒加载、跨域原图拉取与无白边原比例 PDF 合成（跨域拉图使用了 `@grant GM_xmlhttpRequest` 与 `@connect *`）。
- *1.4.0* 移除 DRM 设置和 PDF 元数据注入，改为版权提醒；更新项目维护信息与 GitHub 地址
- *1.3.5* 旧版课堂页面自动等待习题并附加答案，采集失败时提示重试，下载后恢复页面状态
- *1.3.4* 支持新版课堂报告页：在标题栏选择课件，按实际划分提供单份下载和全部分别下载，并自动附加习题正确答案；保留旧版图片和 HTML 课件兼容
- *1.3.3* 升级 jsPDF 至 4.2.1，普通 JPEG 保留原图直接嵌入，其他图片采用带透明度的无损转换；保留旧浏览器和特殊图片的 PNG 回退
- *1.3.2* 外部库依赖增加校验参数与开发时的校验比对脚本
- *1.3.1* 优化了生成速度、报错信息，修复了图片格式兼容、面板不刷新的Bug
- *1.3.0* 加入了配置界面，支持改变答案字体
- *1.2.0* 支持发布类型为“课件”（区别于“课堂”）类型的PPT的下载(Beta)
- *1.1.0* 支持插入客观题答案，支持点击开关来开启或关闭
- *1.0.6* 修改了链接匹配，支持其它分区域雨课堂，如荷塘、长江、黄河

## 构建方式

```bash
npm install
npm run build
```

构建产物位于 `dist/rain-classroom-pdf-direct-download.user.js`。

## 开源协议与版权声明 / License & Attribution

- **原创与上游溯源**：
  - 原创作者：**章鱼DS（PillarsZhang）** — [PillarsZhang/Rain-Classroom-PDF-Direct-Download](https://github.com/PillarsZhang/Rain-Classroom-PDF-Direct-Download)（[Greasy Fork #424050](https://greasyfork.org/scripts/424050)）
  - 上游维护：**Nanboom233** — [Nanboom233/yuketang_pdf](https://github.com/Nanboom233/yuketang_pdf)（[Greasy Fork #595311](https://greasyfork.org/scripts/595311)）
  - 当前增强 Fork：**chaohanxuanplus-a11y** — [chaohanxuanplus-a11y/yuketang_pdf](https://github.com/chaohanxuanplus-a11y/yuketang_pdf)
- **开源协议**：本项目严格遵循 [MIT License](./LICENSE)，完整保留原作者及上游维护者的版权声明（`Copyright (c) 2021-2026 章鱼DS, Nanboom233`）与全部许可条款；本 Fork 仅对 `1.5.0` 及后续新增与修改部分主张贡献。
- **第三方开源组件致谢**：[jsPDF](https://github.com/parallax/jsPDF)、[html2canvas](https://github.com/niklasvh/html2canvas)、[jQuery](https://jquery.com/)、[Bootstrap](https://getbootstrap.com/)。
- **课件版权声明**：本工具仅用于将本人已获授权浏览的雨课堂课程资料整理为本地 PDF 供个人学习复习；下载所得课件版权归授课教师及学校所有，**严禁二次传播、公开发布或用于任何商业用途**。
