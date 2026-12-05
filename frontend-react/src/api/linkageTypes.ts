import type { AutoLinkageRunResult } from "./types";

export type LinkageTiming = {
  enabled: boolean;
  cadence: "daily" | "weekly" | "monthly";
  time: string;
  weekday: number | null;
  monthDay: number | null;
};

export type LinkageSchedule = LinkageTiming & {
  connectionType: string;
  displayName: string;
  configured: boolean;
  available: boolean;
  nextRunAt: string | null;
  job: (AutoLinkageRunResult & { updatedAt?: string }) | null;
};
