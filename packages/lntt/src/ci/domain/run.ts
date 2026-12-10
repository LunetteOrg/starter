// What a run of `lntt ci local` gives back, and the plain logic around it: the order of the jobs,
// what a job's needs ended with, the exit code, the timeout and load lines. The run itself is
// src/ci/app/run-jobs.ts.

import type { Job, NeedsOutcome } from './plan.ts'

export type StepStatus = 'passed' | 'failed' | 'skipped' | 'noop' | 'blocked'
export type JobStatus = 'passed' | 'failed' | 'skipped' | 'cloud-only' | 'blocked' | 'not-selected'

export interface StepResult {
  label: string
  status: StepStatus
  reason?: string
  ms?: number
  timedOut?: boolean
}

export interface JobResult {
  key: string
  status: JobStatus
  reason?: string
  steps: StepResult[]
  ms: number
  timedOut?: boolean
}

export const KILL_AFTER_MS = 5000

export function timeoutText(ms: number): string {
  return ms < 60_000 ? `${Number((ms / 1000).toFixed(1))}s` : `${Number((ms / 60_000).toFixed(1))}m`
}

// The load line: the load average, the cores, and the containers when Docker answered.
export function loadLine(
  load: readonly number[],
  cores: number,
  containers: number | null,
  testcontainers: number | null,
): string {
  const running =
    containers === null
      ? ''
      : `, ${containers} containers running${testcontainers === null ? '' : ` (${testcontainers} Testcontainers)`}`
  return `load ${load.map((n) => n.toFixed(1)).join(' / ')} on ${cores} cores${running}`
}

// Jobs in an order where each comes after its needs, otherwise as listed.
export function ordered(jobs: Job[]): Job[] {
  const byKey = new Map(jobs.map((job) => [job.key, job]))
  const done = new Set<string>()
  const result: Job[] = []
  const visit = (job: Job, path: string[]) => {
    if (done.has(job.key) || path.includes(job.key)) return
    for (const need of job.needs) {
      const dependency = byKey.get(need)
      if (dependency) visit(dependency, [...path, job.key])
    }
    done.add(job.key)
    result.push(job)
  }
  for (const job of jobs) visit(job, [])
  return result
}

// What a job's needs ended with, for its condition, and the line that says it.
export function needsOutcome(job: Job, results: Map<string, JobResult>): { needs: NeedsOutcome; after: string } {
  const statuses = job.needs.map((need) => [need, results.get(need)?.status ?? 'missing'] as const)
  return {
    needs: {
      success: statuses.every(([, status]) => status === 'passed'),
      failure: statuses.some(([, status]) => status === 'failed'),
    },
    after: statuses.map(([need, status]) => `${need}: ${status}`).join(', '),
  }
}

// 1 when a job failed; with --strict, also when anything the cloud would run was not
// run for a reason other than a cloud-only declaration.
export function exitCode(results: JobResult[], { strict }: { strict: boolean }): number {
  const failed = results.some((r) => r.status === 'failed')
  const blocked = results.some((r) => r.status === 'blocked' || r.steps.some((s) => s.status === 'blocked'))
  return failed || (strict && blocked) ? 1 : 0
}
