// The sync area's live layers: what the package ships (ShippedFiles) and the project's files
// (ProjectFilesFs) on Node's file system, and the configuration. `lntt sync` and `lntt guide` load
// this module with import() when they run (./cli/sync.ts).
//
// SyncFiles is the two adapters over the FileSystem and Path a layer already holds: what
// `lntt check`'s areas read what `lntt sync` writes with (src/check/command.ts, src/check/files.ts),
// until check takes this shape (#368).

import * as Layer from 'effect/Layer'
import { ProjectConfigLive } from '../config/live.ts'
import { FsLive } from '../platform/fs.ts'
import { ProjectFilesFs, ShippedFiles } from './adapters/files.ts'

export const SyncFiles = Layer.mergeAll(ShippedFiles, ProjectFilesFs)

export const SyncLive = Layer.mergeAll(SyncFiles.pipe(Layer.provide(FsLive)), ProjectConfigLive)
