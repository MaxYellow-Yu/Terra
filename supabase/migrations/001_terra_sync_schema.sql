-- ============================================================================
-- 《拓荒 / Terra》Supabase Postgres + PowerSync 跨端实时同步建表迁移脚本
-- 支持 Windows / Android 双向 < 1s 实时同步 + RLS 行级安全隔离
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. 知识大陆（对应科目/长期项目）
create table if not exists public.continents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text,
  civilization_style text not null default 'steampunk_brass',
  biome_type text not null default 'emerald_plains',
  world_anchor_x double precision not null default 0,
  world_anchor_y double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_deleted boolean not null default false
);

-- 2. 课程章节（预设后可安放为大陆上的城市）
create table if not exists public.course_chapters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  continent_id uuid not null,
  title text not null,
  description text,
  placed_node_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_deleted boolean not null default false
);

-- 3. 大陆随机遗迹宝箱
create table if not exists public.continent_ruins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  continent_id uuid not null,
  title text not null,
  biome_type text not null,
  x double precision not null,
  y double precision not null,
  opened boolean not null default false,
  opened_at timestamptz
);

-- 4. 世界探索节点（城市 / 观测灯塔 / 奇观）
create table if not exists public.world_nodes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  continent_id uuid not null,
  chapter_id uuid,
  node_type text not null,
  title text not null,
  description text,
  x double precision not null,
  y double precision not null,
  fog_radius double precision not null default 210,
  status text not null default 'misty',
  aha_notes_json jsonb not null default '[]'::jsonb,
  brain_dumps_json jsonb not null default '[]'::jsonb,
  blocked_distractions_count integer not null default 0,
  total_focus_seconds integer not null default 0,
  last_visited_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_deleted boolean not null default false
);

-- 5. 双生传送石碑
create table if not exists public.teleport_obelisks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  node_a_id uuid not null,
  node_b_id uuid not null,
  connection_note text not null default '',
  rune_symbol text not null default 'aether',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_deleted boolean not null default false
);

-- 6. 母港模块化沙盒建筑
create table if not exists public.homeland_buildings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  location_id text not null default 'homeland',
  grid_x double precision not null default 0,
  grid_y double precision not null default 0,
  x double precision,
  y double precision,
  module_type text not null,
  module_code text not null,
  label text,
  rotation integer not null default 0,
  stack_level integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_deleted boolean not null default false
);

-- 7. 母港道路/城墙显式连接段
create table if not exists public.homeland_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  from_id uuid not null,
  to_id uuid not null,
  created_at timestamptz not null default now()
);

-- 8. 城市作业赏金任务
create table if not exists public.city_bounties (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  city_node_id uuid not null,
  chapter_id uuid,
  title text not null,
  description text,
  deadline text,
  difficulty text not null default 'medium',
  status text not null default 'active',
  loot_claimed boolean not null default false,
  reward_preview_json jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_deleted boolean not null default false
);

-- 9. 动态习惯代谢引擎与资源库存（每用户 1 行，主键 = user_id）
create table if not exists public.habit_states (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  vitality_score integer not null default 80,
  vitality_status text not null default 'steady',
  vitality_expires_at timestamptz,
  exercise_streak_counter integer not null default 0,
  island_expansion_count integer not null default 1,
  fleet_status text not null default 'docked',
  fleet_return_at timestamptz,
  aether integer not null default 120,
  stardust integer not null default 60,
  obsidian integer not null default 40,
  updated_at timestamptz not null default now()
);

-- 10. 习惯日志
create table if not exists public.habit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  habit_name text not null,
  logged_date text not null,
  created_at timestamptz not null default now()
);

-- 11. 已解锁建筑蓝图
create table if not exists public.unlocked_blueprints (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  module_code text not null,
  module_type text not null,
  name text not null,
  unlocked_via text not null default 'initial',
  unlocked_at timestamptz not null default now()
);

-- 为 PowerSync 开启逻辑复制 Publication
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'powersync') then
    create publication powersync for table
      public.continents,
      public.course_chapters,
      public.continent_ruins,
      public.world_nodes,
      public.teleport_obelisks,
      public.homeland_buildings,
      public.homeland_links,
      public.city_bounties,
      public.habit_states,
      public.habit_logs,
      public.unlocked_blueprints;
  end if;
end $$;

-- 启用行级安全策略（RLS）：仅允许当前登录用户读写自身数据
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'continents', 'course_chapters', 'continent_ruins', 'world_nodes',
    'teleport_obelisks', 'homeland_buildings', 'homeland_links',
    'city_bounties', 'habit_states', 'habit_logs', 'unlocked_blueprints'
  ] loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('drop policy if exists "terra_owner_all" on public.%I;', tbl);
    execute format(
      'create policy "terra_owner_all" on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id);',
      tbl
    );
  end loop;
end $$;
