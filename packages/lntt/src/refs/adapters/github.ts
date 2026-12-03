// RefTitlesGitHub: the RefTitles port on gh (the repository a bare `#N` belongs to, an issue's
// title) and git (the remotes), through platform/. Each call may take GH_TIMEOUT_MS: past it, it
// counts as failed, and its process is stopped.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh } from '../../platform/gh.ts'
import { Git } from '../../platform/git.ts'
import { entry, GH_TIMEOUT_MS, repositoryKey, type Why, whyRefused } from '../domain/refs.ts'
import { RefTitles } from '../ports/ref-titles.ts'

// A git or gh call, held to the timeout: None past it.
const timed = <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.timeoutOption(call, GH_TIMEOUT_MS)

export const RefTitlesGitHub = Layer.effect(RefTitles)(
  Effect.gen(function* () {
    const git = yield* Git
    const gh = yield* Gh
    return RefTitles.of({
      remotes: timed(git.remotes).pipe(
        Effect.map((read) => (read._tag === 'Some' ? read.value : null)),
        Effect.orElseSucceed(() => null),
      ),
      // gh missing, not logged in, finding no GitHub remote, not answering in time or answering
      // anything but owner/repo: null.
      repository: timed(gh.repository).pipe(
        Effect.map((name) => (name._tag === 'Some' ? repositoryKey(name.value) : null)),
        Effect.orElseSucceed(() => null),
      ),
      // gh missing is off, a timeout failed, a refusal by what gh said (whyRefused), an answer not
      // safe to show unknown.
      lookUp: (key) => {
        const [, repo, n] = key.match(/^(.+)#(\d+)$/) as string[]
        return timed(gh.issueLink({ repo: repo as string, number: Number(n) })).pipe(
          Effect.map((answer): { title: string; url: string } | Why =>
            answer._tag === 'None' ? 'failed' : (entry(answer.value.title, answer.value.url) ?? 'unknown'),
          ),
          Effect.catchTag('GhError', (error) => Effect.succeed<Why>(error.missing ? 'off' : whyRefused(error.output))),
        )
      },
    })
  }),
)
