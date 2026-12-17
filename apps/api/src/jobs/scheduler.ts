/**
 * Work the server does on its own, on a timer.
 *
 * Started by the long-running entry points (`src/index.ts` and the tray's server), never by
 * the MCP server, the tests or the demo build, so there is one place a rule runs from however
 * many processes are open. Every job here is idempotent, which is what lets the loop stay
 * this simple: no record of the last run, no catching up on missed ones after a restart,
 * just "do whatever is due now" once an hour.
 *
 * Automatic backups are the exception: they are not idempotent (each run writes a file), so
 * they keep a record of their last run (`backup/config-store.ts`) and are checked on a
 * shorter tick of their own, so "02:00" means close to 02:00 rather than up to an hour late.
 *
 * Fit scores have their own triggers as well: soon after start (an update can change how every
 * opening scores), shortly after anything is saved, and on a tick that catches what the MCP
 * server wrote to the database from its own process.
 */

import type { Deps } from '../deps.js';
import { runScheduledBackup } from '../backup/auto-backup.js';
import { BackupConfigStore } from '../backup/config-store.js';
import { refreshFitScores } from '../services/fit.service.js';
import { runAutoGhost } from '../services/rules.service.js';

export interface BackgroundJobs {
  /** Run every job now, as the timer would. Resolves when they are done. */
  runNow(): Promise<void>;
  /** Bring stored fit scores up to date now. Resolves when they are. */
  refreshFit(): Promise<void>;
  /** The same, a moment from now; calls in quick succession become one run. */
  refreshFitSoon(): void;
  stop(): void;
}

export interface SchedulerOptions {
  log: (message: string, error?: unknown) => void;
  /** Time between runs. An hour: every job here works in whole days. */
  intervalMs?: number;
  /** Time before the first run, so start-up is not slowed by it. */
  initialDelayMs?: number;
  /** How often to check whether an automatic backup is due. */
  backupCheckMs?: number;
  /** How often to look for openings whose fit score is missing or out of date. */
  fitCheckMs?: number;
  /** How long after the last change to wait before scoring. */
  fitDebounceMs?: number;
}

/** The longest rest between two openings, however long the first one took. */
const MAX_FIT_PAUSE_MS = 2_000;

export function startBackgroundJobs(deps: Deps, options: SchedulerOptions): BackgroundJobs {
  const intervalMs = options.intervalMs ?? 60 * 60 * 1000;
  let running: Promise<void> | null = null;

  async function runJobs(): Promise<void> {
    try {
      const result = await runAutoGhost(deps.repos);
      if (result.changed > 0) {
        deps.search.markStale();
        options.log(
          `auto-ghost marked ${result.changed} application${result.changed === 1 ? '' : 's'} ghosted after ${result.afterDays} silent days`,
        );
      }
    } catch (error) {
      options.log('auto-ghost failed', error);
    }
  }

  const backupContext = {
    repos: deps.repos,
    store: new BackupConfigStore(deps.config.dataDir),
    target: deps.config.activeDbTarget,
  };

  async function checkBackup(): Promise<void> {
    try {
      const result = await runScheduledBackup(backupContext);
      if (result?.outcome === 'written') {
        const removed = result.removed.length > 0 ? `, removed ${result.removed.length} old` : '';
        options.log(`automatic backup written: ${result.file}${removed}`);
      }
    } catch (error) {
      // Recorded in the backup state too, where the Settings page and the tray show it.
      options.log('automatic backup failed', error);
    }
  }

  let stopped = false;
  let fitTimer: NodeJS.Timeout | null = null;
  let fitRun: Promise<void> | null = null;
  let fitAgain = false;

  /** Rest as long as the work took, so requests get through and the computer stays responsive. */
  async function restAfter(tookMs: number): Promise<boolean> {
    await new Promise((resolve) => setTimeout(resolve, Math.min(tookMs, MAX_FIT_PAUSE_MS)));
    return !stopped;
  }

  async function scoreStale(): Promise<void> {
    try {
      // Scored before the model is loaded, every opening would have to be scored again after.
      await deps.search.whenSemanticReady();
      do {
        fitAgain = false;
        if (stopped) return;
        const scored = await refreshFitScores(deps.repos, deps.search, restAfter);
        if (scored > 0) options.log(`updated the fit score of ${scored} opening${scored === 1 ? '' : 's'}`);
      } while (fitAgain);
    } catch (error) {
      // Stopping closes the database under a run that is still going.
      if (!stopped) options.log('updating fit scores failed', error);
    }
  }

  // A change during a run gets a second pass: the run listed its openings before the change.
  const refreshFit = (): Promise<void> => {
    if (fitRun) fitAgain = true;
    fitRun ??= scoreStale().finally(() => {
      fitRun = null;
    });
    return fitRun;
  };

  const refreshFitSoon = (): void => {
    if (stopped) return;
    if (fitTimer) clearTimeout(fitTimer);
    fitTimer = setTimeout(() => void refreshFit(), options.fitDebounceMs ?? 2_000);
    fitTimer.unref?.();
  };

  // Never two runs at once: a slow run is joined, not doubled.
  const runNow = (): Promise<void> => {
    running ??= runJobs().finally(() => {
      running = null;
    });
    return running;
  };

  const first = setTimeout(() => void runNow(), options.initialDelayMs ?? 60_000);
  const every = setInterval(() => void runNow(), intervalMs);
  const backups = setInterval(() => void checkBackup(), options.backupCheckMs ?? 5 * 60 * 1000);
  // A backup missed while the computer was off is caught up soon after start, not on the next tick.
  const firstBackup = setTimeout(() => void checkBackup(), options.initialDelayMs ?? 60_000);
  const firstFit = setTimeout(() => void refreshFit(), options.initialDelayMs ?? 5_000);
  const fitChecks = setInterval(() => void refreshFit(), options.fitCheckMs ?? 5 * 60 * 1000);
  // Timers must never be what keeps the process alive.
  first.unref?.();
  every.unref?.();
  backups.unref?.();
  firstBackup.unref?.();
  firstFit.unref?.();
  fitChecks.unref?.();

  return {
    runNow,
    refreshFit,
    refreshFitSoon,
    stop() {
      stopped = true;
      if (fitTimer) clearTimeout(fitTimer);
      clearTimeout(firstFit);
      clearInterval(fitChecks);
      clearTimeout(first);
      clearInterval(every);
      clearTimeout(firstBackup);
      clearInterval(backups);
    },
  };
}
