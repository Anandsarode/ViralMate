import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'viralmate.db');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS ig_tokens (
    user_id TEXT PRIMARY KEY,
    ig_user_id TEXT NOT NULL,
    page_id TEXT,
    username TEXT NOT NULL,
    name TEXT,
    biography TEXT,
    profile_picture_url TEXT,
    account_type TEXT NOT NULL,
    followers_count INTEGER DEFAULT 0,
    follows_count INTEGER DEFAULT 0,
    media_count INTEGER DEFAULT 0,
    encrypted_token TEXT NOT NULL,
    token_expires_at INTEGER,
    granted_permissions TEXT NOT NULL DEFAULT '[]',
    missing_permissions TEXT NOT NULL DEFAULT '[]',
    last_synced_at INTEGER,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS uploaded_videos (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    original_name TEXT NOT NULL,
    stored_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scheduled_jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    firestore_post_id TEXT,
    video_id TEXT NOT NULL,
    ig_user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    caption TEXT NOT NULL,
    hashtags_json TEXT NOT NULL DEFAULT '[]',
    scheduled_for_iso TEXT NOT NULL,
    timezone TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'scheduled',
    error_message TEXT,
    ig_container_id TEXT,
    ig_media_id TEXT,
    permalink TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS publishing_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    job_id TEXT,
    action TEXT NOT NULL,
    status TEXT NOT NULL,
    http_status INTEGER,
    message TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_configs (
    user_id TEXT PRIMARY KEY,
    autopilot_enabled INTEGER NOT NULL DEFAULT 0,
    cadence TEXT NOT NULL DEFAULT 'daily',
    focus_topic TEXT NOT NULL DEFAULT '',
    voice_json TEXT NOT NULL DEFAULT '{}',
    last_run_at INTEGER,
    next_run_at INTEGER,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    run_type TEXT NOT NULL,
    skill_id TEXT,
    trigger_source TEXT NOT NULL DEFAULT 'manual',
    status TEXT NOT NULL DEFAULT 'completed',
    summary TEXT NOT NULL DEFAULT '',
    overall_human_score REAL,
    result_json TEXT NOT NULL DEFAULT '{}',
    error_message TEXT,
    created_at INTEGER NOT NULL,
    completed_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS faceless_projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    topic TEXT NOT NULL,
    style TEXT NOT NULL,
    voice_id TEXT NOT NULL DEFAULT 'Charon',
    voice_mode TEXT NOT NULL DEFAULT 'ai',
    voice_recording_filename TEXT,
    music_mode TEXT NOT NULL DEFAULT 'built-in',
    speed REAL NOT NULL DEFAULT 1.0,
    language TEXT NOT NULL DEFAULT 'English',
    end_handle TEXT NOT NULL DEFAULT '',
    script_json TEXT NOT NULL DEFAULT '[]',
    timing_json TEXT NOT NULL DEFAULT '{}',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    video_id TEXT,
    contact_sheet_filename TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    error_message TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);

export interface StoredIgAccount {
  user_id: string;
  ig_user_id: string;
  page_id: string | null;
  username: string;
  name: string | null;
  biography: string | null;
  profile_picture_url: string | null;
  account_type: string;
  followers_count: number;
  follows_count: number;
  media_count: number;
  encrypted_token: string;
  token_expires_at: number | null;
  granted_permissions: string;
  missing_permissions: string;
  last_synced_at: number | null;
  updated_at: number;
}

export interface StoredVideo {
  id: string;
  user_id: string;
  original_name: string;
  stored_filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: number;
}

export interface StoredScheduledJob {
  id: string;
  user_id: string;
  firestore_post_id: string | null;
  video_id: string;
  ig_user_id: string;
  title: string;
  caption: string;
  hashtags_json: string;
  scheduled_for_iso: string;
  timezone: string;
  status: 'draft' | 'scheduled' | 'processing' | 'published' | 'failed';
  error_message: string | null;
  ig_container_id: string | null;
  ig_media_id: string | null;
  permalink: string | null;
  attempts: number;
  created_at: number;
  updated_at: number;
}

export interface StoredPublishingLog {
  id: string;
  user_id: string;
  job_id: string | null;
  action: string;
  status: 'success' | 'error' | 'info';
  http_status: number | null;
  message: string;
  created_at: number;
}

export interface StoredAgentConfig {
  user_id: string;
  autopilot_enabled: number;
  cadence: 'daily' | 'weekly';
  focus_topic: string;
  voice_json: string;
  last_run_at: number | null;
  next_run_at: number | null;
  updated_at: number;
}

export interface StoredAgentRun {
  id: string;
  user_id: string;
  run_type: 'pipeline' | 'single_skill';
  skill_id: string | null;
  trigger_source: 'manual' | 'autopilot';
  status: 'running' | 'completed' | 'failed';
  summary: string;
  overall_human_score: number | null;
  result_json: string;
  error_message: string | null;
  created_at: number;
  completed_at: number | null;
}

export interface StoredFacelessProject {
  id: string;
  user_id: string;
  title: string;
  topic: string;
  style: string;
  voice_id: string;
  voice_mode: 'ai' | 'recording' | 'captions-only';
  voice_recording_filename: string | null;
  music_mode: 'built-in' | 'none';
  speed: number;
  language: string;
  end_handle: string;
  script_json: string;
  timing_json: string;
  metadata_json: string;
  video_id: string | null;
  contact_sheet_filename: string | null;
  status: 'draft' | 'rendering' | 'ready' | 'failed';
  error_message: string | null;
  created_at: number;
  updated_at: number;
}

export function addPublishingLog(entry: Omit<StoredPublishingLog, 'id' | 'created_at'>): void {
  const id = `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO publishing_logs (id, user_id, job_id, action, status, http_status, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, entry.user_id, entry.job_id, entry.action, entry.status, entry.http_status, entry.message.slice(0, 1000), Date.now());
}
