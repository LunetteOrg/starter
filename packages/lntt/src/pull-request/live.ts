// The pull-request area's live layers: the project's configuration, over Node's file system. The
// area's command loads this module with import() when it runs (./cli/pr.ts).

export { ProjectConfigLive as PullRequestLive } from '../config/live.ts'
