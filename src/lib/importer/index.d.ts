/** Saved as import_jobs.result while a job is under way. */
export type ProgressState = {
  /** Source ids of the products already dealt with. */
  done: string[];
  created: number;
  updated: number;
  failed: number;
  failures: unknown[];
  warnings: unknown[];
  planUrl: string | null;
  productsPlanned?: number;
  /** Times in a row a run died without getting a single product further. */
  stalls?: number;
};

export type Progress = {
  state: ProgressState;
  save: (state: ProgressState) => Promise<void>;
  outOfTime: () => boolean;
};

export type Outcome = {
  status: "succeeded" | "failed" | "partial";
  summary: string;
  result: Record<string, unknown>;
};

export type ImportJob = {
  id: string;
  store_id: string;
  platform: string;
  file_path: string | null;
  metadata: unknown;
};

export function newProgress(saved?: Partial<ProgressState>): Progress;
export function isBunnyStorageConfigured(): boolean;
/** Resolves to null when time ran out first: run the job again to carry on. */
export const HANDLERS: Record<
  string,
  ((job: ImportJob, progress: Progress) => Promise<Outcome | null>) | undefined
>;
