import BookmarkService from '../utils/services'
import { Setting } from '../utils/setting'
import iconLogo from '../assets/icon.png'
import { OperType, BookmarkInfo, SyncDataInfo, RootBookmarksType, BrowserType } from '../utils/models'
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

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local') return;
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
      uploadBookmarks().then(() => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        refreshLocalCount();
        sendResponse(true);
      });
    }
    if (msg.name === 'download') {
      if (curOperType !== OperType.NONE) {
        sendResponse(false);
        return true;
      }
      curOperType = OperType.SYNC
      downloadBookmarks().then(() => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        refreshLocalCount();
        sendResponse(true);
      });

    }
    if (msg.name === 'removeAll') {
      if (curOperType !== OperType.NONE) {
        sendResponse(false);
        return true;
      }
      curOperType = OperType.REMOVE
      removeAllBookmarks().then(() => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        refreshLocalCount();
        sendResponse(true);
      });

    }
    if (msg.name === 'setting') {
      browser.runtime.openOptionsPage().then(() => {
        sendResponse(true);
      });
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

      const syncdata = await withSyncState(async (state) => {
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
            return buildSyncData(merged, state, browserType, browser.runtime.getManifest().version);
          }
          // Old remote format on upload: replace it with the local tree in new format.
          const localFlat = flattenLocalTree(localTree, state, browserType);
          const merged = mergeTrees(localFlat, emptyFlattenedTree(), state.tombstones, [], state.deviceId);
          state.tombstones = merged.tombstones;
          state.bootstrapped = true;
          return buildSyncData(merged, state, browserType, browser.runtime.getManifest().version);
        }

        const wasBootstrapped = state.bootstrapped;
        let localFlat = flattenLocalTree(localTree, state, browserType);
        const remoteFlat = flattenRemoteTree(remoteData?.bookmarks, browserType);
        if (!wasBootstrapped && localFlat.nodes.size > 0 && remoteFlat.nodes.size > 0) {
          localFlat = bootstrapLocalMatching(localFlat, remoteFlat, state);
        }
        const merged = mergeTrees(localFlat, remoteFlat, state.tombstones, remoteData?.deleted ?? [], state.deviceId);
        state.tombstones = merged.tombstones;
        await applyMergedToLocal(merged, localFlat, state, browserType);
        state.bootstrapped = true;
        return buildSyncData(merged, state, browserType, browser.runtime.getManifest().version);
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
      await browser.notifications.create({
        type: "basic",
        iconUrl: iconLogo,
        title: browser.i18n.getMessage(titleKey),
        message: `${browser.i18n.getMessage('error')}：${error.message}`
      });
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
