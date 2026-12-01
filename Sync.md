# 《拓荒 / Terra》零成本跨端实时同步与登录技术栈文档

## 1. 整体架构设计（Local-First 实时同步）

为实现 **Windows 桌面端**与 **Android 移动端**的零服务器成本开发、离线秒开（0ms 读写延迟）以及毫秒级跨端实时同步，系统采用 **“Tauri v2 双端统一外壳 + 本地 SQLite 优先 + PowerSync 实时同步 + Supabase 认证与云库”** 架构。

```text
┌─────────────────────────────────────┐      ┌─────────────────────────────────────┐
│       Windows 桌面端 (Tauri v2)      │      │        Android 移动端 (Tauri v2)     │
│  ┌───────────────────────────────┐  │      │  ┌───────────────────────────────┐  │
│  │  React 19 + PixiJS v8 渲染层   │  │      │  │  React 19 + PixiJS v8 渲染层   │  │
│  └───────────────┬───────────────┘  │      │  └───────────────┬───────────────┘  │
│                  ▼                  │      │                  ▼                  │
│  ┌───────────────────────────────┐  │      │  ┌───────────────────────────────┐  │
│  │   本地 SQLite + PowerSync SDK  │  │      │  │   本地 SQLite + PowerSync SDK  │  │
│  └───────────────┬───────────────┘  │      │  └───────────────┬───────────────┘  │
└──────────────────┼──────────────────┘      └──────────────────┼──────────────────┘
                   │  WebSocket 双向增量同步 (CDC)                │
                   └──────────────────────┬───────────────────────┘
                                          ▼
                   ┌─────────────────────────────────────────────┐
                   │       PowerSync Cloud (Free Tier: 1GB)      │
                   └──────────────────────┬──────────────────────┘
                                          │ PostgreSQL 逻辑复制 (Logical Replication)
                                          ▼
                   ┌─────────────────────────────────────────────┐
                   │      Supabase (Free Tier: 500MB DB + Auth)  │
                   │  • PostgreSQL 云端主库 (Row-Level Security)  │
                   │  • Supabase Auth (邮箱 / GitHub / Google)    │
                   └─────────────────────────────────────────────┘

```

---

## 2. 核心技术栈与免费额度明细

### 2.1 跨端客户端容器：**Tauri v2**

* **双端代码复用**：90% 以上的 UI（React 19 + TypeScript + Tailwind CSS）与开放世界地图引擎（PixiJS v8）完全共享，直接编译生成 Windows `.exe/.msi` 与 Android `.apk/.aab`。
* **极致轻量化**：直接调用系统原生 WebView（Windows WebView2 / Android System WebView），后台常驻内存仅约 30–50 MB，远低于 Electron。

### 2.2 认证与云端主数据库：**Supabase（免费层）**

* **用户登录系统（Supabase Auth）**：
* 免费额度：高达 **50,000 MAU（月活跃用户）**。
* 支持方式：邮箱 + 密码登录、Magic Link 免密邮件登录、GitHub / Google OAuth 一键登录。
* 令牌持久化：登录获取的 `access_token` 与 `refresh_token` 通过 `tauri-plugin-stronghold` 加密存储于 Windows 凭据管理器与 Android Keystore 中。


* **云端关系型数据库（PostgreSQL）**：
* 免费额度：**500 MB** 数据库空间 + **5 GB** 月带宽。纯结构化节点与建筑数据下，500 MB 可存储数百万条记录。
* **行级安全策略（RLS）**：在 Postgres 中开启 RLS，强制所有读写操作校验 `auth.uid() = user_id`，无需编写任何自定义后端鉴权服务器。
* **防休眠机制**：Supabase 免费项目在连续 7 天无数据库请求时会自动暂停（控制台可一键恢复），日常正常跨端同步即可保持永久活跃。



### 2.3 跨端实时同步引擎：**PowerSync（免费层）**

* **核心价值**：打通云端 Supabase PostgreSQL 与客户端本地 SQLite，实现基于逻辑复制（CDC）的**全自动双向增量同步**。
* **免费额度**：免费版每月提供 **1 GB 同步吞吐量**，完全满足个人及小团队高频同步需求。
* **核心优势**：
1. **完全离线可用**：所有点亮灯塔、摆放建筑、记录杂念均直接写入本地 SQLite，断网状态下 100% 正常使用，恢复联网后后台静默同步。
2. **响应式查询（Live Queries）**：通过 `@powersync/react` 提供的 `useQuery()` 钩子订阅本地 SQLite 表变化。手机端完成背单词触发船队出海后，Windows 电脑端的港口帆船会在 1 秒内自动升帆起航。
3. **自动冲突合并**：内置混合逻辑时钟（HLC），自动处理双端离线编辑同一数据行的冲突。



---

## 3. 平台原生能力桥接（温柔减速带与健康数据）

针对“专注期间打开娱乐软件触发 10 秒呼吸减速带”的核心防干扰需求，通过 Tauri 原生插件桥接实现：

| 功能模块 | Windows 端实现方案 (Rust) | Android 端实现方案 (Kotlin) |
| --- | --- | --- |
| **前台应用/网页监听** | 调用 `windows-rs` 注册 `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)` 监听窗口切换；通过 `GetWindowTextW` / UI Automation 识别摸鱼进程与浏览器标签。 | 通过 `UsageStatsManager`（或无障碍服务 `AccessibilityService`）实时监测前台包名变化。 |
| **10秒呼吸减速带遮罩** | 命中黑名单时唤起 Tauri 全屏置顶透明窗口（`always_on_top: true, transparent: true`），渲染呼吸圆环与当前任务锚点。 | 申请 `SYSTEM_ALERT_WINDOW` 悬浮窗权限，通过 `WindowManager.addView()` 在屏幕顶层覆盖全屏半透明原生遮罩。 |
| **运动健康数据同步** | 提供一键同步手机端今日黄金生机期状态，或手动记录力量训练/跑步。 | 接入 Android **Health Connect API** 或计步传感器 `Sensor.TYPE_STEP_COUNTER`，自动充能生命之森。 |

---

## 4. 关键工程落地步骤

1. **云端建表与权限隔离**：在 Supabase 控制台创建项目，执行建表 SQL（确保所有表使用 `UUID` 主键且包含 `user_id UUID` 字段），并为每张表配置 `CREATE POLICY "user_isolation" ON table_name FOR ALL USING (auth.uid() = user_id);`。
2. **配置 PowerSync 同步规则**：在 PowerSync 控制台绑定 Supabase 数据库连接串，编写 `sync-rules.yaml` 按 `token_parameters.user_id` 过滤并下发当前用户的数据切片。
3. **初始化客户端数据层**：在 Tauri 项目中安装 `@supabase/supabase-js`、`@powersync/web`、`@powersync/react` 与 `@tauri-apps/plugin-sql`，实现 `PowerSyncBackendConnector` 接口以桥接 Supabase Token 与云端写入事务。
4. **开发与打包流**：
* 日常前端与地图引擎调试：`npm run tauri dev`
* 打包 Windows 安装包：`npm run tauri build`
* 初始化并打包 Android APK：`npm run tauri android init && npm run tauri android build`
