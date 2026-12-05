import { countdown, normalizeKey, queryQuota } from './quota.mjs'
import { startLogin, waitForLogin } from './login.mjs'

const SECRET = 'controlKey'
const REFRESH_SETTING = 'refreshSeconds'
const DEFAULT_REFRESH_SECONDS = 300
const MIN_REFRESH_SECONDS = 5
const MAX_INTERVAL_MS = 2_147_483_647
let stop: (() => void) | undefined

export default function activate(orca) {
  let active = true
  let snapshot = null
  let error = null
  let configured = false
  let revision = 0
  let mutation = Promise.resolve()
  let pending = null
  let login = null
  let loginController = null

  function state() {
    return { snapshot, error, configured, login }
  }

  async function publish() {
    if (!active) return
    const now = Date.now()
    let text = 'OpenDesign Go'
    let tooltip = error ?? '在右侧 OpenDesign Go 面板配置 Control Key'
    if (snapshot) {
      const { fiveHour, weekly, refreshedAt } = snapshot
      const quotas = [fiveHour, weekly].map(({ percent, resetsAt }) => {
        const reset = countdown(resetsAt, now, true)
        return reset ? `${percent}% ${reset}` : `${percent}%`
      })
      text = quotas.join(' | ') + (error ? ' · 已过期' : '')
      tooltip = [
        'OpenDesign Go',
        `5h ${fiveHour.percent}% · ${countdown(fiveHour.resetsAt, now)}`,
        `7d ${weekly.percent}% · ${countdown(weekly.resetsAt, now)}`,
        new Date(refreshedAt).toLocaleString(),
        error
      ].filter(Boolean).join('\n')
    }
    orca.panels.post('quota.updated', state())
    await orca.host.call('statusBar.update', {
      id: 'quota', text, tooltip
    }).catch(() => {})
  }

  async function refresh() {
    await mutation
    if (!active) return
    if (pending?.revision === revision) return pending.task
    const currentRevision = revision
    const task = (async () => {
      try {
        let key
        try {
          key = await orca.secrets.get(SECRET)
        } catch {
          throw new Error('无法读取 Orca 的加密密钥存储。')
        }
        if (currentRevision !== revision || !active) return
        configured = Boolean(key)
        const result = key ? await queryQuota(key) : null
        if (currentRevision !== revision || !active) return
        snapshot = result
        error = null
      } catch (failure) {
        if (currentRevision !== revision || !active) return
        error = failure.message
      }
      await publish()
    })()
    pending = { revision: currentRevision, task }
    try {
      await task
    } finally {
      if (pending?.task === task) pending = null
    }
  }

  orca.panels.handle('quota.get', () => state())
  orca.panels.handle('quota.refresh', async () => {
    await refresh()
    return state()
  })
  function cancelLogin() {
    loginController?.abort()
    loginController = null
    login = null
  }

  async function saveKey(key, signal?) {
    const change = mutation.then(async () => {
      if (!active || signal?.aborted) return null
      try {
        if (key) await orca.secrets.set(SECRET, key)
        else await orca.secrets.delete(SECRET)
      } catch {
        return '无法更新 Orca 的加密密钥存储。'
      }
      revision++
      snapshot = null
      error = null
      configured = Boolean(key)
      await publish()
      return null
    })
    mutation = change.then(() => {})
    const failure = await change
    if (!failure && !signal?.aborted) void refresh()
    return failure
  }

  orca.panels.handle('quota.configure', async ({ value }) => {
    const key = value === null ? null : normalizeKey(value)
    if (value !== null && !key) return { error: '请输入 vela_ctrl_ 开头的 Control Key。' }
    cancelLogin()
    const failure = await saveKey(key)
    if (failure) await publish()
    return { error: failure }
  })

  async function authorize(controller) {
    const { signal } = controller
    try {
      const device = await startLogin(signal)
      signal.throwIfAborted()
      login = { status: 'pending', url: device.url, userCode: device.userCode }
      await publish()
      const key = await waitForLogin(device, signal)
      signal.throwIfAborted()
      login = { status: 'saving' }
      await publish()
      const failure = await saveKey(key, signal)
      signal.throwIfAborted()
      login = failure ? { status: 'error', message: failure } : null
    } catch (failure) {
      if (signal.aborted) return
      login = { status: 'error', message: failure.message }
    } finally {
      if (loginController === controller) {
        loginController = null
        await publish()
      }
    }
  }

  orca.panels.handle('login.start', () => {
    if (loginController) return
    loginController = new AbortController()
    login = { status: 'starting' }
    void publish()
    void authorize(loginController)
  })

  orca.panels.handle('login.cancel', async () => {
    if (login?.status === 'saving') return
    cancelLogin()
    await publish()
  })

  orca.commands.register('opendesign.refresh', async () => {
    await refresh()
    return error ?? (snapshot ? 'OpenDesign Go 额度已刷新。' : '请先配置 Control Key。')
  })

  let timer: ReturnType<typeof setInterval> | undefined
  let scheduleRevision = 0

  async function scheduleRefresh() {
    const version = ++scheduleRevision
    const seconds = await orca.settings.get(REFRESH_SETTING).catch(() => undefined)
    if (!active || version !== scheduleRevision) return
    const interval = Number.isSafeInteger(seconds) ? Math.max(MIN_REFRESH_SECONDS, seconds) : DEFAULT_REFRESH_SECONDS
    clearInterval(timer)
    timer = setInterval(() => void refresh(), Math.min(interval * 1000, MAX_INTERVAL_MS))
  }

  const settingsSubscription = orca.settings.onDidChange(({ key }) => {
    if (key === REFRESH_SETTING) void scheduleRefresh()
  })
  void scheduleRefresh()
  stop = () => {
    active = false
    cancelLogin()
    settingsSubscription.dispose()
    clearInterval(timer)
  }
  void refresh()
}

export function deactivate() {
  stop?.()
  stop = undefined
}
