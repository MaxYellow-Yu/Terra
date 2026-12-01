-- ============================================================================
-- 《拓荒 / Terra》一键云同步建表脚本（兼容任意旧库结构，0 冲突）
-- 请复制到 Supabase 控制台 -> SQL Editor -> New query 中点击 Run 执行一次即可。
-- 执行完成后重启一下客户端（无需重新打包安装），即可自动启用全量实时云同步！
-- ============================================================================

-- 1. 创建全量原子同步快照表（完整同步所有大陆、章节、作业、主城建筑、习惯、博物院珍藏/照片、时光胶囊）
create table if not exists public.terra_world_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  snapshot_json jsonb not null,
  revision bigint not null default 1,
  updated_at timestamptz not null default now()
);

-- 2. 开启行级安全隔离（RLS）：仅允许登录用户读写自己的存档
alter table public.terra_world_snapshots enable row level security;

drop policy if exists "terra_owner_all" on public.terra_world_snapshots;
create policy "terra_owner_all"
  on public.terra_world_snapshots
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3. 授予已登录用户读写权限
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.terra_world_snapshots to authenticated;

-- 4. 开启 Supabase Realtime 毫秒级跨端推送
do $$
begin
  alter publication supabase_realtime add table public.terra_world_snapshots;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;

-- 5. 立即刷新 PostgREST Schema 缓存，确保客户端秒级生效
notify pgrst, 'reload schema';
