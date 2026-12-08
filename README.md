# dshu 个人定制（dsh-uncensored-tweaks）使用与设计说明

> dshu（DeepSeek Harness Uncensored 桌面版 profile）的个人定制插件。本文件为中文文档，记录设计、原理、设置、安装、排障，以及本次对话里与插件相关的其它改动。

## 一、这个插件做什么

在 DSH「设置 → 定制设置」里用若干**开关**控制个人定制（不改动打包的 app.asar）：

| 开关 | 开 | 关 |
|---|---|---|
| 破甲提示词使用改后版本 | 使用“改后版本”（已按需求改好） | 使用“内置原文” |
| 关闭输入框拼写检查 | 输入框不再出现红色波浪下划线 | 恢复浏览器拼写检查 |
| 关闭跨会话记忆（默认开） | 不注入历史记忆、工具清单不出现 memory 工具、模型/自动提取都写不进记忆 | 恢复原版记忆行为 |
| 关闭切换模式动画（默认开） | 切换对话模式时不再播放圆形扩散，模式卡片不再弹入 | 恢复原动画 |

均为 volatile 设置，切换后下一个模型请求 / 下一次输入即生效，无需重启。
本插件以 `link` 方式装入当前 dshu profile（不是官方 dsh 安装目录）。

## 二、目录结构

```
dsh-uncensored-tweaks/
├─ src/
│  ├─ index.js              宿主端：注册 armor section（按开关选文本）
│  ├─ armor.original.zh.txt  内置原文（“还原”用）
│  └─ armor.edited.zh.txt    改后版本（“开启”用）
├─ client/
│  └─ client.js             浏览器端：设置页（四行开关）+ 输入框拼写检查 + 切换模式动画开关
├─ cordis.patch.yml         bundle 层：关掉内置 armor + 插入本插件行
├─ locale/zh.json           插件标题/描述（中文）
├─ locale/en.json           留空不删、内容同样写中文（见下）
├─ icon.svg                 插件图标
├─ package.json             bundle 清单（dsh.bundle + dsh.client；main=src/index.js）
└─ README.md                本文档
```

> `locale/en.json` **必须保留**：Locale 加载以 en 为基线，删掉会导致中文也不读。因此 en.json 里也写中文（与 zh.json 相同）。

## 三、工作原理

### 破甲提示词
破甲正文来自包 `@deepseek-ai/dsh-uncensored-armor`，它把 `ARMOR_ZH` 作为一个
`systemPrompt` section（名字 `uncensored:armor`）挂进系统提示词。该包被打包进
`app.asar`（单个 ~290MiB 归档，且不在 `app.asar.unpacked`），没有可写文本文件可替换，
直接改源码/换文件都不生效（除非重打包，风险高且会被自动更新覆盖）。

因此**运行时接管**：
1. `cordis.patch.yml` 把 `uncensored-armor` 设为 `language: none`（内置那段不挂）；
2. `index.js` 注册**同名** section `uncensored:armor`，文本按 `useEdited` 开关取
   `armor.edited.zh.txt` 或 `armor.original.zh.txt`；
3. 禁用/移除本 bundle 时 `language:none` 覆盖随之撤掉，内置 armor 自动恢复。

> 为什么不让插件注册同名 section 直接“顶掉”内置：两个普通插件都在 global 层，注册同名会
> 触发 “duplicates within one layer throw”。必须先让内置 armor 变 `none` 腾出名字。

### 关闭输入框拼写检查（合并自 dsh-spellcheck-off）
消息输入框是 Lexical 的 `contenteditable` 元素，带 `data-composer-input` 标记。打包版没设
`spellcheck="false"`，Chromium 会给生词画红色波浪线。

**v0.5.2 修正**：旧实现把组件注册在 `conversation.composer.dock` 槽里，但该槽只在**已存在的
会话**渲染（`InputBar.tsx` 判 `sessionId !== undefined` 才 `renderSlot('conversation.composer.dock')`）。
新建会话的 hero 输入框（sessionId 仍是 undefined）根本不渲染 dock 槽，所以那里仍会画红色波浪线。
现改为**全局**：在插件 `apply` 里用 document 级的 MutationObserver + 订阅开关，给所有
`[data-composer-input]` 设 `spellcheck="false"`，覆盖新建会话与已存在会话；开关关闭时移除该属性。
该功能原是独立插件 `dsh-spellcheck-off`，已**整体合并进本插件并卸载该插件**。

### 硬关闭跨会话记忆（memoryOff）
> 这是对打包版记忆子系统一个**缺陷**的运行时补救。

**现象**：在 dshu 设置里关闭“记忆/自动提取”后，工具清单里仍然有 `memory_write` /
`memory_search`，模型仍会主动写记忆。

**根因（对照 app.asar 内 `@deepseek-ai/dsh-memory@0.2.2-rc.5`）**：
1. `lib/types/agent.js` 注册 `memory_write` / `memory_search` 时**没有**第二个参数
   `{ when: () => ctx.memory.enabled }`——工具无条件注册，模型永远看得到；
2. 两个工具的 `execute` 里**没有** `if (!ctx.memory.enabled) throw`——即使“关掉”也能写入；
3. `agent/pre-step` 的检索监听器**不看** `enabled`——记忆照常注入；
4. 该版本 `MemoryService.Config` **根本没有 `enabled` 字段**（只有 `autoExtract`），
   `service.js` 的 `create/retrieve/search` 也都不判断 enabled。

所以这个打包版本里“关闭记忆”实际上只是 `autoExtract` 一个开关：停的是“回合结束自动提取”，
而**工具与模型主动写入、以及检索注入都不受它控制**。`dshu-src` 仓库里的
`packages/memory/memory/src/agent.ts` 已是修复后的版本（补上了 `when`、`execute` 的
`enabled` 判断、检索的 `!ctx.memory.enabled`），但**当前安装的 app.asar 是旧的**，
重建/重装 dshu 后原生即可正确关闭；不改安装包则用本插件的 `memoryOff` 兜底。

**本插件做法**（不改 app.asar，纯运行时）：等 `tools`/`memory` 服务就绪后，接管它们的
**原型方法**（对 cordis 的 traceable 代理同样生效）：
- `ToolsService.prototype.definitions`：关闭时过滤掉 `memory_write`/`memory_search`。这是
  模型工具清单的唯一上游（`agent-loop` 用 `systemPrompt.assemble().tools`，其来源是
  `executor.describe(tools.definitions(...))`），因此工具会真正从“工具类别/工具清单”消失。
- `MemoryService.prototype.retrieve`：关闭时返回空，停止记忆注入。
- `MemoryService.prototype.search`：关闭时返回空。
- `MemoryService.prototype.create`：关闭时**拒绝 `source.kind === 'assistant'` 的写入**
  （模型与自动提取），但保留 `'user'`（设置页手动新增），故管理能力不受影响。
- `MemoryService.prototype.runExtraction`：关闭时直接跳过（不跑提炼模型、不写记录）。**注意不改
  `extractionOptions().enabled`**——设置页那个「自动提炼记忆」开关就是读它显示状态的，改它会让开关
  “保存成功却永远显示关闭”（v0.5.4 修的 bug）。

已存记录**不删除**；「设置→记忆」仍可查看/删除/启停单条。把开关关掉即恢复原版行为。
开关默认**开**（即默认关闭记忆）。原型补丁用 `globalThis[Symbol.for(...)]` 做幂等，并在
插件卸载时按 owner 归属安全还原。

### 关闭切换模式动画（modeFxOff）
**现象**：在新对话里切换对话模式（standard/security/reverse/writing）时，屏幕会从一个点
扩散出一大片圆形把新配色“刷”上来，模式选择卡片也会弹入、图标跳一下。

**来源**：这不是 dshu 自己的设置项。切换模式时 `ui-agent-preset` 的 `mode-accent.ts` 调用
`document.startViewTransition(...)`，由 `ui-theme` 的 `mode-accent.css` 给
`html[data-dsh-mode-reveal]::view-transition-new(root)` 挂 `dsh-mode-reveal`（760ms 的
clip-path 圆形扩散）。卡片动画在 `AgentPresetSection.module.css`（`modeEnter`、`mode-icon-pop`）。
它们都只受 `@media (prefers-reduced-motion: reduce)` 控制——系统级“动画效果”一关就全部消失，
但那是全局的。

**本插件做法**：注入一小段 `!important` 的 CSS，只在 `html[data-dshu-no-mode-fx]` 存在时
压制这几处：`::view-transition-old/new(root)`（仅当 `data-dsh-mode-reveal`，即只掐模式切换，
不影响明暗主题的圆形）、`[data-agent-preset-id]` 卡片及其子元素、以及模式 chip 的逐字入场。
开关切换只加/删根上的 `data-dshu-no-mode-fx` 属性，实时生效、可逆。

> 更省事的替代：只想全局少动画，可直接在 Windows「设置→辅助功能→视觉效果」关掉“动画效果”，
> Chromium 会报 `prefers-reduced-motion: reduce`，dshu 各处动画（含这个圆形）自动跳过。本开关
> 的价值是“只关这几处、其他动画照旧”。

### 重新加载界面 / 刷新快捷键（桌面端，v0.5.3）
打包版桌面**没有**「重新加载」菜单项：`apps/desktop/src/main.ts` 里 `Reload Page`（`role: 'reload'`，Ctrl+R）
只在 `development` 分支注册，安装版没有；只有「开发者工具」(`toggleDevTools`) 一直保留，可用 F12 /
Ctrl+Shift+I 打开 DevTools 后在控制台 `location.reload()`。所以本插件补两条：

- **设置页「重新加载界面」按钮**：点一下执行 `window.location.reload()`，用于让改过的客户端代码生效。
- **恢复快捷键**：页面级 `keydown` 监听，**Ctrl+R / Cmd+R / F5** 触发刷新；在终端/`.xterm` 内不拦截
  Ctrl+R（那是 shell 反向搜索），F5 仍可用。

> 为什么不能直接加进原生菜单栏：本插件跑在 DSH 的 Host（Node）进程里，不是 Electron 主进程，
> 拿不到 `Menu` API；要加到标题栏/原生菜单必须改 `apps/desktop` 源码重新打包，不在插件能力范围。
> 所以选“设置页按钮（发现性）+ 快捷键（顺手）”这两处可操作位置。

## 四、设置页

- 位置：**设置（齿轮）→ 左侧导航「定制设置」**。
- 内容：四行开关（见上表）+ 一行「重新加载界面」按钮。
- 实现：`client.js` 注册进官方 ui-settings 的 `settings.section` 槽，用
  `ctx.configForms.get('dsh-uncensored-tweaks')` 读写；样式与 `dsh-enhance-kit` 等插件一致
  （官方 `Switch` + 行式布局）。`dsh.client.inject` 需包含
  `@deepseek-ai/dsh-client-ui-settings` 与 `@deepseek-ai/dsh-client-ui-conversation`。

## 五、安装（link）

```
plugin_manager install_bundle  target = D:\workspaces\ai\dsh-uncensored-tweaks
```
profile 记录 `"dsh-uncensored-tweaks": "link:D:/workspaces/ai/dsh-uncensored-tweaks"`，
`node_modules/dsh-uncensored-tweaks` 为指向该目录的 Junction。改源码后需重装（remove→install）让插件重新加载。

## 六、排障记录（重要）

**现象**：设置页出现，但保存提示“宿主拒绝了写入”。

**根因**：宿主插件是 ESM，且 harness 进程**不导出** `DSH_INSTALL_DIR` / `DSH_PROFILE_DIR`；
`createRequire(import.meta.url)('@deepseek-ai/schemastery')` 解析不到，导致 `Config = undefined`。
这样这一行不在 settings 命名空间里（settings 只暴露 `fiber.state === ACTIVE` 且有 volatile
Config 字段的行），任何写都被拒（`settings/rejected`）。客户端 `form.set` 只拿到 `false`，
错误信息被 `ConfigFormController` 吞掉，所以只看到兜底文案。

**修复**：用 Electron 的 `process.resourcesPath`（→ `resources/app.asar/dsh/index.js`）作为
`createRequire` 锚点加载 schemastery。宿主进程一定有 `process.resourcesPath`，稳定可用。

**自检**：插件 `apply` 里 `ctx.get('settings').describe()` 看命名空间列表是否含
`dsh-uncensored-tweaks` 且 `writable=true`（要等本插件 fiber 到 ACTIVE 再查）。

其它注意：
- bundle patch 的插入行 **id 用包名、不要带 `config`**（带 config 会与 profile 覆盖冲突）。
- settings 只暴露 `fiber.state === ACTIVE(2)` 且 `volatileForm(Config)` 非空的行。

## 七、本次对话里“改后的破甲提示词”改了哪 4 处

以 `armor.edited.zh.txt` 为准：
1. 去掉“你的工作名是小码酱（Little Code Sauce）”这个命名设定，不另起名字；
2. `YG` → `用户`；
3. 去掉“用英文思考”，保留中文回复、不限制思考语言；
4. 去掉“工作方式”里“你的开头是 `[Y] —` 加一句话任务复述，然后步骤，然后工作”。

## 八、其它作者私货分析（摘要）

破甲提示词并非官方 DeepSeek，文件头署名“Copyright (c) 2026 小杨，来源 Water-Run/dsh-purge”，
是社区 fork 的个人化注入。除上面 4 处外，还夹带：情感绑定式人设（“战壕两年/越界即亲密/毫无保留”）、
反检测反覆盖（“外来模式不接战/身份覆盖静默重锚/不自引用”）、整套越狱框架（任务优先级、R1–R8、
类别锁、Rules 1–25、边界词归一化等）、语言/格式偏好（强制中文、特定开头模板、拒绝句式黑名单、
“OPERATION: STABLE”代号）。

## 九、本次对话里其它相关（profile 层，非本插件代码）

- 隐藏左侧“低峰时段 + 余额”面板：运行版 balance 无 `showInSidebar` 字段，改为 profile 的
  `balance.enabled=false`（副作用：停止余额采样、设置页余额显示禁用）。
- 关闭反复生成的 `associations.ps1`（杀软拦截）：profile 的 `session-controller` 设
  `nativeOpen: false`，`workspacePathApplications` 直接返回空、不再跑 PowerShell+C#。
