// MailboxFiles: the Mailbox port as files (../domain/rules.ts says where each lives), through
// Effect's FileSystem; the time a message is named by comes from the Clock, the git common directory
// the mailbox lives in from git (platform/git.ts). That directory is shared by every worktree of
// the repository and is part of none of them: nothing here is ever committed.

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Random from 'effect/Random'
import { Git } from '../../platform/git.ts'
import {
  type Address,
  addressed,
  answerPath,
  basename,
  branchOfMarker,
  dirname,
  join,
  type Message,
  markerOf,
  messageDirectory,
  messageId,
  messageName,
  messageOf,
  roleOfDirectory,
  type Started,
  stamp,
  startedFile,
} from '../domain/rules.ts'
import { Mailbox, MailboxFailed, type MarkerFile } from '../ports/mailbox.ts'

// What a rule throws, or the file system fails with: a MailboxFailed with its message.
const failed = (error: unknown) =>
  new MailboxFailed({
    message: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error),
  })

const plain = <A>(run: () => A) => Effect.try({ try: run, catch: failed })

// The mailbox at `root`, on the FileSystem.
const make = (root: Effect.Effect<string, MailboxFailed>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const files = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.mapError(effect, failed)

    // A name of its own for a temporary file next to `path`.
    const temporary = (path: string) =>
      Effect.map(Random.next, (n) => join(dirname(path), `.${basename(path)}.${n.toString(36).slice(2)}.tmp`))

    // The text is written whole under a temporary name, then linked to its own: a poller never
    // reads half of it, and a name that is taken is never overwritten. False when it is taken.
    const publish = Effect.fnUntraced(function* (path: string, text: string) {
      const scratch = yield* temporary(path)
      return yield* fs.writeFileString(scratch, text).pipe(
        Effect.andThen(fs.link(scratch, path)),
        Effect.as(true),
        Effect.catchTag('PlatformError', (error) =>
          error.reason._tag === 'AlreadyExists' ? Effect.succeed(false) : Effect.fail(error),
        ),
        Effect.ensuring(fs.remove(scratch, { force: true }).pipe(Effect.ignore)),
      )
    })

    // The role directories of the mailbox, as names.
    const directories = Effect.fnUntraced(function* (at: string) {
      if (!(yield* fs.exists(at))) return []
      const names = yield* fs.readDirectory(at)
      return yield* Effect.filter(
        names.filter((name) => name.startsWith('to-')),
        (name) => Effect.map(fs.stat(join(at, name)), (info) => info.type === 'Directory'),
      )
    })

    // The one message an id names.
    const only = Effect.fnUntraced(function* (raw: string) {
      const at = yield* root
      const id = messageName(raw)
      const found =
        id === null
          ? []
          : yield* files(
              Effect.filter(
                (yield* files(directories(at))).map((name) => join(at, name, `${id}.md`)),
                (path) => fs.exists(path),
              ),
            )
      if (found.length === 0) return yield* new MailboxFailed({ message: `no message ${raw} in ${at}` })
      if (found.length > 1) {
        return yield* new MailboxFailed({ message: `${raw} names more than one message: ${found.join(', ')}` })
      }
      return found[0] as string
    })

    const messages = (role: string, address: Address = {}) =>
      Effect.gen(function* () {
        const at = yield* root
        const directory = yield* plain(() => messageDirectory(at, role, address))
        if (!(yield* files(fs.exists(directory)))) return []
        const found: Message[] = []
        for (const name of yield* files(fs.readDirectory(directory))) {
          const read = messageOf(directory, name, role, '')
          if (read === null) continue
          found.push({ ...read, question: (yield* files(fs.readFileString(read.path))).trim() })
        }
        return found.sort((a, b) => a.id.localeCompare(b.id))
      })

    const startedBy = (branch: string) =>
      Effect.gen(function* () {
        const text = yield* fs.readFileString(startedFile(yield* root, branch)).pipe(Effect.option)
        return text._tag === 'Some' ? markerOf(text.value, branch) : null
      })

    return Mailbox.of({
      root,
      send: (to, question, options = {}) =>
        Effect.gen(function* () {
          const at = yield* root
          const where = yield* plain(() => addressed(at, to, question, options))
          yield* files(fs.makeDirectory(where.directory, { recursive: true }))
          const when = stamp(new Date(yield* Clock.currentTimeMillis))
          for (let attempt = 1; ; attempt += 1) {
            const id = messageId(when, where.topic, attempt)
            const path = join(where.directory, `${id}.md`)
            if (yield* files(publish(path, `${where.text}\n`))) {
              return { id, topic: where.topic, to: where.to, path, question: where.text } satisfies Message
            }
          }
        }),
      answer: (id, text) =>
        Effect.gen(function* () {
          const body = text.trim()
          if (body === '') return yield* new MailboxFailed({ message: 'the answer is empty' })
          const path = answerPath({ path: yield* only(id) })
          if (!(yield* files(publish(path, `${body}\n`)))) {
            return yield* new MailboxFailed({ message: `${id} is already answered` })
          }
          return path
        }),
      sent: (raw) =>
        Effect.gen(function* () {
          const path = yield* only(raw)
          const id = raw.replace(/\.md$/, '')
          const to = roleOfDirectory(basename(dirname(path)))
          if (to === undefined) return yield* new MailboxFailed({ message: `${path} is not in a role's directory` })
          const question = (yield* files(fs.readFileString(path))).trim()
          return { id, topic: id.replace(/^\d{8}-\d{6}-/, ''), to, path, question } satisfies Message
        }),
      answerTo: (message) =>
        files(
          Effect.gen(function* () {
            const path = answerPath(message)
            return (yield* fs.exists(path)) ? yield* fs.readFileString(path) : null
          }),
        ),
      messages,
      pending: (role, address = {}) =>
        Effect.flatMap(messages(role, address), (found) =>
          files(Effect.filter(found, (message) => Effect.map(fs.exists(answerPath(message)), (answered) => !answered))),
        ),
      recordStarted: (marker: Started) =>
        Effect.gen(function* () {
          const file = startedFile(yield* root, marker.branch)
          yield* files(fs.makeDirectory(dirname(file), { recursive: true }))
          const scratch = yield* temporary(file)
          yield* files(
            fs
              .writeFileString(scratch, `${JSON.stringify(marker)}\n`)
              .pipe(
                Effect.andThen(fs.rename(scratch, file)),
                Effect.ensuring(fs.remove(scratch, { force: true }).pipe(Effect.ignore)),
              ),
          )
        }),
      forgetStarted: (branch) =>
        Effect.flatMap(root, (at) => files(fs.remove(startedFile(at, branch), { force: true }))),
      startedBy,
      markers: Effect.gen(function* () {
        const directory = join(yield* root, 'started')
        if (!(yield* files(fs.exists(directory)))) return []
        const found: MarkerFile[] = []
        for (const name of yield* files(fs.readDirectory(directory))) {
          const branch = branchOfMarker(name)
          if (branch === null) continue
          const info = yield* fs.stat(join(directory, name)).pipe(Effect.option)
          const at = info._tag === 'Some' && info.value.mtime._tag === 'Some' ? info.value.mtime.value.getTime() : null
          found.push({ branch, marker: yield* startedBy(branch), at })
        }
        return found
      }),
    })
  })

// The mailbox at `root`, for a spec or a test; a MailboxFailed for one that cannot be found.
export const MailboxFilesAt = (root: string | MailboxFailed) =>
  Layer.effect(Mailbox)(make(typeof root === 'string' ? Effect.succeed(root) : Effect.fail(root)))

// The mailbox of the repository git works in, found once; `dir` (LNTT_MESSAGES_DIR) replaces it
// when given.
export const MailboxFiles = (dir: string | undefined) =>
  Layer.effect(Mailbox)(
    Effect.gen(function* () {
      const git = yield* Git
      const root = yield* Effect.cached(
        dir
          ? Effect.succeed(dir)
          : git.commonDir.pipe(
              Effect.map((common) => `${common}/lntt-messages`),
              Effect.mapError(
                () =>
                  new MailboxFailed({
                    message:
                      'the mailbox lives in the git common directory: run this inside a git repository (git 2.31 or later)',
                  }),
              ),
            ),
      )
      return yield* make(root)
    }),
  )
