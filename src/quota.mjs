// Control-plane request sequence adapted from dsh-od-quota and dsh-cost-meter (MIT).
const BASE = 'https://amr-api.open-design.ai/api/v1'
const WORKSPACE_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/
const CREDIT = /^\d{1,80}$/
const USD = /^-?\d{1,12}(?:\.\d{1,12})?$/

export function normalizeKey(value) {
  if (typeof value !== 'string') return null
  const key = value.trim()
  return /^vela_ctrl_[A-Za-z0-9._~+/=-]+$/.test(key) ? key : null
}

class QuotaError extends Error {}

function parseWindow(windows, durationSeconds) {
  const matches = windows.filter(row => row?.durationSeconds === durationSeconds)
  const row = matches[0]
  if (matches.length !== 1 || ![row.remainingCredits, row.limitCredits].every(
    value => typeof value === 'string' && CREDIT.test(value)
  )) throw new QuotaError('OpenDesign 返回的额度窗口不完整。')

  const remaining = BigInt(row.remainingCredits)
  const limit = BigInt(row.limitCredits)
  if (limit === 0n || remaining > limit) throw new QuotaError('OpenDesign 返回的额度无效。')

  const resetsAt = typeof row.resetsAt === 'string' ? Date.parse(row.resetsAt) : NaN
  if (row.resetsAt != null && !Number.isFinite(resetsAt)) {
    throw new QuotaError('OpenDesign 返回的重置时间无效。')
  }
  return { percent: Number((remaining * 10000n + limit / 2n) / limit) / 100, resetsAt: Number.isFinite(resetsAt) ? resetsAt : null }
}

function balanceOf(value) {
  return typeof value === 'string' && USD.test(value) ? value : null
}

export async function queryQuota(key, fetchImpl = fetch) {
  async function get(path, workspace) {
    const response = await fetchImpl(BASE + path, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        accept: 'application/json',
        authorization: 'Bearer ' + key,
        ...(workspace ? { 'x-vela-workspace-id': workspace } : {})
      }
    })
    if (!response.ok) {
      if (response.status === 401) throw new QuotaError('Control Key 未获授权或已失效。')
      if (response.status === 403) throw new QuotaError('当前工作区拒绝额度查询。')
      throw new QuotaError(`OpenDesign 返回 HTTP ${response.status}。`)
    }
    return response.json()
  }

  try {
    const current = await get('/workspaces/current')
    const workspace = current?.activeWorkspaceId ?? current?.workspaceId
    if (typeof workspace !== 'string' || !WORKSPACE_ID.test(workspace)) {
      throw new QuotaError('OpenDesign 未返回有效的当前工作区。')
    }

    const path = '/workspaces/' + encodeURIComponent(workspace)
    const [preflight, wallet] = await Promise.all([
      get(path + '/billing/preflight', workspace),
      get(path + '/wallet/balance', workspace).catch(() => null)
    ])
    const plan = preflight?.codingPlan
    if ([preflight?.workspaceId, plan?.workspaceId].some(id => id !== undefined && id !== workspace)) {
      throw new QuotaError('OpenDesign 返回的额度属于其他工作区。')
    }
    if (plan?.tier !== 'go' || plan.eligible !== true) {
      throw new QuotaError('当前工作区没有可用的 OpenDesign Go 套餐。')
    }
    if (!Array.isArray(plan.windows)) throw new QuotaError('OpenDesign 未返回额度窗口。')

    if (preflight.workspaceMemberId !== undefined && plan.workspaceMemberId !== undefined &&
        preflight.workspaceMemberId !== plan.workspaceMemberId) {
      throw new QuotaError('OpenDesign 返回的额度工作区成员不一致。')
    }
    const member = preflight.workspaceMemberId ?? plan.workspaceMemberId
    const walletMatches = wallet?.billingScopeVersion === 2 && wallet.workspaceId === workspace &&
      typeof wallet.workspaceMemberId === 'string' && WORKSPACE_ID.test(wallet.workspaceMemberId) &&
      (member === undefined || wallet.workspaceMemberId === member)
    return {
      fiveHour: parseWindow(plan.windows, 18000),
      weekly: parseWindow(plan.windows, 604800),
      balanceUsd: (walletMatches ? balanceOf(wallet.balanceUsd) : null) ?? balanceOf(preflight.balanceUsd),
      refreshedAt: Date.now()
    }
  } catch (error) {
    // Never forward upstream response bodies or native fetch exception messages.
    throw new Error(error instanceof QuotaError ? error.message : '无法读取 OpenDesign 额度，请检查网络后重试。')
  }
}

export function countdown(resetsAt, now, compact = false) {
  if (resetsAt === null) return compact ? '' : '重置时间未返回'
  if (resetsAt <= now) return compact ? '0m' : '重置时间已到，等待刷新'
  const minutes = Math.ceil((resetsAt - now) / 60000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor(minutes / 60) % 24
  const remainingMinutes = minutes % 60
  if (compact) {
    if (days) return `${days}d ${hours}h`
    return hours ? `${hours}h ${remainingMinutes}m` : `${remainingMinutes}m`
  }
  const hourLabel = `${hours} ${hours === 1 ? 'hour' : 'hours'}`
  if (days) return `${days} ${days === 1 ? 'day' : 'days'} ${hourLabel} to reset`
  const minuteLabel = `${remainingMinutes} ${remainingMinutes === 1 ? 'minute' : 'minutes'}`
  return `${hours ? hourLabel + ' ' : ''}${minuteLabel} to reset`
}
