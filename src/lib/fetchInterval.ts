// Adapted from https://github.com/mihonapp/mihon (domain/.../interactor/ReleaseSchedule.kt, FetchInterval.kt)
// Copyright Mihon Open Source Project, Apache License 2.0
//
// Estimates how often an entry releases from its chapters' upload days, and the day new
// chapters are expected. Mihon also detects weekday/batch patterns and past breaks; this keeps
// the median-gap estimate, the hiatus back-off and the 28-day cap.

import type { Chapter } from "../types/manga";

export const MAX_INTERVAL = 28;
const DEFAULT_INTERVAL = 7;
const HIATUS_CYCLES = 4;
const MIN_RELEASES = 3;
const FEW_CHAPTERS = 8;
const FEW_CHAPTERS_RELEASES = 3;
const RECENT_RELEASES = 10;
const DAY = 86_400_000;

const dayOf = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export interface FetchSchedule {
  /** Days between releases. */
  interval: number;
  /** Expected next release (ms), or null when there's nothing to predict from. */
  nextUpdate: number | null;
}

export function estimateSchedule(chapters: Chapter[], completed: boolean): FetchSchedule {
  const today = dayOf(Date.now());
  const latestPlausible = today + DAY;
  const days = [...new Set(chapters.filter((c) => c.dateUpload).map((c) => dayOf(c.dateUpload! * 1000)))]
    .filter((d) => d <= latestPlausible)
    .sort((a, b) => b - a);

  if (completed || days.length === 0) return { interval: DEFAULT_INTERVAL, nextUpdate: null };
  if (days.length < MIN_RELEASES) {
    return { interval: DEFAULT_INTERVAL, nextUpdate: nextCheck(days[0], DEFAULT_INTERVAL, today) };
  }

  const recent = days.slice(0, chapters.length <= FEW_CHAPTERS ? FEW_CHAPTERS_RELEASES : RECENT_RELEASES);
  const gaps = recent
    .slice(0, -1)
    .map((newer, i) => Math.round((newer - recent[i + 1]) / DAY))
    .sort((a, b) => a - b);
  const median = gaps[Math.floor((gaps.length - 1) / 2)];
  const interval = Math.min(Math.max(median, 1), MAX_INTERVAL);
  return { interval, nextUpdate: nextCheck(recent[0], interval, today) };
}

function nextCheck(lastRelease: number, interval: number, today: number): number {
  const sinceRelease = Math.round((today - lastRelease) / DAY);
  let step = interval;
  // After a few missed releases the schedule no longer holds, so checks spread out.
  while (step < MAX_INTERVAL && sinceRelease > step * HIATUS_CYCLES) step *= 2;
  step = Math.min(step, MAX_INTERVAL);
  let next = lastRelease + step * DAY;
  while (next < today) next += step * DAY;
  return Math.min(next, today + MAX_INTERVAL * DAY);
}

/** Whole days from today until `ms`, never negative. */
export const daysUntil = (ms: number) => Math.max(0, Math.round((dayOf(ms) - dayOf(Date.now())) / DAY));

/** Mihon's missing chapter count: gaps between consecutive whole chapter numbers. */
export function countMissing(numbers: number[]): number {
  const whole = [...new Set(numbers.filter((n) => n >= 0).map((n) => Math.floor(n)))].sort((a, b) => a - b);
  let missing = 0;
  for (let i = 1; i < whole.length; i++) missing += Math.max(0, whole[i] - whole[i - 1] - 1);
  return missing;
}
