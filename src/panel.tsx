// Uses Orca's native themed components, following the orca-quota panel pattern.
import { atom, Button, Heading, Input, plugin, read, Row, set, shell, Stack, Text } from 'orca'
import { countdown } from './quota.mjs'

const current = atom(null)
const draft = atom('')
const message = atom('')
const busy = atom(false)
const now = atom(Date.now())

export function setup(ctx) {
  let receivedUpdate = false
  set(draft, '')
  set(now, Date.now())
  const timer = setInterval(() => set(now, Date.now()), 10000)
  ctx.subscriptions.push(
    { dispose: () => clearInterval(timer) },
    plugin.on('quota.updated', state => {
      receivedUpdate = true
      set(current, state)
    })
  )
  void plugin.request('quota.get').then(state => {
    if (!receivedUpdate) set(current, state)
  }).catch(() => set(message, '无法连接额度监控插件。'))
}

async function run(action) {
  if (read(busy)) return
  set(busy, true)
  set(message, '')
  try {
    await action()
  } catch {
    set(message, '插件操作失败，请重试。')
  } finally {
    set(busy, false)
  }
}

function configure(value) {
  return run(async () => {
    const result = await plugin.request('quota.configure', { value })
    if (result.error) set(message, result.error)
    else set(draft, '')
  })
}

export default function Panel() {
  const state = read(current)
  const pending = read(busy)
  const snapshot = state?.snapshot
  const login = state?.login
  const authorizing = login && login.status !== 'error'
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>OpenDesign Go</Heading>
        <Button size="sm" disabled={pending} onPress={() => run(async () => {
          set(current, await plugin.request('quota.refresh', {}, { timeoutMs: 20000 }))
        })}>刷新</Button>
      </Row>
      {state?.error ? <Text>{(snapshot ? '数据已过期 · ' : '') + state.error}</Text> : null}
      {snapshot ? (
        <Stack gap="sm">
          <Row justify="between"><Text>5 小时剩余</Text><Text>{snapshot.fiveHour.percent + '%'}</Text></Row>
          <Text size="xs" muted>{countdown(snapshot.fiveHour.resetsAt, read(now))}</Text>
          <Row justify="between"><Text>7 天剩余</Text><Text>{snapshot.weekly.percent + '%'}</Text></Row>
          <Text size="xs" muted>{countdown(snapshot.weekly.resetsAt, read(now))}</Text>
          <Row justify="between">
            <Text>钱包余额</Text><Text>{snapshot.balanceUsd === null ? '暂不可用' : '$' + snapshot.balanceUsd}</Text>
          </Row>
          <Text size="xs" muted>最后刷新 {new Date(snapshot.refreshedAt).toLocaleString()}</Text>
        </Stack>
      ) : state?.error ? null : <Text muted>{state?.configured ? '正在读取额度…' : state ? '请配置 Control Key。' : '正在连接插件…'}</Text>}
      <Stack gap="sm">
        {login?.status === 'pending' ? (
          <>
            <Text>授权码 {login.userCode}</Text>
            <Button disabled={pending} onPress={() => run(async () => {
              await shell.openExternal(login.url)
            })}>打开 OpenDesign 网页授权</Button>
          </>
        ) : null}
        {login?.status === 'starting' ? <Text muted>正在请求授权码…</Text> : null}
        {login?.status === 'saving' ? <Text muted>正在保存登录凭据…</Text> : null}
        {login?.status === 'error' ? <Text>{login.message}</Text> : null}
        {authorizing ? (
          <Button variant="ghost" disabled={pending || login.status === 'saving'} onPress={() => run(
            () => plugin.request('login.cancel')
          )}>取消登录</Button>
        ) : (
          <Button disabled={pending || !state} onPress={() => run(
            () => plugin.request('login.start')
          )}>登录 OpenDesign</Button>
        )}
      </Stack>
      <Input label={state?.configured ? '更换 Control Key' : 'Control Key'} type="password"
        value={read(draft)} disabled={pending || Boolean(authorizing)} onChange={value => set(draft, value)} />
      <Row gap="sm">
        <Button disabled={pending || Boolean(authorizing) || !read(draft).trim()} onPress={() => configure(read(draft))}>保存</Button>
        {state?.configured ? <Button variant="ghost" disabled={pending || Boolean(authorizing)} onPress={() => configure(null)}>清除密钥</Button> : null}
      </Row>
      {read(message) ? <Text>{read(message)}</Text> : null}
    </Stack>
  )
}
