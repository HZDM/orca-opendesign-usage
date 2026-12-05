import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from '../src/panel'

test('panel shows quota, refreshes, and clears the masked input after saving', async () => {
  const fresh = {
    configured: true, error: null,
    snapshot: {
      fiveHour: { percent: 82, resetsAt: Date.now() + 3600000 },
      weekly: { percent: 64, resetsAt: null },
      balanceUsd: '0.6375', refreshedAt: Date.now()
    }
  }
  const host = mockHost({ requests: {
    'quota.get': fresh,
    'quota.refresh': { ...fresh, error: '网络错误' },
    'quota.configure': ({ value }) => ({ error: value === 'vela_ctrl_test' ? null : '无效密钥' })
  } })
  const view = await mount(panel, { host })
  try {
    assert.ok(view.find({ text: '82%' }))
    assert.ok(view.find({ text: '64%' }))
    assert.ok(view.find({ text: '$0.6375' }))
    assert.ok(view.find({ text: /to reset/ }))
    await view.press({ text: '刷新' })
    assert.ok(view.find({ text: /数据已过期/ }))
    const key = { label: '更换 Control Key' }
    await view.type(key, 'vela_ctrl_test')
    await view.press({ text: '保存' })
    assert.equal(view.valueOf(key), '')
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
  } finally {
    await view.unmount()
  }
})

test('device login opens the authorization page from a user click and can be canceled', async () => {
  const url = 'https://open-design.ai/cloud/cli/activate?deviceId=test&userCode=ABC123'
  const host = mockHost({
    requests: {
      'quota.get': { configured: false, login: null },
      'login.start': null,
      'login.cancel': null
    },
    results: { 'shell.openExternal': { opened: true } }
  })
  const view = await mount(panel, { host })
  try {
    await view.press({ text: '登录 OpenDesign' })
    assert.ok(host.callsOf('plugin.request').some(call => call.name === 'login.start'))
    await view.post('quota.updated', { configured: false, login: { status: 'pending', userCode: 'ABC123', url } })
    await view.press({ text: '打开 OpenDesign 网页授权' })
    assert.equal(host.callsOf('shell.openExternal').at(-1).url, url)
    await view.press({ text: '取消登录' })
    assert.ok(host.callsOf('plugin.request').some(call => call.name === 'login.cancel'))
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
  } finally {
    await view.unmount()
  }
})
