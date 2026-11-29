# QuantReel Studio — 统一视频流水线架构与严格验收测试方案

## 一、核心架构（四层正交解耦，零破坏兼容旧期）

1. **版本化渲染器注册表（`src/video/engine/sceneRegistry.ts`）**：
   - 每个场景渲染器以 `${kind}@${version}` 双键注册；全部历史 `@1` 渲染器标记 `frozen: true`，禁止原地覆写。
   - 以后做重大版式升级时，仅需新增 `@2` / `@3` 插件注册（如已落地的 `market_chrono_board@2`、`text_summary_board@2`），老期 `episode.json` 自动命中 `@1`，像素级零偏移。
2. **动态风格包系统（`src/video/engine/styles.ts`）**：
   - 基于 W3C Design Tokens (DTCG) 思想，将视觉风格拆为 `tokens`（色板/字体/材质）、`motion`（入场与转场动效语法）、`layout`（平台安全区与密度）三层。
   - 内置 4 套冻结风格包：`obsidian-terminal@1`（纯黑量化终端）、`vox-editorial@1`（暖白财经杂志）、`alert-crimson@1`（突发地缘警报）、`clean-white-card@1`（极简白卡研报），并支持运行时动态注册新风格包。
   - **四级确定性级联覆盖**：`引擎默认 < 剧集 stylePack/styleOverrides < 单镜 stylePack/styleOverrides < 工作台实时预览覆盖`。
3. **冻结归档与防篡改机制（`src/video/engine/freeze.ts` + `scripts/freeze-episode.ts`）**：
   - 剧集定稿后运行 `npm run episode:freeze -- <episodeId>`，自动锁定所有 `rendererVersion`、锁定 `stylePack` 版本，并生成规范化 JSON 的 SHA-256 摘要 `freezeLock`。
   - CLI（`create-episode.ts`）与后端接口（`POST /api/episodes/:id` 返回 `409 Conflict`）双重拦截对冻结剧集的意外覆写；如需基于旧期改版，使用 `--fork` 或 `POST /api/episodes/:id/fork` 安全派生草稿。
4. **多题材节目配方（`src/video/engine/recipes.ts`）**：
   - 内置 `morning-brief-classic`（经典 6 幕盘前）、`morning-brief-v4`（V4 精修纯文字汇总）、`breaking-geopolitics`（地缘/安全专题，如伊朗局势与能源安全）。
   - 支持 `--id`、`--recipe`、`--style`、`--category`、`--tags`，所有题材自包含归档在 `episodes/<id>/` 目录中，绝不互相污染。

---

## 二、七大维度严格验收测试与通过基准

| 维度 | 测试目标 | 严格校验方法 | 基准通过标准（Pass Criteria） |
| :--- | :--- | :--- | :--- |
| **1. 版本隔离与零回归** | 新增 `@2`/`@99` 渲染器绝不影响旧期视频 | 无头 Canvas2D 指令录制代理对历史 4 期剧集进行前后 SHA-256 哈希比对；尝试覆写 `frozen` `@1`；请求未注册 `@777` | 历史 4 期 100% 通过编译与质检；添加 `@99` 后 `@1` 绘制指令哈希 **0% 差异**；覆写 `@1` 抛出 `FROZEN_RENDERER_IMMUTABLE`；缺版本抛出 `SCENE_RENDERER_NOT_FOUND` |
| **2. 冻结防篡改与派生** | 已归档内容永不被静默修改 | 对剧集执行 `freezeEpisodeManifest` 后篡改 1 个字符；触发 CLI 写入拦截与 API `409`；执行 `forkEpisodeManifest` | 正常冻结通过校验；1 字符篡改 100% 触发 `FROZEN_HASH_MISMATCH`；CLI/API 拒绝覆盖；派生草稿清空 `freezeLock` 且原归档哈希不变 |
| **3. 动态风格与真渲染差异** | 风格完全动态化、不锁死、真生效 | 校验内置风格包合法性；运行时动态注册新风格包；验证四级级联优先级；用 Canvas2D 录制对比 `obsidian-terminal` / `vox-editorial` / `alert-crimson` 渲染结果 | 所有风格包校验 0 Error；四级优先级 100% 精确命中；不同风格包下实际 Canvas `fillStyle` 与绘制哈希显著不同且匹配各自令牌 |
| **4. 节目配方与多题材隔离** | 日常盘前与突发专题（如伊朗/安全）并行不冲突 | 遍历所有内置配方生成独立剧集（含 `breaking-geopolitics` 伊朗专题），运行质检并全分镜采样渲染 | 全部配方生成剧集 **0 Error** 通过质检；每一幕起/中/尾帧均无异常且输出有效 Canvas 绘制指令 |
| **5. 资产自包含与红线拦截** | 杜绝跨剧集引用素材与脏配置 | 构造跨剧集素材引用、未注册版本号、未注册风格包 | 100% 拦截并返回明确错误码：`ASSET_CROSS_EPISODE_REF`、`SCENE_RENDERER_UNREGISTERED`、`STYLE_PACK_UNREGISTERED` |
| **6. 确定性与渲染性能基准** | 逐帧导出零抖动、高吞吐 | 同帧重复渲染两次比对绘制指令哈希；采样 120 帧计算单帧平均渲染耗时 | 重复渲染哈希 **100% 一致**；无头录制平均渲染耗时 **< 5.0 ms/帧** |
| **7. 全栈编译、类型与接口联调** | TypeScript / 构建 / CLI / HTTP API 全链路达标 | 运行 `npm run lint`、`npm test`、`npm run build` 及 CLI 端到端冒烟验证 | `tsc --noEmit` 0 错误；全部自动化测试（原 19 项 + 新流水线测试）100% 通过；生产构建 0 错误 |
