import { BookmarkInfo, BrowserType, RootBookmarksType, SyncDataInfo, Tombstone } from './models'

const STORAGE_KEYS = {
    deviceId: 'syncDeviceId',
    idMap: 'syncIdMap',
    meta: 'syncMeta',
    tombstones: 'syncTombstones',
    bootstrapped: 'syncBootstrapped',
}

export const TOMBSTONE_TTL = 30 * 24 * 60 * 60 * 1000
export const MAX_TOMBSTONES = 1000

const ROOT_TYPES: RootBookmarksType[] = [
    RootBookmarksType.MenuFolder,
    RootBookmarksType.ToolbarFolder,
    RootBookmarksType.UnfiledFolder,
    RootBookmarksType.MobileFolder,
]

export interface LocalSyncState {
    deviceId: string
    syncIdMap: Record<string, string>
    syncMeta: Record<string, number>
    tombstones: Tombstone[]
    bootstrapped: boolean
}

export interface FlatNode {
    syncId: string
    parentSyncId: string | null
    rootType: RootBookmarksType
    title: string
    url?: string | undefined
    isFolder: boolean
    updatedAt: number
    children: string[]
    browserId?: string | undefined
    depth: number
}

export interface FlattenedTree {
    nodes: Map<string, FlatNode>
    roots: Record<RootBookmarksType, string[]>
}

export interface MergedTree {
    nodes: Map<string, FlatNode>
    roots: Record<RootBookmarksType, string[]>
    tombstones: Tombstone[]
}

function generateId(): string {
    try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID()
        }
    } catch {
        // ignore
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0
        const v = c === 'x' ? r : (r & 0x3 | 0x8)
        return v.toString(16)
    })
}

export function createSyncId(): string {
    return generateId()
}

function emptyRoots(): Record<RootBookmarksType, string[]> {
    const roots = {} as Record<RootBookmarksType, string[]>
    for (const type of ROOT_TYPES) {
        roots[type] = []
    }
    return roots
}

function isRootType(value: string): value is RootBookmarksType {
    return (ROOT_TYPES as string[]).includes(value)
}

function normalizeRootType(rootType: RootBookmarksType, browserType: BrowserType): RootBookmarksType {
    if (browserType !== BrowserType.FIREFOX && rootType === RootBookmarksType.MenuFolder) {
        return RootBookmarksType.UnfiledFolder
    }
    return rootType
}

function getLocalRootType(browserId: string, browserType: BrowserType): RootBookmarksType | null {
    if (browserType === BrowserType.FIREFOX) {
        switch (browserId) {
            case 'menu________':
                return RootBookmarksType.MenuFolder
            case 'toolbar_____':
                return RootBookmarksType.ToolbarFolder
            case 'unfiled_____':
                return RootBookmarksType.UnfiledFolder
            case 'mobile______':
                return RootBookmarksType.MobileFolder
            default:
                return null
        }
    }
    switch (browserId) {
        case '1':
            return RootBookmarksType.ToolbarFolder
        case '2':
            return RootBookmarksType.UnfiledFolder
        case '3':
            return RootBookmarksType.MobileFolder
        default:
            return null
    }
}

export function localRootId(rootType: RootBookmarksType, browserType: BrowserType): string {
    if (browserType === BrowserType.FIREFOX) {
        switch (rootType) {
            case RootBookmarksType.MenuFolder:
                return 'menu________'
            case RootBookmarksType.ToolbarFolder:
                return 'toolbar_____'
            case RootBookmarksType.UnfiledFolder:
                return 'unfiled_____'
            case RootBookmarksType.MobileFolder:
                return 'mobile______'
        }
    }
    switch (rootType) {
        case RootBookmarksType.ToolbarFolder:
            return '1'
        case RootBookmarksType.MobileFolder:
            return '3'
        case RootBookmarksType.MenuFolder:
        case RootBookmarksType.UnfiledFolder:
        default:
            return '2'
    }
}

async function loadSyncState(): Promise<LocalSyncState> {
    const data = await browser.storage.local.get([
        STORAGE_KEYS.deviceId,
        STORAGE_KEYS.idMap,
        STORAGE_KEYS.meta,
        STORAGE_KEYS.tombstones,
        STORAGE_KEYS.bootstrapped,
    ])
    let deviceId = data[STORAGE_KEYS.deviceId]
    if (typeof deviceId !== 'string' || deviceId === '') {
        deviceId = generateId()
    }
    const rawMap = data[STORAGE_KEYS.idMap]
    const rawMeta = data[STORAGE_KEYS.meta]
    const rawTombstones = data[STORAGE_KEYS.tombstones]
    return {
        deviceId,
        syncIdMap: rawMap && typeof rawMap === 'object' ? rawMap as Record<string, string> : {},
        syncMeta: rawMeta && typeof rawMeta === 'object' ? rawMeta as Record<string, number> : {},
        tombstones: Array.isArray(rawTombstones) ? rawTombstones as Tombstone[] : [],
        bootstrapped: data[STORAGE_KEYS.bootstrapped] === true,
    }
}

async function saveSyncState(state: LocalSyncState): Promise<void> {
    await browser.storage.local.set({
        [STORAGE_KEYS.deviceId]: state.deviceId,
        [STORAGE_KEYS.idMap]: state.syncIdMap,
        [STORAGE_KEYS.meta]: state.syncMeta,
        [STORAGE_KEYS.tombstones]: state.tombstones,
        [STORAGE_KEYS.bootstrapped]: state.bootstrapped,
    })
}

let stateLock: Promise<unknown> = Promise.resolve()

export function withSyncState<T>(fn: (state: LocalSyncState) => Promise<T> | T): Promise<T> {
    const run = stateLock.then(async () => {
        const state = await loadSyncState()
        try {
            return await fn(state)
        } finally {
            await saveSyncState(state)
        }
    })
    stateLock = run.then(() => undefined, () => undefined)
    return run
}

export function assignNewSyncId(state: LocalSyncState, browserId: string, updatedAt?: number): string {
    const existing = state.syncIdMap[browserId]
    if (existing) {
        if (state.syncMeta[existing] === undefined) {
            state.syncMeta[existing] = updatedAt ?? Date.now()
        }
        return existing
    }
    const syncId = generateId()
    state.syncIdMap[browserId] = syncId
    state.syncMeta[syncId] = updatedAt ?? Date.now()
    return syncId
}

export function pruneTombstones(list: Tombstone[], now = Date.now()): Tombstone[] {
    const map = new Map<string, Tombstone>()
    for (const item of list) {
        if (!item || !item.syncId) continue
        const prev = map.get(item.syncId)
        if (!prev || (item.deletedAt || 0) > (prev.deletedAt || 0)) {
            map.set(item.syncId, {
                syncId: item.syncId,
                deletedAt: item.deletedAt || now,
                device: item.device,
            })
        }
    }
    return [...map.values()]
        .filter(t => now - (t.deletedAt || 0) <= TOMBSTONE_TTL)
        .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0))
        .slice(0, MAX_TOMBSTONES)
}

function upsertTombstone(tombstones: Tombstone[], syncId: string, deletedAt: number, device: string) {
    const existing = tombstones.find(t => t.syncId === syncId)
    if (existing) {
        if (deletedAt > (existing.deletedAt || 0)) {
            existing.deletedAt = deletedAt
            existing.device = device
        }
    } else {
        tombstones.push({ syncId, deletedAt, device })
    }
}

export async function handleBookmarkCreated(browserId: string, dateAdded?: number) {
    await withSyncState(state => {
        if (!state.syncIdMap[browserId]) {
            assignNewSyncId(state, browserId, dateAdded ?? Date.now())
        }
    })
}

export async function handleBookmarkChanged(browserId: string) {
    await withSyncState(state => {
        const syncId = state.syncIdMap[browserId]
        if (syncId) {
            state.syncMeta[syncId] = Date.now()
        }
    })
}

export async function recordTombstonesForIds(browserIds: string[]) {
    if (!browserIds || browserIds.length === 0) return
    await withSyncState(state => {
        const now = Date.now()
        for (const browserId of browserIds) {
            const syncId = state.syncIdMap[browserId]
            if (!syncId) continue
            upsertTombstone(state.tombstones, syncId, now, state.deviceId)
            delete state.syncIdMap[browserId]
            delete state.syncMeta[syncId]
        }
        state.tombstones = pruneTombstones(state.tombstones, now)
    })
}

export function flattenLocalTree(tree: BookmarkInfo[], state: LocalSyncState, browserType: BrowserType): FlattenedTree {
    const nodes = new Map<string, FlatNode>()
    const roots = emptyRoots()
    const rootNode = tree && tree[0]
    if (!rootNode || !rootNode.children) {
        return { nodes, roots }
    }

    const walk = (children: BookmarkInfo[] | undefined, parentSyncId: string | null, rootType: RootBookmarksType, depth: number): string[] => {
        const result: string[] = []
        if (!children) return result
        for (const child of children) {
            if (!child.id) continue
            const syncId = assignNewSyncId(state, child.id, child.dateAdded)
            const updatedAt = state.syncMeta[syncId] ?? child.dateAdded ?? 0
            const isFolder = !child.url
            const flat: FlatNode = {
                syncId,
                parentSyncId,
                rootType,
                title: child.title ?? '',
                url: child.url,
                isFolder,
                updatedAt,
                children: [],
                browserId: child.id,
                depth,
            }
            nodes.set(syncId, flat)
            result.push(syncId)
            if (isFolder) {
                flat.children = walk(child.children, syncId, rootType, depth + 1)
            }
        }
        return result
    }

    for (const rootFolder of rootNode.children) {
        if (!rootFolder.id) continue
        const rawType = getLocalRootType(rootFolder.id, browserType)
        if (!rawType) continue
        const rootType = normalizeRootType(rawType, browserType)
        roots[rootType] = walk(rootFolder.children, null, rootType, 0)
    }

    return { nodes, roots }
}

export function flattenRemoteTree(bookmarks: BookmarkInfo[] | undefined, browserType: BrowserType): FlattenedTree {
    const nodes = new Map<string, FlatNode>()
    const roots = emptyRoots()
    if (!bookmarks) return { nodes, roots }

    const walk = (children: BookmarkInfo[] | undefined, parentSyncId: string | null, rootType: RootBookmarksType, depth: number): string[] => {
        const result: string[] = []
        if (!children) return result
        for (const child of children) {
            if (!child.syncId) continue
            const isFolder = !child.url
            const flat: FlatNode = {
                syncId: child.syncId,
                parentSyncId,
                rootType,
                title: child.title ?? '',
                url: child.url,
                isFolder,
                updatedAt: child.updatedAt ?? 0,
                children: [],
                depth,
            }
            nodes.set(flat.syncId, flat)
            result.push(flat.syncId)
            if (isFolder) {
                flat.children = walk(child.children, flat.syncId, rootType, depth + 1)
            }
        }
        return result
    }

    for (const rootFolder of bookmarks) {
        if (!rootFolder.title || !isRootType(rootFolder.title)) continue
        const rootType = normalizeRootType(rootFolder.title, browserType)
        const ids = walk(rootFolder.children, null, rootType, 0)
        roots[rootType].push(...ids)
    }

    return { nodes, roots }
}

export function emptyFlattenedTree(): FlattenedTree {
    return { nodes: new Map(), roots: emptyRoots() }
}

export function isLegacyRemote(data: SyncDataInfo): boolean {
    if (!data.bookmarks) return false
    const check = (list: BookmarkInfo[] | undefined): boolean => {
        if (!list) return false
        for (const node of list) {
            if (!node.syncId) return true
            if (check(node.children)) return true
        }
        return false
    }
    for (const rootFolder of data.bookmarks) {
        if (check(rootFolder.children)) return true
    }
    return false
}

function matchKey(node: FlatNode): string {
    return node.isFolder ? `F|${node.title}` : `B|${node.url ?? ''}`
}

/**
 * First sync on a device that already has local bookmarks and a remote file
 * in the new format: try to inherit remote syncIds by structure instead of
 * duplicating everything.
 */
export function bootstrapLocalMatching(local: FlattenedTree, remote: FlattenedTree, state: LocalSyncState): FlattenedTree {
    const remap = new Map<string, string>()
    const matchedRemoteUpdatedAt = new Map<string, number>()

    const matchSiblings = (localIds: string[], remoteIds: string[]) => {
        const buckets = new Map<string, string[]>()
        for (const remoteId of remoteIds) {
            const remoteNode = remote.nodes.get(remoteId)
            if (!remoteNode) continue
            const key = matchKey(remoteNode)
            let bucket = buckets.get(key)
            if (!bucket) {
                bucket = []
                buckets.set(key, bucket)
            }
            bucket.push(remoteId)
        }
        for (const localId of localIds) {
            const localNode = local.nodes.get(localId)
            if (!localNode) continue
            const bucket = buckets.get(matchKey(localNode))
            const remoteId = bucket && bucket.length > 0 ? bucket.shift() : undefined
            if (remoteId) {
                remap.set(localId, remoteId)
                const remoteNode = remote.nodes.get(remoteId)!
                matchedRemoteUpdatedAt.set(localId, remoteNode.updatedAt)
                matchSiblings(localNode.children, remoteNode.children)
            }
        }
    }

    for (const rootType of ROOT_TYPES) {
        matchSiblings(local.roots[rootType] ?? [], remote.roots[rootType] ?? [])
    }
    if (remap.size === 0) return local

    const mapId = (id: string) => remap.get(id) ?? id
    const newNodes = new Map<string, FlatNode>()
    for (const [oldId, localNode] of local.nodes) {
        const newId = mapId(oldId)
        const matched = remap.has(oldId)
        const newNode: FlatNode = {
            ...localNode,
            syncId: newId,
            parentSyncId: localNode.parentSyncId ? mapId(localNode.parentSyncId) : null,
            children: localNode.children.map(mapId),
            updatedAt: matched ? (matchedRemoteUpdatedAt.get(oldId) ?? localNode.updatedAt) : localNode.updatedAt,
        }
        newNodes.set(newId, newNode)
        if (matched && localNode.browserId) {
            state.syncIdMap[localNode.browserId] = newId
            delete state.syncMeta[oldId]
            state.syncMeta[newId] = newNode.updatedAt
        }
    }
    const newRoots = emptyRoots()
    for (const rootType of ROOT_TYPES) {
        newRoots[rootType] = (local.roots[rootType] ?? []).map(mapId)
    }
    return { nodes: newNodes, roots: newRoots }
}

export function mergeTrees(
    local: FlattenedTree,
    remote: FlattenedTree,
    localTombstones: Tombstone[],
    remoteTombstones: Tombstone[],
    deviceId: string
): MergedTree {
    const now = Date.now()
    const tombMap = new Map<string, Tombstone>()
    const addTombstone = (item: Tombstone) => {
        if (!item || !item.syncId) return
        const prev = tombMap.get(item.syncId)
        const deletedAt = item.deletedAt || now
        if (!prev || deletedAt > (prev.deletedAt || 0)) {
            tombMap.set(item.syncId, { syncId: item.syncId, deletedAt, device: item.device ?? deviceId })
        }
    }
    for (const item of remoteTombstones) addTombstone(item)
    for (const item of localTombstones) addTombstone(item)
    for (const [id, item] of tombMap) {
        if (now - (item.deletedAt || 0) > TOMBSTONE_TTL) {
            tombMap.delete(id)
        }
    }

    const allIds = new Set<string>([...local.nodes.keys(), ...remote.nodes.keys()])
    const deleted = new Set<string>()
    const tombMemo = new Map<string, Tombstone | null>()

    const findTombstone = (id: string, visiting: Set<string>): Tombstone | null => {
        if (tombMap.has(id)) return tombMap.get(id)!
        if (tombMemo.has(id)) return tombMemo.get(id)!
        if (visiting.has(id)) return null
        visiting.add(id)
        let result: Tombstone | null = null
        const parents: string[] = []
        const localNode = local.nodes.get(id)
        const remoteNode = remote.nodes.get(id)
        if (localNode?.parentSyncId) parents.push(localNode.parentSyncId)
        if (remoteNode?.parentSyncId && remoteNode.parentSyncId !== localNode?.parentSyncId) {
            parents.push(remoteNode.parentSyncId)
        }
        for (const parentId of parents) {
            const found = findTombstone(parentId, visiting)
            if (found) {
                result = found
                break
            }
        }
        visiting.delete(id)
        tombMemo.set(id, result)
        return result
    }

    for (const id of allIds) {
        const found = findTombstone(id, new Set())
        if (found) {
            deleted.add(id)
            if (!tombMap.has(id)) {
                tombMap.set(id, { syncId: id, deletedAt: found.deletedAt, device: found.device ?? deviceId })
            }
        }
    }

    const mergedNodes = new Map<string, FlatNode>()
    for (const id of allIds) {
        if (deleted.has(id)) continue
        const localNode = local.nodes.get(id)
        const remoteNode = remote.nodes.get(id)
        let source: FlatNode
        if (localNode && remoteNode) {
            // tie goes to remote (shared state wins over possibly stale local copy)
            source = localNode.updatedAt > remoteNode.updatedAt ? localNode : remoteNode
            source = { ...source, updatedAt: Math.max(localNode.updatedAt, remoteNode.updatedAt) }
        } else {
            source = { ...(localNode ?? remoteNode)! }
        }
        mergedNodes.set(id, { ...source, children: [] })
    }

    // Drop parent references that no longer point to a surviving folder.
    for (const node of mergedNodes.values()) {
        if (node.parentSyncId) {
            const parent = mergedNodes.get(node.parentSyncId)
            if (!parent || !parent.isFolder) {
                node.parentSyncId = null
            }
        }
    }
    // Break possible cycles created by conflicting moves.
    for (const node of mergedNodes.values()) {
        const seen = new Set<string>([node.syncId])
        let current: FlatNode | undefined = node
        while (current?.parentSyncId) {
            if (seen.has(current.parentSyncId)) {
                node.parentSyncId = null
                break
            }
            seen.add(current.parentSyncId)
            current = mergedNodes.get(current.parentSyncId)
        }
    }

    const childrenByParent = new Map<string, string[]>()
    for (const node of mergedNodes.values()) {
        const key = node.parentSyncId ? node.parentSyncId : `root:${node.rootType}`
        let list = childrenByParent.get(key)
        if (!list) {
            list = []
            childrenByParent.set(key, list)
        }
        list.push(node.syncId)
    }

    const roots = emptyRoots()
    for (const rootType of ROOT_TYPES) {
        const key = `root:${rootType}`
        const surviving = new Set(childrenByParent.get(key) ?? [])
        const ordered: string[] = []
        const seen = new Set<string>()
        const addList = (ids: string[] | undefined) => {
            if (!ids) return
            for (const id of ids) {
                if (surviving.has(id) && !seen.has(id)) {
                    seen.add(id)
                    ordered.push(id)
                }
            }
        }
        addList(local.roots[rootType])
        addList(remote.roots[rootType])
        for (const id of surviving) {
            if (!seen.has(id)) {
                seen.add(id)
                ordered.push(id)
            }
        }
        roots[rootType] = ordered
    }

    for (const node of mergedNodes.values()) {
        if (!node.isFolder) {
            node.children = []
            continue
        }
        const surviving = new Set(childrenByParent.get(node.syncId) ?? [])
        const ordered: string[] = []
        const seen = new Set<string>()
        const addList = (ids: string[] | undefined) => {
            if (!ids) return
            for (const id of ids) {
                if (surviving.has(id) && !seen.has(id)) {
                    seen.add(id)
                    ordered.push(id)
                }
            }
        }
        addList(local.nodes.get(node.syncId)?.children)
        addList(remote.nodes.get(node.syncId)?.children)
        for (const id of surviving) {
            if (!seen.has(id)) {
                seen.add(id)
                ordered.push(id)
            }
        }
        node.children = ordered
    }

    const tombstones = pruneTombstones([...tombMap.values()], now)
    return { nodes: mergedNodes, roots, tombstones }
}

function computeDepths(merged: MergedTree): Map<string, number> {
    const depths = new Map<string, number>()
    const getDepth = (id: string, visiting: Set<string>): number => {
        if (depths.has(id)) return depths.get(id)!
        if (visiting.has(id)) return 0
        visiting.add(id)
        const node = merged.nodes.get(id)
        const depth = node?.parentSyncId ? getDepth(node.parentSyncId, visiting) + 1 : 0
        visiting.delete(id)
        depths.set(id, depth)
        return depth
    }
    for (const id of merged.nodes.keys()) {
        getDepth(id, new Set())
    }
    return depths
}

export async function applyMergedToLocal(
    merged: MergedTree,
    local: FlattenedTree,
    state: LocalSyncState,
    browserType: BrowserType
): Promise<void> {
    const browserIdBySyncId = new Map<string, string>()
    for (const [syncId, node] of local.nodes) {
        if (node.browserId) browserIdBySyncId.set(syncId, node.browserId)
    }

    // 1. Delete local nodes that are gone in the merged tree (deepest first).
    const toDelete: FlatNode[] = []
    for (const [syncId, node] of local.nodes) {
        if (!merged.nodes.has(syncId) && node.browserId) {
            toDelete.push(node)
        }
    }
    toDelete.sort((a, b) => b.depth - a.depth)
    for (const node of toDelete) {
        const browserId = node.browserId!
        try {
            await browser.bookmarks.remove(browserId)
        } catch (error) {
            console.error('remove bookmark failed', browserId, error)
        }
        delete state.syncIdMap[browserId]
        delete state.syncMeta[node.syncId]
        browserIdBySyncId.delete(node.syncId)
    }

    // 2. Create nodes that only exist on the remote side (parents first).
    // Some browsers (e.g. Edge) do not expose a mobile bookmarks root folder.
    // Fall back to the unfiled root so those bookmarks are not dropped.
    const availableRootIds = new Set<string>()
    try {
        const tree = await browser.bookmarks.getTree()
        tree[0]?.children?.forEach(child => {
            if (child.id) availableRootIds.add(child.id)
        })
    } catch (error) {
        console.error('getTree failed', error)
    }
    const resolveRootId = (rootType: RootBookmarksType): string => {
        const id = localRootId(rootType, browserType)
        if (availableRootIds.size === 0 || availableRootIds.has(id)) return id
        return localRootId(RootBookmarksType.UnfiledFolder, browserType)
    }

    const mergedDepth = computeDepths(merged)
    const missing = [...merged.nodes.values()]
        .filter(node => !browserIdBySyncId.has(node.syncId))
        .sort((a, b) => (mergedDepth.get(a.syncId) ?? 0) - (mergedDepth.get(b.syncId) ?? 0))
    for (const node of missing) {
        let parentId: string | undefined
        if (node.parentSyncId) {
            parentId = browserIdBySyncId.get(node.parentSyncId)
            if (!parentId) {
                console.error('parent not found for bookmark', node.syncId)
                continue
            }
        } else {
            parentId = resolveRootId(node.rootType)
        }
        try {
            const details: any = { parentId, title: node.title }
            if (node.url !== undefined) {
                details.url = node.url
            }
            const created = await browser.bookmarks.create(details)
            if (created?.id) {
                state.syncIdMap[created.id] = node.syncId
                state.syncMeta[node.syncId] = node.updatedAt || Date.now()
                browserIdBySyncId.set(node.syncId, created.id)
            }
        } catch (error) {
            console.error('create bookmark failed', node, error)
        }
    }

    // 3. Update title/url of existing nodes.
    for (const [syncId, node] of merged.nodes) {
        const browserId = browserIdBySyncId.get(syncId)
        if (!browserId) continue
        const localNode = local.nodes.get(syncId)
        if (localNode && localNode.browserId === browserId) {
            const titleChanged = localNode.title !== node.title
            const urlChanged = (localNode.url ?? undefined) !== (node.url ?? undefined)
            if (titleChanged || urlChanged) {
                try {
                    const changes: any = {}
                    if (titleChanged) changes.title = node.title
                    if (urlChanged && node.url !== undefined) changes.url = node.url
                    if (Object.keys(changes).length > 0) {
                        await browser.bookmarks.update(browserId, changes)
                    }
                } catch (error) {
                    console.error('update bookmark failed', browserId, error)
                }
            }
        }
        state.syncMeta[syncId] = node.updatedAt || Date.now()
    }

    // 4. Reorder/move children to match merged order.
    const reorderContainer = async (parentId: string, desiredSyncIds: string[]) => {
        const desired = desiredSyncIds
            .map(syncId => browserIdBySyncId.get(syncId))
            .filter((id): id is string => !!id)
        if (desired.length === 0) return
        let current: string[]
        try {
            const children = await browser.bookmarks.getChildren(parentId)
            current = children.map(child => child.id).filter((id): id is string => !!id)
        } catch (error) {
            console.error('getChildren failed', parentId, error)
            return
        }
        for (let i = 0; i < desired.length; i++) {
            const want = desired[i]
            const currentIndex = current.indexOf(want)
            if (currentIndex === i) continue
            try {
                await browser.bookmarks.move(want, { parentId, index: i })
                if (currentIndex !== -1) current.splice(currentIndex, 1)
                current.splice(i, 0, want)
            } catch (error) {
                console.error('move bookmark failed', want, error)
            }
        }
    }

    const rootTypes = browserType === BrowserType.FIREFOX
        ? ROOT_TYPES
        : [RootBookmarksType.ToolbarFolder, RootBookmarksType.UnfiledFolder, RootBookmarksType.MobileFolder]
    for (const rootType of rootTypes) {
        const rootId = localRootId(rootType, browserType)
        if (availableRootIds.size > 0 && !availableRootIds.has(rootId)) continue
        await reorderContainer(rootId, merged.roots[rootType] ?? [])
    }
    const folders = [...merged.nodes.values()]
        .filter(node => node.isFolder)
        .sort((a, b) => (mergedDepth.get(a.syncId) ?? 0) - (mergedDepth.get(b.syncId) ?? 0))
    for (const folder of folders) {
        const browserId = browserIdBySyncId.get(folder.syncId)
        if (!browserId) continue
        await reorderContainer(browserId, folder.children)
    }

    // 5. Clean up stale mappings.
    const aliveBrowserIds = new Set<string>()
    for (const node of merged.nodes.values()) {
        const browserId = browserIdBySyncId.get(node.syncId)
        if (browserId) aliveBrowserIds.add(browserId)
    }
    for (const browserId of Object.keys(state.syncIdMap)) {
        if (!aliveBrowserIds.has(browserId)) {
            delete state.syncIdMap[browserId]
        }
    }
    const tombstoneIds = new Set(merged.tombstones.map(t => t.syncId))
    for (const syncId of Object.keys(state.syncMeta)) {
        if (!merged.nodes.has(syncId) && !tombstoneIds.has(syncId)) {
            delete state.syncMeta[syncId]
        }
    }
}

export function buildRemoteBookmarks(merged: MergedTree, browserType: BrowserType): BookmarkInfo[] {
    const buildNode = (syncId: string): BookmarkInfo => {
        const node = merged.nodes.get(syncId)!
        const bookmark = new BookmarkInfo(node.title, node.url)
        bookmark.syncId = node.syncId
        bookmark.updatedAt = node.updatedAt
        if (node.isFolder) {
            bookmark.children = node.children.map(buildNode)
        } else {
            bookmark.children = undefined
        }
        return bookmark
    }
    const rootTypes = browserType === BrowserType.FIREFOX
        ? ROOT_TYPES
        : [RootBookmarksType.ToolbarFolder, RootBookmarksType.UnfiledFolder, RootBookmarksType.MobileFolder]
    return rootTypes.map(rootType => {
        const root = new BookmarkInfo(rootType)
        root.children = (merged.roots[rootType] ?? []).map(buildNode)
        return root
    })
}

export function buildSyncData(
    merged: MergedTree,
    state: LocalSyncState,
    browserType: BrowserType,
    version: string
): SyncDataInfo {
    const syncdata = new SyncDataInfo()
    syncdata.version = version
    syncdata.createDate = Date.now()
    syncdata.bookmarks = buildRemoteBookmarks(merged, browserType)
    syncdata.deleted = merged.tombstones
    syncdata.deviceId = state.deviceId
    syncdata.browser = navigator.userAgent
    return syncdata
}
