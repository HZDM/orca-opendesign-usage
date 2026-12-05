import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countdown, normalizeKey, queryQuota } from '../src/quota.mjs'

const KEY = 'vela_ctrl_test'
const RESET = '2026-12-06T00:00:00.000Z'
const plan = {
  tier: 'go', eligible: true, workspaceId: 'test-ws', workspaceMemberId: 'test-member',
  windows: [
    { durationSeconds: 604800, remainingCredits: '0', limitCredits: '100', resetsAt: RESET },
    { durationSeconds: 18000, remainingCredits: '82000000000000000000', limitCredits: '100000000000000000000', resetsAt: null }
  ]
}

function fixture({ codingPlan = plan, status = 200, wallet = true } = {}) {
  return async (input, options) => {
    const url = new URL(input)
    assert.equal(url.origin, 'https://amr-api.open-design.ai')
    assert.equal(options.method, 'GET')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.authorization, 'Bearer ' + KEY)
    const root = '/api/v1/workspaces/'
    if (url.pathname === root + 'current') return Response.json({ activeWorkspaceId: 'test-ws' })
    assert.equal(options.headers['x-vela-workspace-id'], 'test-ws')
    if (url.pathname === root + 'test-ws/billing/preflight') return Response.json({ codingPlan, balanceUsd: '0.6375' }, { status })
    assert.equal(url.pathname, root + 'test-ws/wallet/balance')
    return Response.json(wallet ? {
      billingScopeVersion: 2, workspaceId: 'test-ws', workspaceMemberId: 'test-member', balanceUsd: '1.0001'
    } : {}, { status: wallet ? 200 : 503 })
  }
}

test('reads the Control Key contract, independent windows, and wallet', async () => {
  const { refreshedAt, ...quota } = await queryQuota(KEY, fixture())
  assert.ok(refreshedAt <= Date.now())
  assert.deepEqual(quota, {
    fiveHour: { percent: 82, resetsAt: null },
    weekly: { percent: 0, resetsAt: Date.parse(RESET) },
    balanceUsd: '1.0001'
  })
  assert.equal((await queryQuota(KEY, fixture({ wallet: false }))).balanceUsd, '0.6375')
})

test('rejects bad authentication, incomplete windows, and wrong workspace', async () => {
  await assert.rejects(queryQuota(KEY, fixture({ status: 401 })), /未获授权/)
  await assert.rejects(queryQuota(KEY, fixture({ codingPlan: { ...plan, windows: [] } })), /不完整/)
  await assert.rejects(queryQuota(KEY, fixture({ codingPlan: { ...plan, workspaceId: 'other' } })), /其他工作区/)
  await assert.rejects(queryQuota(KEY, async () => { throw Error(KEY) }), {
    message: '无法读取 OpenDesign 额度，请检查网络后重试。'
  })
  assert.equal(normalizeKey('  ' + KEY), KEY)
  assert.equal(normalizeKey('sk-model-key'), null)
})

test('uses the actual reset timestamp without inventing times or resetting quota', () => {
  assert.equal(countdown(Date.parse(RESET), Date.parse(RESET) - 90000000), '1 day 1 hour to reset')
  assert.equal(countdown(Date.parse(RESET), Date.parse(RESET) - 7260000), '2 hours 1 minute to reset')
  assert.equal(countdown(Date.parse(RESET), Date.parse(RESET)), '重置时间已到，等待刷新')
  assert.equal(countdown(null, 0), '重置时间未返回')
})
