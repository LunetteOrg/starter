// The file system on Node: Effect's FileSystem and Path, one layer, for a live layer of lntt that
// reads or writes files.

import * as NodeFileSystem from '@effect/platform-node-shared/NodeFileSystem'
import * as NodePath from '@effect/platform-node-shared/NodePath'
import * as Layer from 'effect/Layer'

export const FsLive = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)
