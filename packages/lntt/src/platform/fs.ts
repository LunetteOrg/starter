// The file system on Node: Effect's FileSystem and Path, one layer, what every live layer of lntt
// that reads or writes a file provides.

import * as NodeFileSystem from '@effect/platform-node-shared/NodeFileSystem'
import * as NodePath from '@effect/platform-node-shared/NodePath'
import * as Layer from 'effect/Layer'

export const FsLive = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)
