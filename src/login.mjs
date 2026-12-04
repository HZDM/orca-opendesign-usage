// Device authorization adapted from dsh-cost-meter and dsh-od-quota (MIT).
import { setTimeout as sleep } from 'node:timers/promises'
import { normalizeKey } from './quota.mjs'

const DEVICE = 'https://amr-api.open-design.ai/api/v1/cli/device-authorizations'
const ACTIVATION = 'https://open-design.ai/cloud/cli/activate'
const MAX_WAIT = 10 * 60_000

async function post(fetchImpl, url, body, signal) {
  const response = await fetchImpl(url, {
    method: 'POST',
    redirect: 'error',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
  })
  return { ok: response.ok, status: response.status, data: await response.json().catch(() => null) }
}

export async function startLogin(signal, fetchImpl = fetch) {
  let answer
  try {
    answer = await post(fetchImpl, DEVICE, { cliVersion: '0.0.33', host: 'orca-opendesign-usage', profile: 'prod' }, signal)
  } catch {
    throw new Error('无法连接 OpenDesign，请检查网络后重试。')
  }
  if (!answer.ok) throw new Error(`无法发起 OpenDesign 登录（HTTP ${answer.status}）。`)
  const { deviceId, deviceSecret, userCode, expiresAt, pollIntervalSeconds } = answer.data ?? {}
  if (typeof deviceId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(deviceId) ||
      typeof deviceSecret !== 'string' || !/^[A-Za-z0-9._-]{1,256}$/.test(deviceSecret) ||
      typeof userCode !== 'string' || !/^[A-Za-z0-9]{4,16}$/.test(userCode)) {
    throw new Error('OpenDesign 返回的设备授权信息不完整。')
  }

  const url = new URL(ACTIVATION)
  url.search = new URLSearchParams({ deviceId, userCode }).toString()
  const deadline = Date.now() + MAX_WAIT
  const expiry = Math.min(Date.parse(expiresAt) || deadline, deadline)
  const interval = Number(pollIntervalSeconds) * 1000
  return {
    deviceId, deviceSecret, userCode, url: url.href, expiry,
    interval: Number.isFinite(interval) && interval > 0 ? Math.max(1000, interval) : 2000
  }
}

export async function waitForLogin(device, signal, fetchImpl = fetch) {
  const url = DEVICE + '/' + encodeURIComponent(device.deviceId) + '/token'
  let interval = device.interval
  while (Date.now() < device.expiry) {
    await sleep(Math.min(interval, device.expiry - Date.now()), undefined, { signal })
    if (Date.now() >= device.expiry) break
    let answer
    try {
      answer = await post(fetchImpl, url, { deviceSecret: device.deviceSecret }, signal)
    } catch {
      signal.throwIfAborted()
      continue
    }
    signal.throwIfAborted()
    const status = String(answer.data?.status ?? '').toLowerCase()
    const key = normalizeKey(answer.data?.controlKey)
    if (answer.ok && key) return key
    if ([401, 404, 410].includes(answer.status) ||
        ['expired', 'canceled', 'cancelled', 'denied', 'rejected'].includes(status)) {
      throw new Error('OpenDesign 授权已过期或被拒绝，请重新登录。')
    }
    if (answer.status === 429 || status === 'slow_down') interval += 5000
  }
  throw new Error('等待 OpenDesign 授权超时，请重新登录。')
}
