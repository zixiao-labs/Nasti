# Nasti Hot Path

C 方案以镂空的 N 表现模块路径，以右侧缺口中的珊瑚色半圆表现热更新。标志在两种主题下使用相同轮廓。

![README 与 DevTools 的明暗展示](./preview.png)

[打开响应式展示](./preview.html) · [图片生成原稿与提示词](./source/README.md)

## 展示规则

| 场景 | 资源 | 用法 |
| --- | --- | --- |
| GitHub / npm README | [带底色横版](./assets/nasti-readme.svg) | 标题居中，图像宽 320px，替代文本为 `Nasti`。SVG 自带底色，不依赖页面主题或系统配色；随 npm 包发布，支持离线查看。 |
| 已知背景的横版展示 | [浅色横版](./assets/nasti-horizontal-light.svg) · [深色横版](./assets/nasti-horizontal-dark.svg) | 透明底，按实际背景选择。 |
| DevTools Dock | [浅色符号](./assets/nasti-symbol-light.svg) · [深色符号](./assets/nasti-symbol-dark.svg) | 28px 图像，搭配可见工具提示和按钮可访问名称 `Nasti DevTools`。选中状态用 Dock 的底线或背景表达。 |
| DevTools 面板标题 | 同 Dock | 22px 图像，旁边显示 `Nasti DevTools`。图像用空替代文本，避免重复朗读。 |
| 浏览器标签 | [自适应 SVG](./assets/nasti-favicon.svg) · [ICO](./assets/nasti-favicon.ico) · [32px PNG](./assets/nasti-favicon-32.png) | 16–20px 使用简化版。右侧缺口和 N 保持通透。 |
| 方形容器 | [竖版浅色](./assets/nasti-stacked-light.svg) · [竖版深色](./assets/nasti-stacked-dark.svg) · [App 图标](./assets/nasti-app-icon.svg) | 竖版用于较窄的品牌区域。App 图标也有 [512px](./assets/nasti-app-icon-512.png) 和 [180px](./assets/nasti-apple-touch-icon.png) PNG。 |

DevTools 展示为静态样板，使用示例模块。实际接入时，Vite DevTools 的 Dock 可为同一条目指定明暗图标 URL。Nasti 插件也可使用 `server.devtools.mount()` 提供自己的面板和静态资源。[Vite DevTools Dock 文档](https://devtools.vite.dev/kit/dock-system#icons)

## 色彩

| 背景 | 主体渐变（左上至右下） | 热更新标记 | 字标 |
| --- | --- | --- | --- |
| 浅色 `#FFFFFF` | `#244CE8` → `#3423AD` | `#F25437` | `#151933` |
| 深色 `#111522` | `#7894FF` → `#6253F4` | `#FF876E` | `#F7F8FF` |

钴蓝承接项目现有的蓝色系，珊瑚色让右侧热更新标记脱离主体色相。靛蓝加青绿色也做了试色，珊瑚色在这组轮廓里更容易读出暖色脉冲。面板中任意状态请继续用文字或独立状态图标表达。

彩色符号的渐变端点与上表对应背景的对比度最低为 3.52:1，热更新标记最低为 3.44:1。字标是独立的矢量轮廓。[独立字标](./assets/nasti-wordmark.svg)

需要平涂时选 [钴蓝](./assets/nasti-symbol-cobalt.svg)、[黑色](./assets/nasti-symbol-black.svg) 或 [反白](./assets/nasti-symbol-white.svg)。横版建议至少 128px 宽，符号小于 22px 时用 favicon 版。图形外侧留出至少一个 N 竖笔画的宽度，约为符号可见宽度的 14%。
