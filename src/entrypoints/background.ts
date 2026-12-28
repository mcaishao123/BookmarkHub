import BookmarkService from '../utils/services'
import { Setting } from '../utils/setting'
import iconLogo from '../assets/icon.png'
import { OperType, BookmarkInfo, SyncDataInfo, Tombstone, RootBookmarksType, BrowserType } from '../utils/models'
import { Bookmarks } from 'wxt/browser'
import {
  assignNewSyncId,
  applyMergedToLocal,
  bootstrapLocalMatching,
  buildSyncData,
  emptyFlattenedTree,
  flattenLocalTree,
  flattenRemoteTree,
  handleBookmarkChanged,
  handleBookmarkCreated,
  isLegacyRemote,
  mergeTrees,
  pruneTombstones,
  recordTombstonesForIds,
  withSyncState,
} from '../utils/bookmarkSync'
import type { LocalSyncState } from '../utils/bookmarkSync'

const AUTO_SYNC_ALARM = 'bookmarkhub-auto-sync'
const CHANGE_SYNC_DELAY = 5000

export default defineBackground(() => {

  let curOperType = OperType.NONE;
  let curBrowserType = BrowserType.CHROME;
  let changeSyncTimer: ReturnType<typeof setTimeout> | null = null;

  configureAutoSync();
  refreshLocalCount().catch(err => console.error(err));

  browser.runtime.onInstalled.addListener(c => {
    configureAutoSync();
  });

  browser.runtime.onStartup.addListener(() => {
    configureAutoSync();
  });

  browser.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === AUTO_SYNC_ALARM) {
      triggerAutoSync();
    }
  });

  browser.storage.onChanged.addListener((changes) => {
    if (changes.autoSync || changes.autoSyncInterval) {
      configureAutoSync();
    }
  });

  async function configureAutoSync() {
    try {
      const setting = await Setting.build();
      const existing = await browser.alarms.get(AUTO_SYNC_ALARM);
      if (setting.autoSync) {
        const period = Math.max(1, setting.autoSyncInterval);
        if (!existing || existing.periodInMinutes !== period) {
          await browser.alarms.clear(AUTO_SYNC_ALARM);
          await browser.alarms.create(AUTO_SYNC_ALARM, { periodInMinutes: period });
        }
      } else if (existing) {
        await browser.alarms.clear(AUTO_SYNC_ALARM);
      }
    } catch (error) {
      console.error(error);
    }
  }

  function scheduleChangeSync() {
    if (changeSyncTimer) {
      clearTimeout(changeSyncTimer);
    }
    changeSyncTimer = setTimeout(async () => {
      changeSyncTimer = null;
      try {
        const setting = await Setting.build();
        if (!setting.autoSync || !setting.syncOnChange) return;
        await triggerAutoSync();
      } catch (error) {
        console.error(error);
      }
    }, CHANGE_SYNC_DELAY);
  }

  async function triggerAutoSync() {
    if (curOperType !== OperType.NONE) return;
    try {
      const setting = await Setting.build();
      if (!setting.autoSync) return;
      curOperType = OperType.SYNC;
      await syncBookmarks('auto');
      browser.action.setBadgeText({ text: "" });
      await refreshLocalCount();
    } catch (error) {
      console.error(error);
    } finally {
      curOperType = OperType.NONE;
    }
  }

  browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.name === 'upload') {
      if (curOperType !== OperType.NONE) {
        sendResponse(false);
        return true;
      }
      curOperType = OperType.SYNC
      uploadBookmarks().then(async () => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        await refreshLocalCount();
        sendResponse(true);
      });
    }
    if (msg.name === 'download') {
      if (curOperType !== OperType.NONE) {
        sendResponse(false);
        return true;
      }
      curOperType = OperType.SYNC
      downloadBookmarks().then(async () => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        await refreshLocalCount();
        sendResponse(true);
      });

    }
    if (msg.name === 'removeAll') {
      if (curOperType !== OperType.NONE) {
        sendResponse(false);
        return true;
      }
      curOperType = OperType.REMOVE
      removeAllBookmarks().then(async () => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        await refreshLocalCount();
        sendResponse(true);
      });

    }
    if (msg.name === 'setting') {
      browser.runtime.openOptionsPage().then(() => {
        sendResponse(true);
      });
    }
    if (msg.name === 'testConnection') {
      testConnection().then(sendResponse);
      return true;
    }
    if (msg.name === 'getGistRevisions') {
      getGistRevisions().then(sendResponse);
      return true;
    }
    if (msg.name === 'restoreRevision') {
      if (curOperType !== OperType.NONE) {
        sendResponse({ ok: false, error: 'Sync in progress' });
        return true;
      }
      curOperType = OperType.SYNC;
      restoreRevision(msg.version).then(async (res) => {
        curOperType = OperType.NONE;
        browser.action.setBadgeText({ text: "" });
        await refreshLocalCount();
        sendResponse(res);
      });
      return true;
    }
    if (msg.name === 'importBookmarks') {
      if (curOperType !== OperType.NONE) {
        sendResponse(false);
        return true;
      }
      curOperType = OperType.REMOVE;
      importBookmarks(msg.data).then(async ok => {
        curOperType = OperType.NONE;
        browser.action.setBadgeText({ text: "" });
        await refreshLocalCount();
        sendResponse(ok);
      });
      return true;
    }
    return true;
  });
  browser.bookmarks.onCreated.addListener((id, info) => {
    if (curOperType === OperType.NONE) {
      // console.log("onCreated", id, info)
      browser.action.setBadgeText({ text: "!" });
      browser.action.setBadgeBackgroundColor({ color: "#F00" });
      refreshLocalCount();
      handleBookmarkCreated(id, info?.dateAdded).catch(err => console.error(err));
      scheduleChangeSync();
    }
  });
  browser.bookmarks.onChanged.addListener((id, info) => {
    if (curOperType === OperType.NONE) {
      // console.log("onChanged", id, info)
      browser.action.setBadgeText({ text: "!" });
      browser.action.setBadgeBackgroundColor({ color: "#F00" });
      handleBookmarkChanged(id).catch(err => console.error(err));
      scheduleChangeSync();
    }
  })
  browser.bookmarks.onMoved.addListener((id, info) => {
    if (curOperType === OperType.NONE) {
      // console.log("onMoved", id, info)
      browser.action.setBadgeText({ text: "!" });
      browser.action.setBadgeBackgroundColor({ color: "#F00" });
      handleBookmarkChanged(id).catch(err => console.error(err));
      scheduleChangeSync();
    }
  })
  browser.bookmarks.onRemoved.addListener((id, info) => {
    if (curOperType === OperType.NONE) {
      // console.log("onRemoved", id, info)
      browser.action.setBadgeText({ text: "!" });
      browser.action.setBadgeBackgroundColor({ color: "#F00" });
      refreshLocalCount();
      const removedIds: string[] = [id];
      const node = (info as any)?.node as BookmarkInfo | undefined;
      if (node?.children) {
        node.children.forEach(child => collectBookmarkIds(child, removedIds));
      }
      recordTombstonesForIds(removedIds).catch(err => console.error(err));
      scheduleChangeSync();
    }
  })

  function collectBookmarkIds(node: BookmarkInfo | undefined, out: string[]) {
    if (!node) return;
    if (node.id) out.push(node.id);
    node.children?.forEach(child => collectBookmarkIds(child, out));
  }

  async function uploadBookmarks() {
    await syncBookmarks('upload');
  }

  async function downloadBookmarks() {
    await syncBookmarks('download');
  }

  async function syncBookmarks(mode: 'upload' | 'download' | 'auto') {
    const titleKey = mode === 'upload' ? 'uploadBookmarks' : mode === 'download' ? 'downloadBookmarks' : 'syncBookmarks';
    try {
      let setting = await Setting.build()
      if (setting.githubToken == '') {
        throw new Error("Gist Token Not Found");
      }
      if (setting.gistID == '') {
        throw new Error("Gist ID Not Found");
      }
      if (setting.gistFileName == '') {
        throw new Error("Gist File Not Found");
      }

      const localTree = await getBookmarks();
      const browserType = curBrowserType;
      const remoteRaw = await BookmarkService.get();
      let remoteData: SyncDataInfo | null = null;
      if (remoteRaw) {
        remoteData = JSON.parse(remoteRaw) as SyncDataInfo;
      }

      if (mode === 'download') {
        if (!remoteRaw) {
          await browser.notifications.create({
            type: "basic",
            iconUrl: iconLogo,
            title: browser.i18n.getMessage(titleKey),
            message: `${browser.i18n.getMessage('error')}：Gist File ${setting.gistFileName} Not Found`
          });
          return;
        }
        if (!remoteData || remoteData.bookmarks == undefined || remoteData.bookmarks.length == 0) {
          if (setting.enableNotify) {
            await browser.notifications.create({
              type: "basic",
              iconUrl: iconLogo,
              title: browser.i18n.getMessage(titleKey),
              message: `${browser.i18n.getMessage('error')}：Gist File ${setting.gistFileName} is NULL`
            });
          }
          return;
        }
      }

      const { syncdata, stats } = await withSyncState(async (state) => {
        const legacyRemote = !!remoteData && isLegacyRemote(remoteData);

        if (legacyRemote) {
          if (mode === 'download') {
            // Old remote format without syncIds: keep the original replace-local behavior,
            // then rewrite the remote in the new format.
            state.syncIdMap = {};
            state.syncMeta = {};
            state.tombstones = [];
            state.bootstrapped = false;
            await removeLocalBookmarkNodes();
            await createBookmarkTree(remoteData!.bookmarks, state);
            state.bootstrapped = true;
            const freshTree = await getBookmarks();
            const localFlat = flattenLocalTree(freshTree, state, browserType);
            const merged = mergeTrees(localFlat, emptyFlattenedTree(), state.tombstones, [], state.deviceId);
            state.tombstones = merged.tombstones;
            return {
              syncdata: buildSyncData(merged, state, browserType, browser.runtime.getManifest().version),
              stats: { added: merged.nodes.size, updated: 0, deleted: 0 },
            };
          }
          // Old remote format on upload: replace it with the local tree in new format.
          const localFlat = flattenLocalTree(localTree, state, browserType);
          const merged = mergeTrees(localFlat, emptyFlattenedTree(), state.tombstones, [], state.deviceId);
          state.tombstones = merged.tombstones;
          state.bootstrapped = true;
          return {
            syncdata: buildSyncData(merged, state, browserType, browser.runtime.getManifest().version),
            stats: { added: 0, updated: 0, deleted: 0 },
          };
        }

        const wasBootstrapped = state.bootstrapped;
        let localFlat = flattenLocalTree(localTree, state, browserType);
        const remoteFlat = flattenRemoteTree(remoteData?.bookmarks, browserType);
        if (!wasBootstrapped && localFlat.nodes.size > 0 && remoteFlat.nodes.size > 0) {
          localFlat = bootstrapLocalMatching(localFlat, remoteFlat, state);
        }
        const merged = mergeTrees(localFlat, remoteFlat, state.tombstones, remoteData?.deleted ?? [], state.deviceId);
        const stats = computeMergeStats(localFlat, merged);
        state.tombstones = merged.tombstones;
        await applyMergedToLocal(merged, localFlat, state, browserType);
        state.bootstrapped = true;
        return {
          syncdata: buildSyncData(merged, state, browserType, browser.runtime.getManifest().version),
          stats,
        };
      });

      await BookmarkService.update({
        files: {
          [setting.gistFileName]: {
            content: JSON.stringify(syncdata)
          }
        },
        description: setting.gistFileName
      });
      const count = getBookmarkCount(syncdata.bookmarks);
      await browser.storage.local.set({ remoteCount: count });
      await recordSyncResult(mode, true, stats);
      if (setting.enableNotify && mode !== 'auto') {
        await browser.notifications.create({
          type: "basic",
          iconUrl: iconLogo,
          title: browser.i18n.getMessage(titleKey),
          message: browser.i18n.getMessage('success')
        });
      }
    }
    catch (error: any) {
      console.error(error);
      await recordSyncResult(mode, false, { added: 0, updated: 0, deleted: 0 }, error?.message ?? String(error));
      await browser.notifications.create({
        type: "basic",
        iconUrl: iconLogo,
        title: browser.i18n.getMessage(titleKey),
        message: `${browser.i18n.getMessage('error')}：${error.message}`
      });
    }
  }

  function computeMergeStats(localFlat: ReturnType<typeof flattenLocalTree>, merged: ReturnType<typeof mergeTrees>) {
    let added = 0;
    let updated = 0;
    let deleted = 0;
    for (const [syncId, node] of merged.nodes) {
      const localNode = localFlat.nodes.get(syncId);
      if (!localNode) {
        added += 1;
        continue;
      }
      const changed = localNode.title !== node.title
        || (localNode.url ?? undefined) !== (node.url ?? undefined)
        || localNode.parentSyncId !== node.parentSyncId
        || localNode.children.join(',') !== node.children.join(',');
      if (changed) updated += 1;
    }
    for (const syncId of localFlat.nodes.keys()) {
      if (!merged.nodes.has(syncId)) deleted += 1;
    }
    return { added, updated, deleted };
  }

  async function recordSyncResult(
    mode: 'upload' | 'download' | 'auto' | 'restore',
    success: boolean,
    stats: { added: number; updated: number; deleted: number },
    errorMessage?: string
  ) {
    try {
      const data = await browser.storage.local.get(['syncHistory']);
      const history: any[] = Array.isArray(data.syncHistory) ? data.syncHistory : [];
      const entry = {
        time: Date.now(),
        mode,
        status: success ? 'success' : 'error',
        added: stats.added,
        updated: stats.updated,
        deleted: stats.deleted,
        error: errorMessage ?? '',
      };
      history.unshift(entry);
      await browser.storage.local.set({
        lastSyncAt: entry.time,
        lastSyncStatus: entry.status,
        lastSyncMode: mode,
        syncHistory: history.slice(0, 100),
      });
    } catch (error) {
      console.error(error);
    }
  }

  async function testConnection(): Promise<{ ok: boolean; error?: string }> {
    try {
      const setting = await Setting.build();
      if (!setting.githubToken) {
        return { ok: false, error: 'tokenRequired' };
      }
      if (!setting.gistID) {
        return { ok: false, error: 'gistIdRequired' };
      }
      await BookmarkService.get();
      return { ok: true };
    } catch (error: any) {
      return { ok: false, error: error?.message ?? String(error) };
    }
  }

  async function getGistRevisions(): Promise<{ ok: boolean; revisions?: { version: string; committedAt: string }[]; error?: string }> {
    try {
      const setting = await Setting.build();
      if (!setting.githubToken) return { ok: false, error: 'tokenRequired' };
      if (!setting.gistID) return { ok: false, error: 'gistIdRequired' };
      const commits = await BookmarkService.getCommits();
      const revisions = (Array.isArray(commits) ? commits : [])
        .filter(item => item && item.version)
        .map(item => ({
          version: String(item.version),
          committedAt: String(item.committed_at ?? ''),
        }))
        .sort((a, b) => Date.parse(b.committedAt) - Date.parse(a.committedAt));
      return { ok: true, revisions };
    } catch (error: any) {
      return { ok: false, error: error?.message ?? String(error) };
    }
  }

  async function restoreRevision(version: string): Promise<{ ok: boolean; error?: string }> {
    if (!version) return { ok: false, error: 'Invalid version' };
    try {
      const setting = await Setting.build();
      if (setting.githubToken == '') throw new Error("Gist Token Not Found");
      if (setting.gistID == '') throw new Error("Gist ID Not Found");
      if (setting.gistFileName == '') throw new Error("Gist File Not Found");

      const localTree = await getBookmarks();
      const browserType = curBrowserType;
      const currentRemoteRaw = await BookmarkService.get();
      const currentRemote = currentRemoteRaw ? JSON.parse(currentRemoteRaw) as SyncDataInfo : null;
      const targetRaw = await BookmarkService.getRevision(version);
      if (!targetRaw) throw new Error('Revision Not Found');
      const targetData = JSON.parse(targetRaw) as SyncDataInfo;
      if (!targetData.bookmarks || targetData.bookmarks.length === 0) throw new Error('Invalid Backup Data');

      const { syncdata, stats } = await withSyncState(async (state) => {
        const now = Date.now();

        if (isLegacyRemote(targetData)) {
          const localFlat = flattenLocalTree(localTree, state, browserType);
          const remoteFlat = flattenRemoteTree(currentRemote?.bookmarks, browserType);
          const oldIds = new Set<string>([...localFlat.nodes.keys(), ...remoteFlat.nodes.keys()]);
          const tombstones = pruneTombstones([
            ...state.tombstones,
            ...(currentRemote?.deleted ?? []),
            ...[...oldIds].map(syncId => ({ syncId, deletedAt: now, device: state.deviceId })),
          ], now);
          state.tombstones = tombstones;
          state.syncIdMap = {};
          state.syncMeta = {};
          state.bootstrapped = false;
          await removeLocalBookmarkNodes();
          await createBookmarkTree(targetData.bookmarks, state);
          state.bootstrapped = true;
          const freshTree = await getBookmarks();
          const freshFlat = flattenLocalTree(freshTree, state, browserType);
          const merged = mergeTrees(freshFlat, emptyFlattenedTree(), state.tombstones, [], state.deviceId);
          state.tombstones = merged.tombstones;
          return {
            syncdata: buildSyncData(merged, state, browserType, browser.runtime.getManifest().version),
            stats: { added: merged.nodes.size, updated: 0, deleted: oldIds.size },
          };
        }

        const localFlat = flattenLocalTree(localTree, state, browserType);
        const remoteFlat = flattenRemoteTree(currentRemote?.bookmarks, browserType);
        const targetFlat = flattenRemoteTree(targetData.bookmarks, browserType);
        if (targetFlat.nodes.size === 0) throw new Error('Invalid Backup Data');

        for (const node of targetFlat.nodes.values()) {
          node.updatedAt = now;
        }

        const tombMap = new Map<string, Tombstone>();
        for (const item of [...state.tombstones, ...(currentRemote?.deleted ?? [])]) {
          if (!item || !item.syncId) continue;
          if (targetFlat.nodes.has(item.syncId)) continue;
          const prev = tombMap.get(item.syncId);
          if (!prev || (item.deletedAt || 0) > (prev.deletedAt || 0)) {
            tombMap.set(item.syncId, { syncId: item.syncId, deletedAt: item.deletedAt || now, device: item.device });
          }
        }
        const removedIds = new Set<string>();
        for (const id of localFlat.nodes.keys()) {
          if (!targetFlat.nodes.has(id)) removedIds.add(id);
        }
        for (const id of remoteFlat.nodes.keys()) {
          if (!targetFlat.nodes.has(id)) removedIds.add(id);
        }
        for (const id of removedIds) {
          tombMap.set(id, { syncId: id, deletedAt: now, device: state.deviceId });
        }
        state.tombstones = pruneTombstones([...tombMap.values()], now);

        const merged = mergeTrees(targetFlat, emptyFlattenedTree(), state.tombstones, [], state.deviceId);
        const stats = computeMergeStats(localFlat, merged);
        await applyMergedToLocal(merged, localFlat, state, browserType);
        state.bootstrapped = true;
        return {
          syncdata: buildSyncData(merged, state, browserType, browser.runtime.getManifest().version),
          stats,
        };
      });

      await BookmarkService.update({
        files: {
          [setting.gistFileName]: {
            content: JSON.stringify(syncdata)
          }
        },
        description: setting.gistFileName
      });
      const count = getBookmarkCount(syncdata.bookmarks);
      await browser.storage.local.set({ remoteCount: count });
      await recordSyncResult('restore', true, stats);
      return { ok: true };
    } catch (error: any) {
      console.error(error);
      await recordSyncResult('restore', false, { added: 0, updated: 0, deleted: 0 }, error?.message ?? String(error));
      return { ok: false, error: error?.message ?? String(error) };
    }
  }

  async function importBookmarks(data: any): Promise<boolean> {
    try {
      if (!Array.isArray(data)) return false;
      const tree = await getBookmarks();
      const ids: string[] = [];
      tree[0]?.children?.forEach(child => collectBookmarkIds(child, ids));
      await removeLocalBookmarkNodes();
      await recordTombstonesForIds(ids);
      await withSyncState(async (state) => {
        state.bootstrapped = true;
        await createBookmarkTree(data as BookmarkInfo[], state);
      });
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  async function removeAllBookmarks() {
    try {
      const tree = await getBookmarks();
      const ids: string[] = [];
      tree[0]?.children?.forEach(child => collectBookmarkIds(child, ids));
      const cleared = await clearBookmarkTree();
      if (cleared) {
        await recordTombstonesForIds(ids);
      }
    } catch (error) {
      console.error(error);
    }
  }

  async function getBookmarks() {
    let bookmarkTree: BookmarkInfo[] = await browser.bookmarks.getTree();
    if (bookmarkTree && bookmarkTree[0].id === "root________") {
      curBrowserType = BrowserType.FIREFOX;
    }
    else {
      curBrowserType = BrowserType.CHROME;
    }
    return bookmarkTree;
  }

  async function removeLocalBookmarkNodes() {
    let bookmarks = await getBookmarks();
    let tempNodes: BookmarkInfo[] = [];
    bookmarks[0].children?.forEach(c => {
      c.children?.forEach(d => {
        tempNodes.push(d)
      })
    });
    if (tempNodes.length > 0) {
      for (let node of tempNodes) {
        if (node.id) {
          await browser.bookmarks.removeTree(node.id)
        }
      }
    }
  }

  async function clearBookmarkTree(): Promise<boolean> {
    try {
      let setting = await Setting.build()
      if (setting.githubToken == '') {
        throw new Error("Gist Token Not Found");
      }
      if (setting.gistID == '') {
        throw new Error("Gist ID Not Found");
      }
      if (setting.gistFileName == '') {
        throw new Error("Gist File Not Found");
      }
      await removeLocalBookmarkNodes();
      if (curOperType === OperType.REMOVE && setting.enableNotify) {
        await browser.notifications.create({
          type: "basic",
          iconUrl: iconLogo,
          title: browser.i18n.getMessage('removeAllBookmarks'),
          message: browser.i18n.getMessage('success')
        });
      }
      return true;
    }
    catch (error: any) {
      console.error(error);
      await browser.notifications.create({
        type: "basic",
        iconUrl: iconLogo,
        title: browser.i18n.getMessage('removeAllBookmarks'),
        message: `${browser.i18n.getMessage('error')}：${error.message}`
      });
      return false;
    }
  }

  async function createBookmarkTree(bookmarkList: BookmarkInfo[] | undefined, state?: LocalSyncState) {
    if (bookmarkList == null) {
      return;
    }
    for (let i = 0; i < bookmarkList.length; i++) {
      let node = bookmarkList[i];
      if (node.title == RootBookmarksType.MenuFolder
        || node.title == RootBookmarksType.MobileFolder
        || node.title == RootBookmarksType.ToolbarFolder
        || node.title == RootBookmarksType.UnfiledFolder) {
        if (curBrowserType == BrowserType.FIREFOX) {
          switch (node.title) {
            case RootBookmarksType.MenuFolder:
              node.children?.forEach(c => c.parentId = "menu________");
              break;
            case RootBookmarksType.MobileFolder:
              node.children?.forEach(c => c.parentId = "mobile______");
              break;
            case RootBookmarksType.ToolbarFolder:
              node.children?.forEach(c => c.parentId = "toolbar_____");
              break;
            case RootBookmarksType.UnfiledFolder:
              node.children?.forEach(c => c.parentId = "unfiled_____");
              break;
            default:
              node.children?.forEach(c => c.parentId = "unfiled_____");
              break;
          }
        } else {
          switch (node.title) {
            case RootBookmarksType.MobileFolder:
              node.children?.forEach(c => c.parentId = "3");
              break;
            case RootBookmarksType.ToolbarFolder:
              node.children?.forEach(c => c.parentId = "1");
              break;
            case RootBookmarksType.UnfiledFolder:
            case RootBookmarksType.MenuFolder:
              node.children?.forEach(c => c.parentId = "2");
              break;
            default:
              node.children?.forEach(c => c.parentId = "2");
              break;
          }
        }
        await createBookmarkTree(node.children, state);
        continue;
      }

      let res: Bookmarks.BookmarkTreeNode = { id: '', title: '' };
      try {
        /* 处理firefox中创建 chrome://chrome-urls/ 格式的书签会报错的问题 */
        res = await browser.bookmarks.create({
          parentId: node.parentId,
          title: node.title,
          url: node.url
        });
      } catch (err) {
        console.error(res, err);
      }
      if (res.id && state) {
        assignNewSyncId(state, res.id, Date.now());
      }
      if (res.id && node.children && node.children.length > 0) {
        node.children.forEach(c => c.parentId = res.id);
        await createBookmarkTree(node.children, state);
      }
    }
  }

  function getBookmarkCount(bookmarkList: BookmarkInfo[] | undefined) {
    let count = 0;
    if (bookmarkList) {
      bookmarkList.forEach(c => {
        if (c.url) {
          count = count + 1;
        }
        else {
          count = count + getBookmarkCount(c.children);
        }
      });
    }
    return count;
  }

  async function refreshLocalCount() {
    let bookmarkList = await getBookmarks();
    const count = getBookmarkCount(bookmarkList);
    await browser.storage.local.set({ localCount: count });
  }

  ///暂时不启用自动备份
  /*
  async function backupToLocalStorage(bookmarks: BookmarkInfo[]) {
      try {
          let syncdata = new SyncDataInfo();
          syncdata.version = browser.runtime.getManifest().version;
          syncdata.createDate = Date.now();
          syncdata.bookmarks = formatBookmarks(bookmarks);
          syncdata.browser = navigator.userAgent;
          const keyname = 'BookmarkHub_backup_' + Date.now().toString();
          await browser.storage.local.set({ [keyname]: JSON.stringify(syncdata) });
      }
      catch (error:any) {
          console.error(error)
      }
  }
  */

});
