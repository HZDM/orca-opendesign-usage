import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import activate, { deactivate } from '../src/worker.ts'

test('worker refreshes on startup, applies the polling interval, keeps stale data, and restores the key', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let secret = null
  let status = 200
  let refreshSeconds
  let settingsChanged
  const handlers = new Map()
  const commands = new Map()
  const statusUpdates = []
  const notifications = []
  let notify
  const nextUpdate = () => new Promise(resolve => { notify = resolve })
  const fetchMock = t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/current')) return Response.json({ workspaceId: 'ws' }, { status })
    if (url.endsWith('/wallet/balance')) return Response.json({}, { status: 404 })
    return Response.json({ codingPlan: {
      eligible: true, tier: 'go',
      windows: [18000, 604800].map(durationSeconds => ({
        durationSeconds, remainingCredits: '82', limitCredits: '100',
        resetsAt: new Date(Date.now() + (durationSeconds === 604800 ? 49.5 : 4.5) * 3600000).toISOString()
      }))
    } })
  })
  const orca = {
    commands: { register: (name, fn) => commands.set(name, fn) },
    host: { call: async (_method, value) => statusUpdates.push(value) },
    panels: {
      handle: (name, fn) => handlers.set(name, fn),
      post: (_event, state) => { notifications.push(state); notify?.(state) }
    },
    settings: {
      get: async () => refreshSeconds,
      onDidChange: listener => {
        settingsChanged = listener
        return { dispose: () => { settingsChanged = undefined } }
      }
    },
    secrets: {
      get: async () => secret,
      set: async (_name, value) => { secret = value },
      delete: async () => { secret = null }
    }
  }
  t.after(deactivate)

  const startup = nextUpdate()
  activate(orca)
  assert.equal((await startup).configured, false)
  assert.equal(fetchMock.mock.callCount(), 0)

  assert.deepEqual(await handlers.get('quota.configure')({ value: 'vela_ctrl_test' }), { error: null })
  const initial = await handlers.get('quota.refresh')()
  assert.equal(initial.snapshot.fiveHour.percent, 82)
  assert.equal(fetchMock.mock.callCount(), 3)
  assert.equal(statusUpdates.at(-1).text, '82% 4h 30m | 82% 2d 1h')
  assert.match(statusUpdates.at(-1).tooltip, /5h 82% · 4 hours 30 minutes to reset/)
  assert.match(statusUpdates.at(-1).tooltip, /7d 82% · 2 days 1 hour to reset/)

  status = 401
  const polled = nextUpdate()
  t.mock.timers.tick(300000)
  const stale = await polled
  assert.equal(stale.snapshot, initial.snapshot)
  assert.match(stale.error, /未获授权/)
  assert.match(statusUpdates.at(-1).text, /已过期/)
  assert.match(statusUpdates.at(-1).tooltip, /未获授权/)
  assert.match(await commands.get('opendesign.refresh')(), /未获授权/)

  refreshSeconds = 5
  settingsChanged({ key: 'refreshSeconds' })
  await new Promise(resolve => setImmediate(resolve))
  const beforeFastPoll = fetchMock.mock.callCount()
  t.mock.timers.tick(4999)
  assert.equal(fetchMock.mock.callCount(), beforeFastPoll)
  const fastPoll = nextUpdate()
  t.mock.timers.tick(1)
  await fastPoll
  assert.equal(fetchMock.mock.callCount(), beforeFastPoll + 1)

  deactivate()
  status = 200
  const restarted = nextUpdate()
  activate(orca)
  assert.equal((await restarted).snapshot.weekly.percent, 82)

  await handlers.get('quota.configure')({ value: null })
  assert.equal(secret, null)
  assert.equal((await handlers.get('quota.refresh')()).snapshot, null)
  assert.doesNotMatch(JSON.stringify({ notifications, statusUpdates }), /vela_ctrl_test/)
})

test('device login keeps the device secret and model key private and saves only the Control Key', async t => {
  const handlers = new Map()
  const writes = []
  const published = []
  let secret = null
  let receive
  const updates = new Set()
  function until(predicate) {
    return new Promise(resolve => {
      const listener = state => {
        if (!predicate(state)) return
        updates.delete(listener)
        resolve(state)
      }
      updates.add(listener)
    })
  }
  const tokenRequested = new Promise(resolve => { receive = resolve })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/device-authorizations')) return Response.json({
      deviceId: 'test-device', deviceSecret: 'private-device-secret', userCode: 'ABC123', pollIntervalSeconds: 1
    })
    if (url.endsWith('/test-device/token')) {
      assert.equal(options.redirect, 'error')
      assert.deepEqual(JSON.parse(options.body), { deviceSecret: 'private-device-secret' })
      receive()
      return Response.json({ controlKey: 'vela_ctrl_test', runtimeKey: 'private-runtime-key' })
    }
    return Response.json({}, { status: 403 })
  })
  const orca = {
    commands: { register() {} },
    host: { call: async () => {} },
    panels: {
      handle: (name, fn) => handlers.set(name, fn),
      post: (_event, state) => { published.push(state); for (const listener of updates) listener(state) }
    },
    settings: {
      get: async () => 300,
      onDidChange: () => ({ dispose() {} })
    },
    secrets: {
      get: async () => secret,
      set: async (name, value) => { writes.push([name, value]); secret = value }
    }
  }
  t.after(deactivate)
  activate(orca)

  const canceledPending = until(state => state.login?.status === 'pending')
  handlers.get('login.start')()
  await canceledPending
  await handlers.get('login.cancel')()
  assert.equal(handlers.get('quota.get')().login, null)
  assert.deepEqual(writes, [])

  const pending = until(state => state.login?.status === 'pending')
  handlers.get('login.start')()
  const { login } = await pending
  assert.equal(login.userCode, 'ABC123')
  assert.equal(new URL(login.url).origin, 'https://open-design.ai')
  const approved = until(state => state.configured && state.login === null)
  await tokenRequested
  await approved
  assert.deepEqual(writes, [['controlKey', 'vela_ctrl_test']])
  assert.doesNotMatch(JSON.stringify(published), /private-device-secret|private-runtime-key|vela_ctrl_test/)
})
