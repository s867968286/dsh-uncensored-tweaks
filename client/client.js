// dsh-uncensored-tweaks —— 浏览器端（Client 半边）。
//
// 手写、无打包器，沿用官方客户端模块约定（参照 dsh-enhance-kit / dsh-spellcheck-off）。
//  1. 设置页：注册进官方 ui-settings 的 `settings.section` 槽（Settings 左侧出现
//     「定制设置」），用官方 Switch 的若干开关行，读写走 ctx.configForms.get(行id)。
//  2. 全局行为（不依赖具体槽位，装在 document 上）：
//     a) 输入框拼写检查：把所有 [data-composer-input] 设 spellcheck="false"
//        （含新建会话 hero 输入框——它不渲染 composer.dock）。
//     b) 切换模式动画：注入 CSS，开关开启时根元素带 data-dshu-no-mode-fx，
//        压制模式切换的圆形扩散与模式卡片弹入。
window.__ModuleLoader__.load({
  id: 'dsh-uncensored-tweaks',
  factory: (require) => {
    const React = require('react')
    const { useEffect, useState, useSyncExternalStore } = React
    const { Switch } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    // 行 id（= 宿主 Config 的命名空间），与包名一致。
    const NS = 'dsh-uncensored-tweaks'

    function messageOf(error) { return error instanceof Error ? error.message : String(error) }

    // 与 dsh-enhance-kit 一致的设置页样式：分组标题 + 行（左标题/说明，右开关）。
    const rowDivider = '0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.28))'
    const rowStyle = {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '24px',
      padding: '16px 0', borderBottom: rowDivider,
    }
    const titleStyle = { fontSize: '14px', lineHeight: '20px', color: 'var(--dsw-alias-label-primary, inherit)' }
    const descStyle = { marginTop: '4px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, inherit)' }
    const headingStyle = { margin: '0', fontSize: '13px', fontWeight: '600', lineHeight: '1.5', color: 'var(--dsw-alias-label-primary, inherit)' }

    // ── 设置页：定制设置（若干开关行）──────────────────────────────────────
    function SettingsSection({ form }) {
      if (!form) {
        return h('div', { style: { padding: '16px', fontSize: '13px', opacity: '0.8' } }, '设置服务不可用；可在 profile 的 cordis.patch.yml 里改本插件 config。')
      }
      const snap = useSyncExternalStore((l) => form.subscribe(l), () => form.getSnapshot(), () => form.getSnapshot())
      if (snap.status === 'loading') return h('div', { style: { padding: '16px', fontSize: '13px', opacity: '0.8' } }, '加载中…')
      if (snap.status === 'unavailable') return h('div', { style: { padding: '16px', fontSize: '13px', opacity: '0.8' } }, '该配置当前不可用（插件未启用或未被推送）。')

      const val = snap.value || {}
      const [busy, setBusy] = useState(false)
      const [status, setStatus] = useState(null)

      const save = async (field, next) => {
        setBusy(true)
        try {
          const ok = await form.set(field, next === true)
          setStatus(ok === false ? { kind: 'err', text: '保存失败：宿主拒绝了写入' } : { kind: 'ok', text: '已保存' })
        } catch (error) {
          setStatus({ kind: 'err', text: `保存失败：${messageOf(error)}` })
        } finally {
          setBusy(false)
        }
      }

      // 一行开关：左标题 + 说明，右官方 Switch。
      const toggleRow = (field, title, desc, last) => h('div',
        { style: last === true ? { ...rowStyle, borderBottom: 'none' } : rowStyle },
        h('div', { style: { minWidth: '0' } },
          h('div', { style: titleStyle }, title),
          h('div', { style: descStyle }, desc),
        ),
        h(Switch, {
          checked: val[field] !== false,
          label: title,
          disabled: busy || !snap.writable,
          onChange: (next) => { void save(field, next) },
        }),
      )

      return h('div', {
        style: { display: 'flex', flexDirection: 'column', width: '100%', font: '13px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif' },
      },
        h('h3', { style: { ...headingStyle, margin: '0 0 4px' } }, '定制设置'),
        toggleRow('useEdited', '破甲提示词使用改后版本',
          '开启 = 已按要求改好的版本（去“小码酱”、YG→用户、去“用英文思考”、删 `[Y] —` 开头）；关闭 = 内置原文。'),
        toggleRow('spellcheckOff', '关闭输入框拼写检查',
          '开启后，消息输入框不再给 deepseek 等词画红色波浪下划线；关闭即恢复浏览器拼写检查。'),
        toggleRow('memoryOff', '关闭跨会话记忆',
          '开启（默认）= 不注入历史记忆、工具清单里不出现 memory_write / memory_search、模型与自动提取都无法写入记忆；已存记录不删，仍可在「设置→记忆」管理。关闭 = 恢复原版记忆行为。'),
        toggleRow('modeFxOff', '关闭切换模式动画',
          '开启（默认）= 切换对话模式时不再播放圆形扩散（view transition），模式选择卡片也不再弹入；关闭 = 恢复原动画。'),
        h('div', {
          style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '24px', padding: '16px 0', borderBottom: 'none' },
        },
          h('div', { style: { minWidth: '0' } },
            h('div', { style: titleStyle }, '重新加载界面'),
            h('div', { style: descStyle }, '刷新网页，让改动过的插件客户端代码生效（等同 F12 后在控制台执行 location.reload()）。会话记录不受影响。也可按 Ctrl+R / F5。'),
          ),
          h('button', {
            type: 'button',
            disabled: busy,
            onClick: () => { window.location.reload() },
            style: {
              flex: 'none', cursor: busy ? 'default' : 'pointer', padding: '6px 14px', borderRadius: '8px',
              border: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.4))',
              background: 'var(--dsw-alias-bg-layer-2, transparent)',
              color: 'var(--dsw-alias-label-primary, inherit)', fontSize: '13px', lineHeight: '20px',
            },
          }, '刷新'),
        ),
        status === null ? null : h('div', {
          role: status.kind === 'err' ? 'alert' : 'status',
          style: {
            marginTop: '12px', fontSize: '12px', lineHeight: '18px',
            color: status.kind === 'err' ? 'var(--dsw-alias-state-error-primary, #c42c2c)' : 'var(--dsw-alias-label-secondary, inherit)',
          },
        }, status.text),
      )
    }

    // ── 关闭输入框拼写检查（合并自 dsh-spellcheck-off）──────────────────
    // 注意：必须做成全局（document 级）而不是挂在 conversation.composer.dock 槽上——
    // 新建会话的输入框（hero composer，sessionId 还是 undefined）根本不渲染 dock 槽，
    // 旧实现只在已存在的会话里生效，新会话输入框里仍会画红色波浪线。
    // 这里直接给所有 [data-composer-input] 设 spellcheck="false"，并用 MutationObserver
    // 覆盖后续新建/复用的输入框；开关关闭时撤销。
    const SPELLCHECK_INPUT = '[data-composer-input]'
    function installSpellcheck(form) {
      let enabled = false
      const patchEl = (el) => {
        if (el && el.nodeType === 1 && el.matches && el.matches(SPELLCHECK_INPUT)
          && el.getAttribute('spellcheck') !== 'false') el.setAttribute('spellcheck', 'false')
      }
      const patchTree = (root) => {
        if (!root) return
        patchEl(root)
        if (root.querySelectorAll) {
          const found = root.querySelectorAll(SPELLCHECK_INPUT)
          for (let i = 0; i < found.length; i += 1) patchEl(found[i])
        }
      }
      const applyState = () => {
        const snap = form.getSnapshot()
        enabled = !(snap && snap.value && snap.value.spellcheckOff === false)
        if (enabled) { patchTree(document) }
        else {
          const els = document.querySelectorAll(SPELLCHECK_INPUT)
          for (let i = 0; i < els.length; i += 1) {
            if (els[i].getAttribute && els[i].getAttribute('spellcheck') === 'false') els[i].removeAttribute('spellcheck')
          }
        }
      }
      const observer = new MutationObserver((records) => {
        if (!enabled) return
        for (const record of records) {
          if (record.type === 'childList') {
            for (const node of record.addedNodes) if (node.nodeType === 1) patchTree(node)
          } else if (record.type === 'attributes' && record.target) {
            patchEl(record.target)
          }
        }
      })
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['contenteditable', 'spellcheck'] })
      let unsubscribe
      try { unsubscribe = form.subscribe(applyState) } catch (_e) { unsubscribe = undefined }
      applyState()
      return () => {
        observer.disconnect()
        if (typeof unsubscribe === 'function') { try { unsubscribe() } catch (_e) { /* ignore */ } }
      }
    }

    // ── 关闭“切换对话模式”的圆形扩散动画 ──────────────────────────────
    // 切换模式时 ui-theme 的 mode-accent 用 document.startViewTransition 播放
    // 一个 760ms 的 clip-path 圆形扩散；模式选择卡片还有进入/图标弹跳动画。
    // 这些都受 @media (prefers-reduced-motion) 管，但系统级设置会影响所有程序；
    // 这里用 !important 的 CSS 只压制这几处，随开关实时生效。
    const MODE_FX_STYLE_ID = 'dshu-no-mode-fx-style'
    const MODE_FX_CSS = [
      'html[data-dshu-no-mode-fx][data-dsh-mode-reveal]::view-transition-group(root),',
      'html[data-dshu-no-mode-fx][data-dsh-mode-reveal]::view-transition-image-pair(root),',
      'html[data-dshu-no-mode-fx][data-dsh-mode-reveal]::view-transition-old(root),',
      'html[data-dshu-no-mode-fx][data-dsh-mode-reveal]::view-transition-new(root){',
      '  animation:none !important; mix-blend-mode:normal !important; }',
      'html[data-dshu-no-mode-fx] [data-agent-preset-id],',
      'html[data-dshu-no-mode-fx] [data-agent-preset-id]::before{',
      '  animation:none !important; transition:none !important; }',
      'html[data-dshu-no-mode-fx] [data-agent-preset-id] *{ animation:none !important; }',
      'html[data-dshu-no-mode-fx] [class*="introChar"],',
      'html[data-dshu-no-mode-fx] [class*="introIcon"]{',
      '  animation:none !important; opacity:1 !important; transform:none !important; }',
    ].join('\n')

    /** 追加全局样式并按开关切换 html 属性；返回卸载清理。 */
    function installModeFx(form) {
      let style = document.getElementById(MODE_FX_STYLE_ID)
      if (!style) {
        style = document.createElement('style')
        style.id = MODE_FX_STYLE_ID
        style.textContent = MODE_FX_CSS
        document.head.appendChild(style)
      }
      const applyState = () => {
        const snap = form.getSnapshot()
        const on = !(snap && snap.value && snap.value.modeFxOff === false)
        if (on) document.documentElement.setAttribute('data-dshu-no-mode-fx', '')
        else document.documentElement.removeAttribute('data-dshu-no-mode-fx')
      }
      let unsubscribe
      try { unsubscribe = form.subscribe(applyState) } catch (_e) { unsubscribe = undefined }
      applyState()
      return () => {
        if (typeof unsubscribe === 'function') { try { unsubscribe() } catch (_e) { /* ignore */ } }
        document.documentElement.removeAttribute('data-dshu-no-mode-fx')
        if (style && style.parentNode) style.parentNode.removeChild(style)
      }
    }

    // ── 恢复刷新快捷键 Ctrl+R / F5 ─────────────────────────────────────
    // 打包版桌面没有「重新加载」菜单项（Ctrl+R 在开发版才有），这里在页面层
    // 监听按键手动触发刷新。终端里的 Ctrl+R 是反向搜索，故在终端内不拦截。
    function installReloadShortcut() {
      const inTerminal = (target) => !!(target && target.closest
        && target.closest('.xterm, .xterm-helper-textarea, [data-terminal], [data-terminal-input]'))
      const handler = (event) => {
        if (event.defaultPrevented) return
        const key = event.key
        const mod = event.ctrlKey || event.metaKey
        const isF5 = key === 'F5'
        const isCtrlR = mod && (key === 'r' || key === 'R')
        if (!isF5 && !isCtrlR) return
        // 终端内保留 Ctrl+R（反向搜索）；F5 可安全接管。
        if (isCtrlR && inTerminal(event.target)) return
        event.preventDefault()
        event.stopPropagation()
        window.location.reload()
      }
      document.addEventListener('keydown', handler, true)
      return () => document.removeEventListener('keydown', handler, true)
    }

    function apply(ctx) {
      const form = ctx.configForms.get(NS)
      // 0) 切换模式的圆形扩散动画开关（全局 CSS，不依赖具体槽位）
      ctx.effect(() => installModeFx(form), 'dsh-uncensored-tweaks: 切换模式动画')
      // 1) 设置页
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'dsh-uncensored-tweaks',
        order: 600,
        label: () => '定制设置',
        inject: () => ({ form }),
      }, SettingsSection)), 'dsh-uncensored-tweaks: 设置页')
      // 2) 输入框拼写检查（全局，覆盖新建会话输入框与已存在会话；由设置页开关控制）
      ctx.effect(() => installSpellcheck(form), 'dsh-uncensored-tweaks: 拼写检查')
      // 3) 恢复刷新快捷键 Ctrl+R / F5（打包版桌面没有重新加载菜单项）
      ctx.effect(() => installReloadShortcut(), 'dsh-uncensored-tweaks: 刷新快捷键')
    }

    return { apply, inject: ['slots', 'configForms'] }
  },
})
