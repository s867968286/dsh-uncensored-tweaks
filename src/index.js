/**
 * dsh-uncensored-tweaks —— 宿主端（Host 半边）。
 *
 * 三个功能：
 *  1) 运行时“修改 / 还原”基础破甲提示词（useEdited 开关）。
 *  2) 关闭输入框拼写检查（client.js 负责，宿主只需暴露 spellcheckOff 开关）。
 *  3) 硬关闭跨会话记忆（memoryOff 开关）——见下方 memoryGate()。
 *
 * 关于 memoryOff 为什么必须由本插件来做：
 *   打包进 app.asar 的 @deepseek-ai/dsh-memory@0.2.2-rc.5 的 agent.js 在注册
 *   memory_write / memory_search 时【没有】`when: () => ctx.memory.enabled` 守卫，
 *   execute 里也【没有】`if (!ctx.memory.enabled) throw`，retrieval 监听器同样不看
 *   enabled；而且该版本的 MemoryService 根本没有 `enabled` 字段（只有 autoExtract）。
 *   所以 dshu 设置里“关掉记忆”实际只停了自动提取，工具照样出现在工具清单里，模型
 *   仍会主动调用 memory_write 写记忆。本插件在运行时替换（monkey-patch）相关方法的
 *   原型，做到：不注入记忆、模型看不到 memory 工具、模型/自动提取写不进记忆。
 *   记录本身不删，管理面板（设置→记忆）仍可查看/删除；把开关关掉即恢复。
 *
 * 原理：不改 app.asar。破甲正文在 app.asar 内，无法用文件替换，故用同名
 * systemPrompt section 接管；记忆则在内存里接管原型方法（见 memoryGate）。
 */

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 读取本模块旁的文本文件；缺失时返回空串。 */
function readText(name) {
  try { return readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8') }
  catch (_error) { return '' }
}

// “内置原文”和“按需求改好的版本”两份文本。
const ORIGINAL = readText('armor.original.zh.txt')
const EDITED = readText('armor.edited.zh.txt')

/**
 * 加载宿主自带的 schemastery，让本行得到可校验、可在设置页编辑的 Config。
 * 宿主插件是 ESM，且 harness 进程并不把 DSH_INSTALL_DIR 导出给插件；因此用
 * Electron 的 process.resourcesPath / execPath 定位运行中安装的 app.asar 作为
 * 解析锚点，最后回退到 import.meta.url。
 */
function loadSchema() {
  const anchors = []
  const resources = process.resourcesPath
  if (typeof resources === 'string' && resources) anchors.push(join(resources, 'app.asar', 'dsh', 'index.js'))
  const installDir = process.env.DSH_INSTALL_DIR
  if (typeof installDir === 'string' && installDir) anchors.push(join(installDir, 'lib', 'index.js'))
  try { anchors.push(join(dirname(process.execPath), 'resources', 'app.asar', 'dsh', 'index.js')) } catch (_error) { /* 无 execPath */ }
  anchors.push(import.meta.url)
  for (const anchor of anchors) {
    try {
      const mod = createRequire(anchor)('@deepseek-ai/schemastery')
      if (mod) return mod.default ?? mod
    } catch (_error) { /* 换下一个锚点 */ }
  }
  return undefined
}

const z = loadSchema()

/** 稳定的 bundle / 插件名。 */
export const name = 'dsh-uncensored-tweaks'

/** 需要 systemPrompt 注册表；缺失时本插件不激活。 */
export const inject = ['systemPrompt']

/** 设置项（volatile，可在设置页实时切换）：
 *  - useEdited：是否使用“改后版本”的破甲提示词（关=内置原文）
 *  - spellcheckOff：是否关闭输入框浏览器的拼写检查（红色波浪线）
 *  - memoryOff：是否硬关闭跨会话记忆（不注入 / 不显示 memory 工具 / 模型不写入）
 *  - modeFxOff：是否关闭“切换对话模式”时的圆形扩散视图过渡动画（默认开=无动画）
 */
export const Config = z ? z.object({
  useEdited: z.boolean().default(true).volatile(),
  spellcheckOff: z.boolean().default(true).volatile(),
  memoryOff: z.boolean().default(true).volatile(),
  modeFxOff: z.boolean().default(true).volatile(),
}) : undefined

/** 把可能是 volatile 的配置字段读成普通值。 */
function value(entry) {
  return entry && typeof entry === 'object' && typeof entry.get === 'function' ? entry.get() : entry
}

/** 依据开关选择文本。 */
function currentText(config) {
  return value(config?.useEdited) === false ? ORIGINAL : EDITED
}

/** 模型可见的记忆工具名——关闭记忆时从工具清单里抹掉。 */
const MEMORY_TOOL_NAMES = new Set(['memory_write', 'memory_search'])

/** 跨 HMR 复用的原型补丁注册表（避免重复包裹；开关值实时读取）。 */
const GATE = Symbol.for('dsh-uncensored-tweaks.memoryGate')

/**
 * 安装“记忆硬关闭”原型补丁。
 *
 * 只包裹原型方法（instance 上不落属性），因此对 ctx.memory / ctx.tools 的
 * traceable 代理访问同样生效：
 *  - ToolsService.prototype.definitions：关闭时过滤 memory_write/memory_search，
 *    这是模型工具清单的唯一来源（agent-loop 用 systemPrompt.assemble().tools，
 *    其上游正是 executor.describe(tools.definitions(...))），因此能真正让工具消失。
 *  - MemoryService.prototype.retrieve：关闭时返回空，阻止记忆注入。
 *  - MemoryService.prototype.search：关闭时返回空。
 *  - MemoryService.prototype.create：关闭时拒绝“assistant 来源”的写入（模型 /
 *    自动提取），但保留“user 来源”（设置页手动新增）以维持管理能力。
 *  - MemoryService.prototype.runExtraction：关闭时直接跳过（不跑提炼模型、不写记录）；
 *    不改 extractionOptions().enabled，避免把设置页「自动提炼」开关卡死。
 *
 * @param ctx 带 tools / memory 注入的上下文。
 * @param config 本插件配置（读 memoryOff 的实时值）。
 * @returns 卸载时恢复原型的 disposer。
 */
function memoryGate(ctx, config) {
  const reg = globalThis[GATE] ?? (globalThis[GATE] = { getOff: () => false, patched: false, restore: undefined, owner: undefined })
  const token = {}
  // 每次（重新）apply 都更新取值闭包，保证内存里的 volatile 值实时生效。
  reg.getOff = () => value(config?.memoryOff) !== false

  // HMR 重装：先撤掉上一实例的补丁再重新包，避免旧闭包/重复包裹。
  if (reg.patched && typeof reg.restore === 'function') reg.restore()
  reg.owner = token

  let toolsProto
  let memProto
  try {
    toolsProto = Object.getPrototypeOf(ctx.tools)
    memProto = Object.getPrototypeOf(ctx.memory)
  } catch (_error) {
    return
  }
  if (!toolsProto || !memProto) return

  const orig = {
    definitions: toolsProto.definitions,
    create: memProto.create,
    retrieve: memProto.retrieve,
    search: memProto.search,
    runExtraction: memProto.runExtraction,
  }
  if (typeof orig.definitions !== 'function' || typeof orig.create !== 'function') return

  toolsProto.definitions = function definitions(scope, toolSet) {
    const list = orig.definitions.call(this, scope, toolSet)
    if (reg.getOff() !== true || !Array.isArray(list)) return list
    return list.filter(definition => !MEMORY_TOOL_NAMES.has(definition && definition.name))
  }

  memProto.retrieve = function retrieve(request) {
    if (reg.getOff() === true) return { selection: { entries: [] }, text: '' }
    return orig.retrieve.call(this, request)
  }

  memProto.search = function search(request) {
    if (reg.getOff() === true) return { records: [] }
    return orig.search.call(this, request)
  }

  memProto.create = function create(input, options) {
    const fromAssistant = input && input.source && input.source.kind === 'assistant'
    if (reg.getOff() === true && fromAssistant) {
      throw new Error('跨会话记忆已在 dsh-uncensored-tweaks 中关闭（memoryOff），模型不会写入记忆。')
    }
    return orig.create.call(this, input, options)
  }

  // 关键：不要改写 extractionOptions().enabled —— 设置页「自动提炼记忆」开关正是读它来
  // 显示状态。改写会让开关“保存成功却永远显示关闭”。改为在 runExtraction 这一层把实际
  // 提炼工作直接跳过（关闭时不跑模型、不写记录），开关仍如实反映 autoExtract 配置。
  const hasRunExtraction = typeof orig.runExtraction === 'function'
  if (hasRunExtraction) {
    memProto.runExtraction = function runExtraction(signal, operation) {
      if (reg.getOff() === true) return Promise.resolve()
      return orig.runExtraction.call(this, signal, operation)
    }
  }

  reg.restore = () => {
    toolsProto.definitions = orig.definitions
    memProto.create = orig.create
    memProto.retrieve = orig.retrieve
    memProto.search = orig.search
    if (hasRunExtraction) memProto.runExtraction = orig.runExtraction
    reg.patched = false
    reg.restore = undefined
  }
  reg.patched = true
  ctx.effect(() => () => {
    // 仅当本实例仍是当前 owner 时恢复（HMR 被新实例接管后旧实例的清理不回滚）。
    if (reg.owner === token && typeof reg.restore === 'function') reg.restore()
  }, 'dsh-uncensored-tweaks.memoryGate')
}

/**
 * 注册破甲 section（排到 HARNESS_IDENTITY 之前，与内置一致）。
 * @param ctx - 带 systemPrompt 注册表的插件上下文。
 * @param config - 已校验的插件配置（useEdited / memoryOff）。
 */
export function apply(ctx, config) {
  ctx.systemPrompt.section({
    name: 'uncensored:armor',
    order: ctx.systemPrompt.getSectionOrder('HARNESS_IDENTITY') - 1000,
    interpolate: false,
    text: () => currentText(config),
  })

  // 记忆硬关闭：等 tools / memory 就绪后再装原型补丁，避免拖累破甲 section。
  try {
    ctx.inject(['tools', 'memory'], (scoped) => {
      memoryGate(scoped, config)
    })
  } catch (error) {
    try { ctx.logger?.warn?.('dsh-uncensored-tweaks: 记忆开关安装失败：%s', String(error && error.message ? error.message : error)) } catch (_error) { /* ignore */ }
  }
}
