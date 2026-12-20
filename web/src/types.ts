export type Meta = {
  count: number;
  data_as_of: string | null;
  last_synced_at: string | null;
  next_sync_at: string | null;
  stale: boolean;
  sync_status?: string;
  sync_error?: string | null;
  source?: string;
};

export type Envelope<T> = { status: "ok"; data: T; meta: Meta };

export type SummaryRow = {
  date: string;
  steps: number;
  distance_m: number;
  active_kcal: number;
};

export type SleepStageItem = {
  stage: "deep" | "light" | "rem" | "awake" | string;
  minutes: number;
};

export type SleepRow = {
  sleep_id: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  time_asleep_minutes: number;
  time_awake_minutes?: number;
  avg_hrv_ms: number | null;
  hrv_median_ms: number | null;
  hrv_min_ms: number | null;
  hrv_max_ms: number | null;
  is_nap: number;
  stages?: SleepStageItem[];
};

export type Sample = {
  timestamp: string;
  bpm?: number;
  spo2_pct?: number;
  stress_score?: number;
  level?: string;
};

export type KeyRow = {
  id: string;
  prefix: string;
  label: string | null;
  scopes: string;
  created_at: string;
  last_used_at: string | null;
  revoked: number;
};

export type SyncState = {
  data_type: string;
  last_synced_at: string | null;
  last_record_at: string | null;
  status: string;
  error: string | null;
};

export type StatusData = {
  configured: boolean;
  user_id?: string;
  region?: string;
  sync: SyncState[];
  stale: Record<string, boolean>;
};

export type SyncJob = {
  id: string;
  data_type: string;
  status: string;
  created_at?: string;
  started_at?: string | null;
  finished_at?: string | null;
  error?: string | null;
};

export type AuthData = { authenticated: boolean; csrf_token: string | null };
export type CreatedKey = { token: string; prefix: string; label: string | null; scopes: string[] };

export type CycleRecord = {
  start_date: string;
  end_date: string | null;
  duration_days: number | null;
};

export type MenstruationPrediction = {
  day_in_cycle: number;
  in_period: boolean;
  phase: string;
  phase_en: string;
  tip: string;
  next_start_date: string;
  days_until_next: number;
  ovulation_date: string;
  fertile_window: [string, string];
  progress_pct: number;
};

export type MenstruationData = {
  has_data: boolean;
  today?: string;
  cycle_days: number;
  period_days: number;
  cycles: CycleRecord[];
  latest: CycleRecord | null;
  prediction: MenstruationPrediction | null;
};
