import { column, Schema, Table } from '@powersync/web';

/**
 * 《拓荒 / Terra》PowerSync 本地 SQLite Schema
 * 与 `supabase/migrations/001_terra_sync_schema.sql` 11 张业务表一一对应，
 * 支持 Windows / Android 离线零延迟读写与 <1s 增量双向同步。
 */
const continents = new Table({
  user_id: column.text,
  name: column.text,
  description: column.text,
  civilization_style: column.text,
  biome_type: column.text,
  world_anchor_x: column.real,
  world_anchor_y: column.real,
  created_at: column.text,
  updated_at: column.text,
  is_deleted: column.integer,
});

const course_chapters = new Table({
  user_id: column.text,
  continent_id: column.text,
  title: column.text,
  description: column.text,
  placed_node_id: column.text,
  created_at: column.text,
  updated_at: column.text,
  is_deleted: column.integer,
});

const continent_ruins = new Table({
  user_id: column.text,
  continent_id: column.text,
  title: column.text,
  biome_type: column.text,
  x: column.real,
  y: column.real,
  opened: column.integer,
  opened_at: column.text,
});

const world_nodes = new Table({
  user_id: column.text,
  continent_id: column.text,
  chapter_id: column.text,
  node_type: column.text,
  title: column.text,
  description: column.text,
  x: column.real,
  y: column.real,
  fog_radius: column.real,
  status: column.text,
  aha_notes_json: column.text,
  brain_dumps_json: column.text,
  blocked_distractions_count: column.integer,
  total_focus_seconds: column.integer,
  last_visited_at: column.text,
  created_at: column.text,
  updated_at: column.text,
  is_deleted: column.integer,
});

const teleport_obelisks = new Table({
  user_id: column.text,
  node_a_id: column.text,
  node_b_id: column.text,
  connection_note: column.text,
  rune_symbol: column.text,
  created_at: column.text,
  updated_at: column.text,
  is_deleted: column.integer,
});

const homeland_buildings = new Table({
  user_id: column.text,
  location_id: column.text,
  grid_x: column.real,
  grid_y: column.real,
  x: column.real,
  y: column.real,
  module_type: column.text,
  module_code: column.text,
  label: column.text,
  rotation: column.integer,
  stack_level: column.integer,
  created_at: column.text,
  updated_at: column.text,
  is_deleted: column.integer,
});

const homeland_links = new Table({
  user_id: column.text,
  kind: column.text,
  from_id: column.text,
  to_id: column.text,
  created_at: column.text,
});

const city_bounties = new Table({
  user_id: column.text,
  city_node_id: column.text,
  chapter_id: column.text,
  title: column.text,
  description: column.text,
  deadline: column.text,
  difficulty: column.text,
  status: column.text,
  loot_claimed: column.integer,
  reward_preview_json: column.text,
  created_at: column.text,
  updated_at: column.text,
  is_deleted: column.integer,
});

const habit_states = new Table({
  user_id: column.text,
  vitality_score: column.integer,
  vitality_status: column.text,
  vitality_expires_at: column.text,
  exercise_streak_counter: column.integer,
  island_expansion_count: column.integer,
  fleet_status: column.text,
  fleet_return_at: column.text,
  aether: column.integer,
  stardust: column.integer,
  obsidian: column.integer,
  updated_at: column.text,
});

const habit_logs = new Table({
  user_id: column.text,
  category: column.text,
  habit_name: column.text,
  logged_date: column.text,
  created_at: column.text,
});

const unlocked_blueprints = new Table({
  user_id: column.text,
  module_code: column.text,
  module_type: column.text,
  name: column.text,
  unlocked_via: column.text,
  unlocked_at: column.text,
});

export const terraPowerSyncSchema = new Schema({
  continents,
  course_chapters,
  continent_ruins,
  world_nodes,
  teleport_obelisks,
  homeland_buildings,
  homeland_links,
  city_bounties,
  habit_states,
  habit_logs,
  unlocked_blueprints,
});

export type TerraSQLiteDatabase = (typeof terraPowerSyncSchema)['types'];
