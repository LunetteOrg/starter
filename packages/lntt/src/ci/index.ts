// `lntt ci`: the CI of a Lunette project, run on the local machine from the
// provider's own configuration (`lntt ci local`, `pnpm ci:local`). The command runs on Effect
// (src/ci/app/local.ts); what the library exports here is its plain logic, and the run of a plan on
// Promise (src/ci/run.ts), which loads the Effect form when it is called.

export type { Event, EventName, EventOptions } from './adapters/commit-git.ts'
export { actionName, versionMatches } from './domain/actions.ts'
export { CircleciLoginRejected, mappingParameters, type Processor } from './domain/circleci.ts'
export { evaluateWhen } from './domain/circleci-when.ts'
export { type CiConfig, candidateConfigOf, ciConfigOf, emptyConfig } from './domain/config.ts'
export { evaluate, interpolate } from './domain/expressions.ts'
export { holdDeadline, type LockScope, MAX_HOLD_MINUTES } from './domain/lock.ts'
export type { Job, JobState, Local, Step } from './domain/plan.ts'
export { formatList, formatReport } from './domain/report.ts'
export { exitCode, type JobResult, machineLoad, runJobs, stopRunning, timeoutText } from './run.ts'
