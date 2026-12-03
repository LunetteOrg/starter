// RetroThreadGitHub: the RetroThread port on GitHub, through gh (platform/gh.ts), in `repository`
// when the session names one (GITHUB_REPOSITORY, read at the edge: ../live.ts), else the one gh
// resolves from the WorkingDir. With `dryRun`,
// a write is printed as the gh command line and the stdin it would be given, and not made; the
// reads still go to GitHub.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh } from '../../platform/gh.ts'
import { RetroFailed, RetroThread } from '../ports/retro-thread.ts'

const failed = (error: { message: string }) => new RetroFailed({ message: error.message })

// The command line a dry run says it would run, as gh would be given it.
const shown = (args: string[]) => args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')

const wouldRun = (args: string[], stdin: string) =>
  Console.log(`[dry-run] gh ${shown(args)}\n[dry-run] stdin:\n${stdin}`)

export const RetroThreadGitHub = ({ dryRun, repository }: { dryRun: boolean; repository?: string }) =>
  Layer.effect(RetroThread)(
    Effect.gen(function* () {
      const gh = yield* Gh
      return RetroThread.of({
        repository: repository ? Effect.succeed(repository) : gh.repository.pipe(Effect.mapError(failed)),
        openPullRequests: ({ repo, base, prefix }) =>
          gh.openPullRequests({ repo, base, search: `head:${prefix}` }).pipe(Effect.mapError(failed)),
        comments: (query) => gh.issueComments(query).pipe(Effect.mapError(failed)),
        comment: ({ repo, number, body }) =>
          dryRun
            ? wouldRun(['pr', 'comment', String(number), '--repo', repo, '--body-file', '-'], body)
            : gh.commentPullRequest({ repo, number, body }).pipe(Effect.asVoid, Effect.mapError(failed)),
        update: ({ repo, id, body }) =>
          dryRun
            ? wouldRun(
                ['api', '-X', 'PATCH', `repos/${repo}/issues/comments/${id}`, '--input', '-'],
                JSON.stringify({ body }),
              )
            : gh.updateComment({ repo, id, body }).pipe(Effect.mapError(failed)),
      })
    }),
  )
