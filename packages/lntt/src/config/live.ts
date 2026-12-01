// The config area's live layers: the project's configuration and the operator's profiles on the
// file system, git for the project's profile, over Node. The configuration's commands load this
// module with import() when they run (./cli/config.ts); the other areas compose ProjectConfigLive
// and operatorProfileLive into their own live layers.
//
// The operator's home is read at the edge: here for the configuration's commands, by the command
// that composes operatorProfileLive for the others.

import { homedir } from 'node:os'
import * as Layer from 'effect/Layer'
import { FsLive } from '../platform/fs.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { ProjectConfigFiles } from './adapters/files.ts'
import { OperatorProfileFiles } from './adapters/operator-files.ts'

// The project's configuration, found from the WorkingDir.
export const ProjectConfigLive = ProjectConfigFiles.pipe(Layer.provide(FsLive))

// The operator's profiles, in `home` and in the repository of the WorkingDir.
export const operatorProfileLive = (home: string) =>
  OperatorProfileFiles(home).pipe(Layer.provide(Layer.mergeAll(GitLive.pipe(Layer.provide(SpawnerLive)), FsLive)))

export const ConfigLive = Layer.mergeAll(ProjectConfigLive, operatorProfileLive(homedir()))
