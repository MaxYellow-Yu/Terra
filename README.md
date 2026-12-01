\# 项目名称：认知拓荒 (Cognitive Pioneer)

\## 核心定位

一款融合“开放世界探索 + 模块化沙盒基建 + 低压专注工作台”的跨端（Windows \& Android）个人成长与知识管理应用。摒弃传统自律软件的监控与时间配给惩罚，以好奇心提问、作品输出和空间探索驱动内驱力。



\## 核心技术栈

\- \*\*跨端框架\*\*: Tauri v2 (同时支持 Windows 桌面端与 Android 移动端)

\- \*\*前端框架\*\*: React 19 + TypeScript + Tailwind CSS + Lucide Icons

\- \*\*状态管理\*\*: Zustand

\- \*\*开放世界 2D/2.5D 渲染引擎\*\*: PixiJS v8 (`@pixi/react` 或原生 PixiJS Application 封装)

\- \*\*本地存储与实时同步\*\*: SQLite + PowerSync + Supabase Auth (Local-First 架构，所有主键使用 UUID v4)



\## 代码与设计规范

1\. \*\*UI 美学风格\*\*: 克制、低多巴胺、深空羊皮纸与微光美学（主色调采用深邃夜空蓝 `#0B0F19`、暖羊皮纸米白 `#F4EFE6`、以太青光 `#38BDF8`、灵感琥珀金 `#F59E0B`）。

2\. \*\*strict TypeScript\*\*: 严禁使用 `any`，所有地图节点、建筑模块、专注会话均需严格定义 Interface。

3\. \*\*模块化隔离\*\*: PixiJS 渲染逻辑与 React UI 面板解耦，通过 Zustand Store 通信。

