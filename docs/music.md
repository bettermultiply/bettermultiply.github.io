# 音乐收藏馆

入口：`/music`。这是独立于音乐平台的静态收藏档案，不存储音频，不提供站内播放。

## 首次启用

1. 将代码合并到仓库 `main` 分支（本地实现不会自行提交或推送）。
2. 仓库 Settings → General → Features 中启用 Issues。
3. Settings → Actions → General 中允许工作流运行；音乐工作流需要 `contents: write`、`issues: write` 和 `actions: write`。组织策略或分支保护可能阻止机器人直接更新 `main`，此时可在本地导入后通过 PR 更新数据。
4. Settings → Pages → Source 选择 **GitHub Actions**。`pages.yaml` 是唯一自动部署；`deploy.yml` 仅保留为手动备用，不要同时运行两者。
5. 用仓库拥有者账号打开 `/music/manage`，在控制台导入第一个公开链接，按页面提示提交生成的 GitHub 请求。

无需额外 Token、Cookie、自建 API 或域名。Spotify 导入例外：需要可选的 `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`；YouTube 可选配置 `YOUTUBE_API_KEY` 获取完整视频资料。两者都只用于读取公开目录数据，不配置时其他平台仍可正常使用。`GITHUB_TOKEN` 仅在 Actions 内使用，不进入网页。只有仓库拥有者创建的 `[Music]` Issue 可以写入，其他人的请求不会执行。若 fork 到其他仓库，修改 `src/lib/music/config.ts` 中的仓库地址。

页面只展示 `src/content/music-*` 中的正式收藏。空库显示空状态，不注入演示数据。

## 可视化控制台

`/music/manage` 是电脑和手机共用的收藏控制台。它读取构建时生成的公开快照 `/music/library.json`，不要求站内登录，也不保存任何 Token。用 `bun run dev` 打开时页面会显示 **LOCAL WRITE**，保存直接写入本地 `src/content/music-*`；部署后的静态页面没有写权限，仍生成 GitHub 请求。

- **歌单**：点“新建歌单”进入编排器；已有歌单点卡片进入编辑。当前曲序和可搜索的曲目库并排显示，手机上自动上下排列。可上移、下移、移出，或把已有歌曲/视频加入。封面可以手动填写图片地址，也可以展开“从歌曲封面选择”，从当前歌单或曲库中已有封面的歌曲里直接选择。保存时一次提交歌单名称、说明、标签、封面和完整曲序。
- **曲目**：搜索曲目、音乐人或标签；勾选多首后可批量加入歌单，或批量补充一位音乐人。点“编辑”可修改名称、备注、标签、封面墙状态、音乐人关联和平台入口。
- **音乐人**：从网易云/QQ 音乐歌手链接、Bilibili 空间、Apple Music 音乐人或 YouTube 频道链接导入，也可以手动填写名称、别名、说明和标签。音乐人列表里点“编辑资料”可以修改照片、名称、别名和说明。导入歌曲时平台返回的音乐人会自动建立并关联；Bilibili 与 YouTube 投稿者仍不会自动成为音乐人。
- **导入**：歌曲/视频支持一次粘贴多条链接，并选择“只收藏”“加入已有歌单”或“新建歌单”；音乐人、专辑、歌单使用单链接导入。

封面字段接受 HTTPS 图片地址，或 `public/music/` 下的 `/music/...` 本地路径；当前不是从浏览器上传二进制文件。远程图片可能失效，长期保存可将有权使用的图片放到本地。“从歌曲封面选择”只是复用曲目已有的封面地址，不会生成或裁切新图片。

### 保存流程

部署后的控制台不会直接写仓库。点击“生成请求”后，页面会生成一个打开 GitHub `音乐控制台请求` 表单的链接，并预填本次操作的 JSON。再点“打开 GitHub 提交”，用仓库拥有者账号点击一次 **Submit new issue**，Actions 才会校验、写入并发布。这样仍然不需要 Token，但比手工填写曲序、ID 和 JSON 简单得多。

本地开发模式则相反：`bun run dev` 下的保存会直接写入 `src/content/music-*`，不会创建 Issue，也不会自动提交。写入后请检查 `git diff`，运行 `bun run music:validate`，再自行提交。

- 请求较长、无法安全放进链接时，页面会提示复制 JSON；打开表单后粘贴到“控制请求”再提交。
- 请求失败时 Actions 会在 Issue 中说明原因，不会写入残缺数据。修正后可在 **Update music collection** 工作流中填写原 Issue 编号重试。
- 网页数据来自最近一次成功构建；提交后需要等待 Pages 发布完成，刷新页面才能看到新数据。
- Issue 和仓库数据都是公开的，不要提交私人笔记、账号 Cookie 或令牌。

页面底部的“高级维护表单”和“导入平台链接”仍然保留，控制台无法使用 JavaScript 时可继续使用。

### 本地直接维护

```sh
bun run dev
# 打开终端显示的本地地址，通常为 http://localhost:4321/music/manage
```

本地模式使用同一个校验器和导入器，但不经过 GitHub：

- 保存会直接写入 `src/content/music-*`，页面顶部显示 **LOCAL WRITE**。
- 写文件会触发 Vite 刷新；已保存的数据不会丢，刷新后继续编辑即可。
- 这个写入接口只在 `astro dev` 中存在，不会进入生产构建；默认只监听本机，不要把开发服务器暴露到不可信网络。
- 本地写入后仍需自己 `git diff`、`bun run music:validate`、提交和推送。
- 大批量或脚本化维护仍可使用 `bun run music:add --request request.json`；所有原子操作都走同一套逻辑。

### 高级表单字段

- **条目标识**：`类型:ID`，可在真实条目详情页底部复制。`create-playlist` 和 `create-artist` 不需要目标。
- **曲目 ID**：不带 `track:` 前缀。`update-playlist` 会按填写的顺序替换完整曲序；填 `!clear` 清空歌单。`assign-artists` 会为这些曲目追加音乐人，不覆盖已有关系。
- **名称/说明/备注/标签/封面**：留空保持不变；说明、备注、标签和封面填 `!clear` 清空。
- **封面墙**：控制条目是否出现在收藏墙，不删除资料。隐藏曲目仍可能出现在已有歌单和专辑中；音乐人页只列出主动收藏的相关曲目。
- **音乐人 ID / 别名**：音乐人须先导入或手动创建。`assign-artists` 与编辑曲目都使用“音乐人 ID”；`!clear` 清空关联。别名仅用于音乐人。
- **平台链接 JSON**：例如 `{"spotify":"https://open.spotify.com/track/…","qq":null}`。仅修改指定平台，`null` 删除该入口；不会自动猜测其他平台的匹配结果。

## 独立快照规则

### 批量链接与正式导入

导入 Issue 的“平台链接”可换行粘贴多个歌曲/视频链接，自动使用 `import-batch` 操作。填写“名称”会创建博客歌单并按链接顺序加入；填写“目标歌单 ID”则加入已有歌单。相同 Issue 重试不重复创建歌单或曲目。一次最多 50 条，任何一条失败，整批不保存。单个歌曲/视频也可在 JSON 请求中显式使用 `import-batch`。

本地使用同一套导入处理器，不手工填写标题、时长、封面和 UP 主。已保存的正式请求可重复运行：

```sh
bun run music:add --request scripts/music/requests/bialystocks.json --request-id collection-bialystocks
bun run music:add --request scripts/music/requests/wumi.json --request-id collection-wumi-merry
```

请求文件只保存链接、歌单名称及个人说明。命令自动读取平台元数据，全部成功后写入 `src/content/music-*`。新的一组收藏应使用新的请求文件和稳定的 `--request-id`；重试同一请求则保留原 ID，避免重复创建歌单。加上 `--dry-run` 可先检查结果而不保存。网页构建只读取落库快照，不重新请求平台。

**脚本化不等于保证平台永远可用**：单视频接口实测可读，但空间投稿列表已遇到 412 / -352，未实现从 UP 空间批量抓取；登录、风控或接口变更仍会明确失败，不绕过校验。

### QQ 音乐与 Bilibili

- QQ 音乐支持带 MID 的歌曲、专辑和歌手完整链接，以及数字 ID 歌单链接、部分手机分享页与白名单短链。无法展开的分享链接请在浏览器打开后复制完整链接。
- QQ 歌单与专辑必须返回完整且无重复的曲目列表，否则整次导入失败，不静默截断。大歌单可能因平台分页或权限限制无法一次读取；不绕过登录限制。
- Bilibili 支持 `/video/BV…`、`/video/av…`、`b23.tv` 短链，以及 `space.bilibili.com/UID` 空间链接。视频只导入 `p` 指定的分 P，缺省第一 P；超出范围明确报错，不回退到别的分 P。
- `space.bilibili.com/UID` 会读取公开的 UP 主资料，保存为音乐人：名称、头像、签名和认证信息。默认加入收藏墙，可在控制台或表单里改为隐藏。只读空间公开资料，不抓取空间投稿列表。空间链接请单独提交，批量模式只支持歌曲或视频。
- 视频仍放在曲目集合，可单独收藏、进入封面墙并与歌曲混排。保留 BV、CID、分 P 标题、原视频标题、UP 主和封面。不下载音视频，不嵌入播放器。
- 视频导入不会仅因为投稿者是 UP 主就自动创建音乐人。若该 UP 主已经通过空间链接导入为音乐人，后续导入其视频会自动关联；否则可在控制台的曲目编辑或批量关联里补上。
- 视频可通过“关联曲目 ID”指向已有歌曲，详情页双向展示；独立视频版本不合并、不删除。填 `!clear` 解除关联。
- 同一 BV 与 CID 复用同一个视频记录，av/BV 链接也会归一。不同分 P 是独立记录。平台若移除该分 P，旧记录仍保留，但再次导入会失败。
- 不按名称自动合并网易云、QQ 音乐或视频版本。QQ MID 和 BV 的大小写在来源信息中原样保留，内部文件 ID 使用哈希避免大小写碰撞。
- 平台链接 JSON 新增 `bilibili` 键；若只想给现有歌曲加一个视频跳转入口，也可直接编辑该字段，而不创建独立视频。
- 所有平台导入都只在维护时请求公开元数据，普通构建不访问平台 API。需要登录、被风控、下架或接口变化均可能导致失败。

```sh
bun run music:add 'https://y.qq.com/n/ryqq/songDetail/歌曲MID' --dry-run
bun run music:add 'https://www.bilibili.com/video/BV号/?p=2' --dry-run
bun run music:add 'https://space.bilibili.com/617459493' --dry-run
```

JSON 导入视频并关联现有歌曲：

```json
{
  "operation": "import",
  "url": "https://www.bilibili.com/video/BV号/?p=2",
  "relatedTrackId": "已有歌曲ID",
  "targetPlaylist": "已有博客歌单ID"
}
```

### Spotify

- 支持 `open.spotify.com` 的歌曲、专辑、音乐人链接，包括 `intl-xx`、`embed/` 路径和 `spotify.link` 短链。
- **2026 年起的新限制**：Development Mode App 的所有者必须有 **Spotify Premium**；新 App 默认只有 1 个 Client ID（2026 年 7 月起官方上限提高到 25，以控制台为准），最多 5 个授权用户。
- **公开歌单的曲目列表**：新 Dev Mode App 只返回“自己拥有或协作”的歌单曲目；公开歌单只能读取名称和封面，无法生成曲目快照，导入会明确失败。歌曲、专辑、音乐人不受影响。旧 App（2026-02-11 前创建）的接口范围暂时保留，但同样需要 Premium，且字段已开始向 `items` 迁移。
- 私有歌单和“我喜欢的音乐”需要用户授权（Authorization Code），本项目未实现。
- Spotify Web API 所有请求都需要凭据。先在 [Spotify for Developers](https://developer.spotify.com/dashboard) 创建 App，再配置 **Client ID / Client Secret**：
  - 本地：写在仓库根目录的 `.env`（Bun 会自动读取，该文件已在 `.gitignore` 中），或启动前 `export`；变量名为 `SPOTIFY_CLIENT_ID`、`SPOTIFY_CLIENT_SECRET`。
  - Actions：仓库 Settings → Secrets and variables → Actions 新增同名 Secret；`music.yml` 会把它们注入处理步骤。未配置时 Spotify 链接会明确失败，不影响其他平台。
- 请求过多会返回 `429`，导入器会按 `Retry-After` 重试。
- 只持久化 Spotify ID、链接和必要的展示字段（名称、音乐人、专辑、时长、发行日期、曲序、标签等）。封面保存的是 Spotify CDN 的 HTTPS 地址，**不下载、不转存、不重新托管**。
- 按 Spotify Developer Terms，导入结果定位为“可刷新的外部来源”，不是永久元数据仓库：需要更新时使用“重新导入预览”或 `preview-import`，不要把它当作长期归档或批量导出。来源变化不会自动删除本地收藏。
- 专辑必须返回完整曲目列表（允许翻页）；声明数量与取得数量不一致、或歌单包含本地文件/已下架条目时整次导入失败，不保存残缺快照。单次最多 5000 首。

```sh
# .env 中配置 SPOTIFY_CLIENT_ID 与 SPOTIFY_CLIENT_SECRET 后
bun run music:add 'https://open.spotify.com/track/歌曲ID' --dry-run
bun run music:add 'https://open.spotify.com/album/专辑ID'
# 公开歌单仅适用于仍可读取曲目列表的旧 App
bun run music:add 'https://open.spotify.com/playlist/公开歌单ID'
```

### Apple Music

- 支持 `music.apple.com`（含 `geo.music.apple.com`）的歌曲 `/song/ID`、专辑 `/album/ID`，以及带 `?i=曲目ID` 的专辑链接；自动识别链接里的地区代码。音乐人 `/artist/ID` 可单独导入。
- 使用公开的 iTunes Lookup API，无需 Token、Cookie 或开发者账号。只读取链接所示地区商店的公开资料；未上架、下架或地区不符会明确失败。
- 单曲保存名称、音乐人、专辑、时长、曲序、发行日期和封面。通过单曲链接首次遇到专辑时，专辑先标记为不完整；之后导入整张专辑会按来源顺序补全。
- 专辑一次最多读取 200 首；平台声明的曲目数与实际取得数不一致时整次失败，不保存残缺快照。
- Apple Music 公开 API 不提供歌单曲目列表，歌单链接会直接报错；请改用单曲、专辑或音乐人链接。
- 封面使用 `mzstatic.com` CDN 的 1000×1000 地址，只保存 URL，不下载、不转存。不按名称自动合并 Apple Music 与其他平台的同一首歌。

```sh
bun run music:add 'https://music.apple.com/us/song/歌曲ID' --dry-run
bun run music:add 'https://music.apple.com/us/album/专辑ID?i=曲目ID'
bun run music:add 'https://music.apple.com/us/artist/音乐人ID'
```

### YouTube

- 支持 `youtube.com/watch?v=…`、`youtu.be/…`、`/shorts/`、`/embed/`、`/live/` 和 `music.youtube.com` 的单个视频链接。
- 默认无需凭据：通过公开 oEmbed 读取标题、频道名和缩略图。此时没有时长与简介，条目标记为“资料待补充”。
- 可选配置 `YOUTUBE_API_KEY`：在 Google Cloud 启用 **YouTube Data API v3** 并创建 API Key，写入本地 `.env` 或仓库 Secrets。配置后会读取标题、频道、简介、发布时间和时长，配额消耗为每次查询 1 单位。
- YouTube 视频保存为独立视频条目，不自动把频道创建成音乐人。可用“关联曲目 ID”指向已有歌曲，详情页双向展示；Bilibili 与 YouTube 都支持该字段。
- 目前只支持单个视频。频道链接可单独导入为音乐人主页；播放列表和频道投稿列表暂不支持。
- 缩略图只保存 `i.ytimg.com` 的 URL，不下载视频或音频，也不嵌入播放器。

```sh
# 可选：在 .env 中配置 YOUTUBE_API_KEY 后获得时长和完整资料
bun run music:add 'https://www.youtube.com/watch?v=视频ID' --dry-run
bun run music:add 'https://youtu.be/视频ID'
```

JSON 导入 YouTube 视频并关联现有歌曲：

```json
{
  "operation": "import",
  "url": "https://www.youtube.com/watch?v=视频ID",
  "relatedTrackId": "已有歌曲ID",
  "targetPlaylist": "已有博客歌单ID"
}
```

### 通用保护与网易云

- 网易云歌单按导入当时的完整曲序保存。同一首曲目复用一个记录，可出现在多个歌单中。
- 来源改名、删歌、下架不会自动同步或删除本地资料。
- 重复导入已有歌单或完整专辑保留本地编排，包括已经隐藏的条目。要恢复封面墙展示，请使用“加入收藏”，而非重复导入。
- “重新导入预览”只显示增删和新曲序，不写入文件。采纳变化时使用歌单增删、移动操作。专辑完整曲序如需调整，直接编辑仓库 JSON 并校验。
- 自动关联的音乐人和专辑默认不展示在墙上，但保留独立页面；可以使用“加入收藏”主动展示。
- 若取得了完整曲目 ID 列表，但部分曲目未返回元数据，会保留原位置和平台链接并标记“资料待补充”。之后单独导入该曲目即可补全。
- 若来源声明的数量与返回 ID 数量不一致，或接口失败，拒绝导入，不保存残缺快照。私密、登录限定和受风控内容不保证可导入。

## 查看结果与失败重试

Actions 会在 Issue 中回复处理结果、条目标识和发布状态。没有警告的成功请求自动关闭；缺失元数据时保留 Issue。

修改 Issue 本身**不会自动重跑**。修正后，在 Actions → **Update music collection** → Run workflow 的 `issue_number` 中填原 Issue 编号，`request` 留空即可。相同 Issue 新建歌单不会重复创建。

GitHub concurrency 最多保留一个 pending 任务，不是无限队列。请等待前一项完成再提交；短时间提交过多请求时，检查尚未处理的 Issue 并手动重试。

数据更新由机器人提交，随后显式启动 `pages.yaml`（机器人 push 不会自动触发另一个 push 工作流）。若评论提示资料已保存但发布未启动，直接手动运行 **Deploy to Github Pages**，无需重新导入。最终网站更新以 Pages 工作流成功为准。

## 本地命令

```sh
bun install --no-save
bun run dev
bun run test:music
bun run music:validate
bun run check
bun run build
```

现有 `bun.lockb` 与 Bun 1.2.4 的 frozen 校验不一致，因此工作流沿用不更新锁文件的 `--no-save`；尚未实现严格锁定安装。未来升级依赖时，应单独更新和验证锁文件。

先预览，再写入真实收藏：

```sh
bun run music:add 'https://music.163.com/playlist?id=你的歌单ID' --dry-run
bun run music:add 'https://music.163.com/playlist?id=你的歌单ID'
bun run music:add 'https://music.163.com/song?id=曲目ID' --playlist local-playlist-歌单ID
```

维护请求使用 JSON 文件：

```json
{
  "operation": "create-playlist",
  "name": "夜路",
  "tags": ["散步"],
  "note": "留给慢慢走的时刻。"
}
```

```sh
bun scripts/music/cli.ts --request request.json --request-id my-playlist
```

稳定的 `--request-id` 能让新建歌单和手动音乐人重试保持幂等。未指定时每次新建都是不同条目。其他操作包括 `update-playlist`、`create-artist`、`assign-artists`、`edit`、`add-tracks`、`remove-tracks`、`move-track`、`collect`、`uncollect`、`preview-import`；字段定义见 `scripts/music/requests.ts`。`create-playlist` 可带初始 `trackIds`，展示字段还支持 `collected` 与音乐人 `aliases`。也可在 Actions 手动运行时填写同样的 JSON。所有字段内容都是公开数据。

## 数据与限制

四类文件位于 `src/content/music-{artists,tracks,playlists,albums}/`，文件名必须是 `条目ID.json`。共享结构和引用校验位于 `src/lib/music/schema.ts`。普通构建只读仓库数据，不请求平台 API。

封面只接受 HTTPS 图片或 `/music/` 下本地资源。平台远程图片可能失效或限制外链；长期保存可将有权使用的封面放到 `public/music/` 并修改路径。目前导入使用统一默认强调色，可直接修改 JSON 的 `accent`，尚未自动提取封面配色。Spotify、Apple Music 和 YouTube 的封面均只保存 CDN 地址，不下载或重新托管。

当前一次歌单导入最多 5000 首，Apple Music 专辑一次最多读取 200 首。公开接口没有可用性保证；不尝试绕过登录、风控或版权限制。平台链接只表示一个可跳转入口，不承诺地区、会员或下架条件下能播放。iTunes 与 YouTube 的公开接口可能限流或变更，失败时不会写入残缺数据。

自动化测试离线覆盖解析、短链安全、完整性、重复导入保护、占位补全、表单、编辑、完整曲序、批量关联、控制台 JSON、数据读写与 dry-run；GitHub 写入和 Pages 发布仍需在自己的仓库首次运行验证。
