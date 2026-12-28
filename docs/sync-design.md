# BookmarkHub 增量同步设计说明

本文档描述当前版本的书签同步逻辑：基于稳定 `syncId`、删除墓碑（Tombstone）和增量应用的双向合并同步。

## 1. 解决的问题

旧版同步只有“整棵树覆盖”：

- 上传：把本地整棵书签树写入 Gist，不读取远端差异。
- 下载：先清空本地所有书签，再按远端数据重建。
- 上传前会清掉 `dateAdded`、`id` 等字段，无法判断书签来源。
- 没有删除记录，无法区分“A 新增了收藏”还是“B 删除了收藏”。

现在改为：每次同步先合并本地与远端，再分别应用到本地和写回 Gist。上传和下载都执行双向合并。

## 2. 数据模型

定义在 `src/utils/models.ts`：

### BookmarkInfo

在原有书签字段基础上增加：

```ts
syncId?: string      // 跨设备稳定的书签身份
updatedAt?: number   // 该节点最后一次修改时间（毫秒时间戳）
```

上传到 Gist 的节点只保留业务字段：`title`、`url`、`children`、`syncId`、`updatedAt`，不保存浏览器自己的 `id`、`parentId`、`index` 等。

### Tombstone

删除墓碑：

```ts
class Tombstone {
  syncId: string    // 被删除节点的 syncId
  deletedAt: number // 删除时间
  device?: string   // 执行删除的设备 ID
}
```

### SyncDataInfo

Gist 中保存的同步文件结构：

```ts
class SyncDataInfo {
  browser: string
  version: string
  createDate: number
  bookmarks?: BookmarkInfo[]   // 书签树，根节点为 ToolbarFolder/UnfiledFolder/MobileFolder 等
  deleted?: Tombstone[]        // 删除墓碑列表
  deviceId?: string
}
```

## 3. 本地持久化状态

保存在 `browser.storage.local`，由 `src/utils/bookmarkSync.ts` 管理：

| Key | 类型 | 说明 |
| --- | --- | --- |
| `syncDeviceId` | `string` | 当前设备唯一 ID |
| `syncIdMap` | `Record<browserId, syncId>` | 浏览器书签 ID 到同步 `syncId` 的映射 |
| `syncMeta` | `Record<syncId, updatedAt>` | 每个 `syncId` 的最后修改时间 |
| `syncTombstones` | `Tombstone[]` | 本地待同步/已同步的墓碑 |
| `syncBootstrapped` | `boolean` | 是否已完成首次同步初始化 |

所有状态读写都通过 `withSyncState()` 串行执行，避免事件监听器和同步流程同时修改状态造成覆盖。

## 4. 核心流程

主要入口在 `src/entrypoints/background.ts` 的 `syncBookmarks(mode)`，核心算法在 `src/utils/bookmarkSync.ts`。

### 4.1 上传 / 下载统一流程

`upload` 和 `download` 都会执行：

1. 校验 Gist Token、Gist ID、文件名。
2. 读取本地书签树，识别浏览器类型（Chrome / Firefox）。
3. 读取 Gist 远端同步文件并解析 JSON。
4. 下载模式下，如果远端不存在或为空，按原行为提示错误并返回。
5. 在 `withSyncState()` 中执行合并：
   - 旧格式远端走兼容分支。
   - 普通情况：展开本地树、展开远端树。
   - 首次同步且未初始化时，尝试继承远端 `syncId`。
   - 合并本地、远端、双方墓碑。
   - 将合并结果增量应用到本地浏览器书签。
   - 生成新的远端同步数据。
6. 将合并结果 `PATCH` 写回 Gist。
7. 更新远端书签数量并发送通知。

因此无论点“上传”还是“下载”，结果都是：本地与远端取并集并传播删除，不会因为单向覆盖而丢失另一端的改动。

### 4.2 展开书签树

`flattenLocalTree()` / `flattenRemoteTree()` 把树形结构展开为：

```ts
interface FlatNode {
  syncId: string
  parentSyncId: string | null
  rootType: RootBookmarksType
  title: string
  url?: string
  isFolder: boolean
  updatedAt: number
  children: string[]      // 有序子节点 syncId
  browserId?: string      // 仅本地节点有
  depth: number
}
```

本地节点在展开时如果还没有 `syncId`，会分配一个新的 UUID 并写入 `syncIdMap` / `syncMeta`。

根目录分类：

- Firefox：`MenuFolder`、`ToolbarFolder`、`UnfiledFolder`、`MobileFolder`
- Chrome / Edge：`ToolbarFolder`、`UnfiledFolder`、`MobileFolder`

非 Firefox 浏览器会把 `MenuFolder` 归一化为 `UnfiledFolder`，因为 Chrome 没有独立的书签菜单根目录。

## 5. 合并规则

`mergeTrees()` 负责合并本地树、远端树、本地墓碑和远端墓碑。

### 5.1 墓碑优先

- 同一个 `syncId` 同时存在墓碑和存活节点时，**删除胜出**。
- 如果被删除的是文件夹，会级联删除其所有后代节点，并为后代补上墓碑，保证其他设备也能正确删除。
- 墓碑合并时同一个 `syncId` 取 `deletedAt` 更新的记录。

### 5.2 节点取舍

对每个不在墓碑中的 `syncId`：

| 本地 | 远端 | 结果 |
| --- | --- | --- |
| 有 | 无 | 本地新增，保留并上传 |
| 无 | 有 | 远端新增，拉取到本地 |
| 有 | 有 | 比较 `updatedAt`，较新的一方内容生效；时间相同则远端优先 |

节点内容冲突（标题、URL、父节点）按 `updatedAt` 取较新者。父节点失效或出现循环引用时，节点会被提升到对应根目录。

### 5.3 顺序合并

同一父节点下的子节点顺序：

1. 先保留本地顺序中仍然存活的节点；
2. 再追加远端顺序中新增的节点；
3. 最后追加剩余节点。

### 5.4 根目录合并

各根目录分别合并：

- 本地该根目录下的存活节点
- 远端该根目录下的存活节点
- 其余归属该根目录的节点

## 6. 删除与墓碑

### 6.1 何时记录墓碑

- `browser.bookmarks.onRemoved`：本地删除单个书签或文件夹时，记录被删节点及其子树中已映射节点的墓碑。
- “清空全部书签”（`removeAll`）：清空成功后，为清空前所有已映射的本地节点记录墓碑。
- 同步过程中应用远端删除时，不会重复记录新墓碑（由 `curOperType` 抑制事件监听）。

### 6.2 墓碑保留策略

- 默认保留 **30 天**（`TOMBSTONE_TTL`）。
- 最多保留 **1000 条**（`MAX_TOMBSTONES`），按 `deletedAt` 倒序截断。
- 同一个 URL 删除后重新添加会生成新的 `syncId`，不会与旧墓碑冲突。

### 6.3 事件监听

`background.ts` 中的监听器：

- `onCreated`：为新书签分配 `syncId` 和初始 `updatedAt`，刷新角标。
- `onChanged` / `onMoved`：更新对应 `syncId` 的 `updatedAt`，刷新角标。
- `onRemoved`：记录墓碑，删除本地映射，刷新角标和数量。
- `onCreated` / `onRemoved`：更新本地书签数量。

同步执行期间 `curOperType` 不为 `NONE`，这些监听器不会把同步自身产生的浏览器事件误记为本地修改或删除。

## 7. 增量应用到本地

`applyMergedToLocal()` 不再清空重建，而是按 `syncId` 对比本地与合并结果：

1. **删除**：本地存在但合并结果中不存在的节点，按深度从深到浅调用 `bookmarks.remove()`，并清理 `syncIdMap` / `syncMeta`。
2. **创建**：合并结果中存在但本地没有的节点，按父节点优先（深度从浅到深）调用 `bookmarks.create()`，写入新的浏览器 ID 映射。
3. **更新**：已有节点标题或 URL 变化时调用 `bookmarks.update()`。
4. **移动与排序**：按合并后的顺序，对每个根目录和文件夹调用 `bookmarks.move()` 调整父节点和索引。
5. **清理**：删除已经失效的浏览器 ID 映射和不再使用的 `syncMeta` 条目。

这样浏览器书签 ID 和本地映射在增量同步中保持稳定，不会每次下载都全部失效。

## 8. 兼容与迁移

### 8.1 旧格式远端数据

`isLegacyRemote()` 检查远端非根节点是否存在缺失 `syncId` 的情况。

- **上传遇到旧格式远端**：忽略旧远端结构，用本地书签树生成新格式数据并覆盖远端。
- **下载遇到旧格式远端**：沿用旧版行为，清空本地后按远端重建，并为新创建的节点分配新的 `syncId`；随后把结果以新格式写回远端。
- 建议升级后先在一台数据最全的设备上执行一次上传，完成远端格式迁移。

### 8.2 新设备首次同步

如果本地已经有书签、远端是新格式，但本地 `syncBootstrapped` 为 `false`：

- `bootstrapLocalMatching()` 按同级节点结构匹配：
  - 文件夹按标题匹配；
  - 书签按 URL 匹配；
- 匹配成功则继承远端的 `syncId` 和 `updatedAt`，避免把相同书签当成新增导致重复。
- 未匹配的本地节点保留新分配的 `syncId`，作为本地新增上传。
- 未匹配的远端节点会作为远端新增拉取到本地。
- 完成后设置 `syncBootstrapped = true`，后续同步不再执行结构匹配。

## 9. 并发与一致性

- 同一设备内：`withSyncState()` 串行化状态修改；`background.ts` 中通过 `curOperType` 拒绝同步进行中的重复上传/下载操作。
- 跨设备：Gist 是单文件存储，没有原子 CAS。两台设备同时上传仍可能发生后写覆盖前写，建议错开同步时间。
- 旧版本扩展与新版本不要混用：旧版本上传会覆盖掉新格式中的 `syncId` 和墓碑。

## 10. 已知限制

- 墓碑只保留 30 天：某设备超过 30 天未同步，期间被删除的书签可能被它当作远端新增重新拉回。
- 设备时钟偏差会影响 `updatedAt` 冲突判断和墓碑过期时间。
- 首次结构匹配是启发式匹配：同名文件夹或重复 URL 可能匹配到非预期节点。
- 某些浏览器不允许创建的 URL（例如 Firefox 的 `chrome://` 书签）创建失败时，该节点会保留在远端合并结果中，后续同步继续重试。

## 11. 自动同步

设置页提供以下选项（`src/utils/optionsStorage.ts`）：

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `autoSync` | `false` | 是否启用自动同步 |
| `autoSyncInterval` | `180` | 定时同步间隔（分钟，最小 1，默认 3 小时） |
| `syncOnChange` | `true` | 本地书签变更后是否自动同步 |

实现位于 `src/entrypoints/background.ts`：

- 通过 `browser.alarms` 创建周期任务 `bookmarkhub-auto-sync`；`autoSync` 关闭或间隔变化时在扩展启动、安装、设置变更时重新配置。
- 本地书签 `onCreated` / `onChanged` / `onMoved` / `onRemoved` 触发后，若开启 `autoSync` 且 `syncOnChange`，延迟 5 秒执行一次同步（多次变更合并为一次）。
- 自动同步复用 `syncBookmarks('auto')` 的双向合并流程；与手动操作共用 `curOperType` 互斥，进行中不会重复触发。
- 自动同步成功时不弹通知，失败时仍通知；完成后清除角标并刷新本地数量。

## 12. 时光机

基于 Gist 的历史版本（revision）实现书签回滚：

- `BookmarkService.getCommits()` 读取 `GET /gists/{id}/commits` 获取历史版本列表（时间倒序）。
- `BookmarkService.getRevision(version)` 读取指定版本的文件内容。
- 设置页“时光机”页面展示历史版本，可选择任意非当前版本恢复。
- 恢复流程（`background.ts` 的 `restoreRevision`）：
  1. 解析目标版本的书签树，将节点 `updatedAt` 设为当前时间，确保覆盖其他设备的较新修改。
  2. 为当前本地/远端存在但目标版本中不存在的节点生成删除墓碑，并过滤掉目标版本中仍存活节点的旧墓碑。
  3. 通过 `applyMergedToLocal()` 将本地书签树调整为目标版本。
  4. 将恢复后的数据 `PATCH` 回 Gist，生成新的历史版本；其他设备下次同步时会按墓碑删除多余书签并更新到恢复后的内容。
- 旧格式（无 `syncId`）历史版本走清空重建分支，并为旧节点补墓碑。

## 13. 代码位置

- `src/utils/bookmarkSync.ts`：同步状态、展开、合并、墓碑、增量应用、远端数据构建。
- `src/entrypoints/background.ts`：上传/下载/自动同步入口、Gist 读写、浏览器事件监听、清空全部。
- `src/utils/models.ts`：`BookmarkInfo`、`Tombstone`、`SyncDataInfo` 数据模型。
