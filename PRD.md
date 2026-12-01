# 产品需求文档（PRD v2.0）：《拓荒 / Terra》

## 1. 产品概述
* **产品名称**：拓荒（Terra）
* **产品定位**：融合“开放世界空间探索 + 模块化沙盒基建 + 低压心流工作台”的跨端（Windows & Android）个人成长与知识管理系统。
* **核心设计哲学**：摒弃传统自律软件的“时间监控”与“过度辩护交易（学X分钟换玩Y分钟）”，通过**好奇心提问、作品驱动输出、空间战争迷雾开荒、同源资产沉淀**激发持久的内驱力。

---

## 2. 核心世界观与三轨并行架构

### 2.1 双层空间拓扑
1. **Homeland（开拓者母港）**：位于世界中心 `(0, 0)`，映射用户的身体精力、日常习惯与自由沙盒基建资产。
2. **外部知识大陆（Continents）**：一门课程或一个大型工程项目对应一片独立大陆，初始被**战争迷雾（Fog of War）**覆盖。

### 2.2 三类现实任务映射
| 任务类型 | 现实场景 | 游戏世界载体 | 核心驱动与奖励机制 |
| :--- | :--- | :--- | :--- |
| **自主探索与创造** | 攻克硬核原理、写个人项目、解决好奇心问题 | **观测灯塔（Beacon）** & **项目奇观（Wonder）** | 点亮灯塔驱散迷雾、连锁发现隐藏城市、塔周长出顿悟建筑、产出**以太结晶/灵感星尘**。 |
| **刚性学业任务** | 课程作业、实验报告、DDL 复习 | **城市作业赏金（City Bounty）** | 挂载于课程章节“城市”上，完成后留下战地哨塔与黑曜石防线，掉落**城邦盲盒宝箱**。 |
| **日常重复习惯** | 跑步健身（体力） / 背单词读外刊（脑力） | **动态习惯代谢引擎** | 体力习惯触发24h黄金生机期并**无限扩建母港浮岛**；脑力习惯派遣**远航船队出海带回盲盒物资**。 |

---

## 3. 核心功能模块详述

### 3.1 外部大陆：探索、城市与双生传送石碑
* **八大文明建筑外观**：创建大陆时可选或自动匹配外观风格——`黄铜齿轮风`、`赛博电路风`、`古典大理石风`、`秘法浮空风`、`东方榫卯风`、`深海生物发光风`、`星际前哨风`、`北欧巨石风`。
* **十大自然地貌群系**：随探索推进与资源投入演化出`翡翠平原`、`几何玄武岩`、`荧光蘑菇林`、`永冻水晶原`、`熔岩黑曜石谷`、`空中云海群岛`、`黄金麦浪`、`镜面盐湖`、`樱花溪谷`、`星尘陨石坑`。
* **冷启动与连锁发现**：支持可选导入课程大纲作为初始隐藏的**城市（City）**。用户选址插下灯塔并设定预期驱散半径，解决当前问题后灯塔点亮；若某隐藏城市落入照明半径内，自动触发**连锁发现**，城市以自身为中心再次驱散一圈迷雾。
* **塔下生态记录**：点击已点亮灯塔，可查看当时的问题、专注时长、塔下代表“走神拦截”的**怪物尸骸（黑曜石掉落）**，以及塔周代表“奇思妙想”的**微缩建筑**。
* **双生传送石碑（Teleport Obelisks）**：当发现两个知识点（支持跨大陆）存在底层联系时，可在两座灯塔旁各自升起刻有相同符文的传送石碑，形成星光连线并支持点击一键空间跃迁。

### 3.2 沉浸潜行专注模式（Focus Sanctum）
* **5分钟无压起飞**：启动时不设强制时间锁，前 5 分钟呈现柔和起飞推进感，满 5 分钟后提示进入“自由巡航状态”，由内驱力接管时长。
* **杂念黑洞（Brain Dump）**：全局快捷键一键唤起，1秒输入突发杂念回车即消失，计为一次**元认知格挡**，结算转化为塔下怪物尸骸与**黑曜石碎块**。
* **顿悟碎片（Aha! Note）**：随时记录推导结论与灵感，结算自动生成塔周小建筑或城郊学者哨塔。
* **温柔减速带（10秒呼吸遮罩）**：专注期间切入预设娱乐软件/网页时，不死锁，而是覆盖全屏半透明呼吸遮罩（显示当前任务锚点 + 10秒呼吸圆环），保留“回到工作台”与“仍要进入”的自主选择权。
* **无罪恶感自由休息**：主动结算后解除所有减速带，进入纯粹休息模式。

### 3.3 Homeland 母港：动态习惯代谢与无限模块化沙盒
* **体力习惯引擎（跑步/健身）**：
  * **当日状态**：完成运动激活 24 小时**黄金生机期**（母港出现可点击掉落稀有材料的星辉灵兽，外部探索资源掉落 `+25%`）；连续 2 天未运动进入静谧冬眠态（单次开图最大半径限制为常规 70%，不扣除已有资产）。
  * **无限领地扩容**：每累计完成 3 次有效运动，母港海岸外围永久生长出 `+1` 块可建造浮岛地皮（无上限）。
* **脑力习惯引擎（背单词/读外刊）**：
  * 完成当日语言习惯后，点燃港口船帆，**探索者帆船**自动驶入星海远航，返航后点击船只开启盲盒（掉落稀有建筑蓝图、地貌染色剂或隐藏城市藏宝图）。
* **无限模块化沙盒建造**：
  * 消耗**以太结晶**、**灵感星尘**、**黑曜石碎块**自由搭配建造：
    * **核心功能奇观**：大图书馆、星象观测台、灵感熔炉、时间胶囊碑、怪兽标本馆等。
    * **六大可无限重复搭建套件**：
      1. *道路与水系*（发光石板路、悬浮光轨、运河、拱桥，支持 Auto-tiling 自动拼接与光点行人穿梭）
      2. *建筑主体模块*（学者木屋、玻璃温室舱[支持垂直堆叠]、中式廊亭、齿轮塔楼、星际舱室）
      3. *围墙防御*（黑曜石城墙、水晶栅栏、常春藤矮墙）
      4. *自然植被*（巨型橡树、荧光柳树、发光蘑菇丛、以太水晶簇）
      5. *光源氛围*（萤火虫石灯笼、全息投影仪、永燃篝火、棱镜折射塔）
      6. *动态奇趣设施*（热气球系留塔、风车、双生传送石碑）

---

## 4. 数据库表结构（SQLite / PostgreSQL 兼容）

> 所有业务表均采用客户端生成的 `UUID v4` 主键，包含 `user_id` 与时间戳字段以支持跨端离线优先（Local-First）双向同步。

```sql
-- 1. 用户档案与全局资源表
CREATE TABLE user_profiles (
    user_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    aether_crystals INTEGER DEFAULT 0,   -- 以太结晶
    stardust INTEGER DEFAULT 0,          -- 灵感星尘
    obsidian_shards INTEGER DEFAULT 0,   -- 黑曜石碎块
    vitality_expires_at TEXT,            -- 24h黄金生机期截止时间 (ISO-8601)
    exercise_streak_counter INTEGER DEFAULT 0, -- 累计运动次数(每满3次+1浮岛)
    unlocked_islands_count INTEGER DEFAULT 1,  -- 母港已解锁浮岛地块数
    fleet_status TEXT DEFAULT 'docked',  -- docked | sailing | returned
    fleet_return_at TEXT,
    updated_at TEXT NOT NULL
);

-- 2. 知识大陆表
CREATE TABLE continents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    civilization_style TEXT NOT NULL,    -- clockwork | cyber | classical | arcane | oriental | abyssal | orbital | nordic
    default_biome TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    is_deleted INTEGER DEFAULT 0
);

-- 3. 世界探索节点表（城市 / 灯塔 / 奇观）
CREATE TABLE world_nodes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    continent_id TEXT NOT NULL,
    node_type TEXT NOT NULL,             -- city | beacon | wonder
    title TEXT NOT NULL,
    description TEXT,
    pos_x REAL NOT NULL,
    pos_y REAL NOT NULL,
    fog_radius REAL NOT NULL DEFAULT 150.0,
    fog_state TEXT NOT NULL DEFAULT 'hidden', -- hidden | misty | lit
    total_focus_seconds INTEGER DEFAULT 0,
    blocked_distractions INTEGER DEFAULT 0,   -- 塔下怪物尸骸数量
    last_visited_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    is_deleted INTEGER DEFAULT 0
);

-- 4. 顿悟碎片与杂念记录表
CREATE TABLE node_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    log_type TEXT NOT NULL,              -- aha_note (生成塔周建筑) | brain_dump (杂念黑洞)
    content TEXT NOT NULL,
    building_variant TEXT,               -- 对应的塔周微缩建筑样式
    is_resolved INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 5. 双生传送石碑表（知识连接）
CREATE TABLE teleport_obelisks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    node_a_id TEXT NOT NULL,
    node_b_id TEXT NOT NULL,
    connection_note TEXT NOT NULL,
    rune_symbol TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    is_deleted INTEGER DEFAULT 0
);

-- 6. 城市作业赏金表
CREATE TABLE city_bounties (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    city_node_id TEXT NOT NULL,
    title TEXT NOT NULL,
    deadline TEXT,
    status TEXT NOT NULL DEFAULT 'active', -- active | completed
    loot_claimed INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    is_deleted INTEGER DEFAULT 0
);

-- 7. 模块化沙盒建筑实例表（Homeland 与大陆自由建造）
CREATE TABLE sandbox_buildings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    location_id TEXT NOT NULL,           -- 'homeland' 或对应 continent_id
    module_code TEXT NOT NULL,           -- 如 'road_glow_stone', 'wall_obsidian', 'cabin_glass'
    category TEXT NOT NULL,              -- wonder | road | structure | wall | nature | light | transit
    grid_x INTEGER NOT NULL,
    grid_y INTEGER NOT NULL,
    rotation INTEGER DEFAULT 0,          -- 0, 90, 180, 270
    stack_level INTEGER DEFAULT 1,       -- 垂直堆叠层数
    custom_inscription TEXT,             -- 纪念碑自定义刻字
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    is_deleted INTEGER DEFAULT 0
);

-- 8. 已解锁图纸与盲盒背包表
CREATE TABLE unlocked_blueprints (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    module_code TEXT NOT NULL,
    unlocked_via TEXT NOT NULL,          -- initial | city_bounty | fleet_expedition
    unlocked_at TEXT NOT NULL
);

-- 9. 习惯充能日志表
CREATE TABLE habit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    habit_category TEXT NOT NULL,        -- physical (跑步/健身) | mental (背单词/读外刊)
    habit_name TEXT NOT NULL,
    logged_date TEXT NOT NULL,           -- YYYY-MM-DD
    created_at TEXT NOT NULL
);

```
