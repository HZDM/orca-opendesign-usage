# Orca OpenDesign Go 额度监控

在 Orca 桌面端查看 OpenDesign Go 的 5 小时与 7 天剩余额度、重置倒计时、美元钱包余额和最后成功刷新时间。状态栏显示两个窗口的剩余百分比，右侧 **OpenDesign Go** 面板显示详情。额度查询失败时，当前 Worker 保留最后一次成功快照，并标记为过期。重启时从加密存储恢复密钥并重新查询。

## 安装

需要 macOS Apple Silicon 上的 Orca 桌面版 1.4.248 或更新版本，以及能从 Mac 访问的 OpenDesign Go 账号。Orca 的插件系统需要处于开启状态。

1. 在 Mac 上解压 `orca-opendesign-usage-0.3.0.zip`。
2. 打开桌面 Orca，在 Mac 的终端运行以下命令，将路径换成解压后的文件夹。安装目标通过 `--environment local` 固定为 Mac 上的 Orca。

   ```sh
   orca plugin install --environment local "/path/to/orca-opendesign-usage"
   ```

3. 审核 Orca 显示的 Worker 与加密密钥存储权限，用它输出的 `--approve` 参数重新执行安装命令。插件若处于禁用状态，在 **Settings → Plugins** 中启用。
4. 在右侧边栏选中 **OpenDesign Go**。也可从 Mac 终端打开面板。

   ```sh
   orca plugin open --environment local local.opendesign-usage --panel usage
   ```

项目和压缩包使用 `orca-opendesign-usage`。Orca 将 `orca-` 开头的清单 ID 保留给官方目录，因此本地安装 ID 是 `local.opendesign-usage`。[Orca 目录的保留名称规则](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-catalog.md#publisher-identity)

## 配置与使用

1. 在面板点击 **登录 OpenDesign**。设备码出现后，点击 **打开 OpenDesign 网页授权**，在浏览器里用你的 OpenDesign Go 账号批准登录。如果网页要求确认设备码，请对照面板上的授权码。回到 Orca 等待额度显示，无需安装 Vela CLI。
   - 已有 `vela_ctrl_` Control Key 时，也可以粘贴到密码字段并点击 **保存**。
   - 两种方式都通过 Orca 的 `secrets:own` 服务保存 Control Key，使用 macOS 钥匙串保护加密存储。网页登录返回的模型密钥不会保存。
2. 保存后立即查询，插件启动后也会立即查询，自动刷新间隔默认 300 秒。在 **Settings → Plugins → OpenDesign Go** 的插件设置中修改 **自动刷新间隔（秒）**，输入最小 5 的整数。保存后按新间隔重新计时，无需重启。可点 **刷新**，或运行命令面板中的 **OpenDesign Go: Refresh quota**。倒计时使用 API 给出的时间戳，API 未返回时间时显示对应状态。
3. 状态栏按钮用于展开或收起右侧边栏。右栏已显示其他面板时，使用右侧图标选择 **OpenDesign Go**。

Worker 随 Mac 上的桌面插件服务启动。即使工作区位于远程 Ubuntu，额度请求也由 Mac 直接发给 OpenDesign 控制面，远程机无需插件或密钥。[Orca 桌面插件初始化源码](https://github.com/stablyai/orca/blob/main/src/main/startup/plugin-startup/main-process-plugins.ts) · [Orca Host API](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-host-api.md)

## 卸载

在面板点击 **清除密钥**，然后从 **Settings → Plugins** 卸载 OpenDesign Go，也可以在 Mac 的终端运行：

```sh
orca plugin uninstall --environment local local.opendesign-usage
```

## 接口与实现来源

网页登录使用 OpenDesign 的设备授权。Worker 向 `POST /cli/device-authorizations` 获取设备码，在官方网页授权期间轮询 `POST /cli/device-authorizations/{deviceId}/token`。浏览器用于批准，Worker 收到并保存 Control Key。设备密钥和返回的模型密钥都留在 Worker 内。[设备授权实测与参考实现](https://github.com/Han-1413141/dsh-cost-meter/blob/master/docs/opendesign-billing.md)

额度查询都是发往 `https://amr-api.open-design.ai/api/v1` 的 GET，请求头使用 `Authorization: Bearer <Control Key>`。先用 `/workspaces/current` 获取 `activeWorkspaceId` 或 `workspaceId`。接下来的请求在路径和 `x-vela-workspace-id` 头中都携带工作区 ID。

| 路径（工作区下） | 接口证据与用途 |
| --- | --- |
| `/billing/preflight` | 公开账号实测 Control Key 返回 200。读取 `codingPlan.windows` 中 `durationSeconds` 为 18000 和 604800 的两条记录，按 `remainingCredits / limitCredits` 算剩余百分比，使用 `resetsAt` 做倒计时。确认 `tier=go` 且 `eligible=true`。 |
| `/wallet/balance` | 公开账号实测 Control Key 返回 200。使用匹配工作区和成员的 `billingScopeVersion: 2` 响应中的 `balanceUsd`。接口不可用时使用 preflight 返回的 `balanceUsd`。 |
| `/billing/coding-plan-usage` | 同一 Control Key 的公开实测结果为 401。DSH Subusage 的控制台会话 Cookie 路径实测可读取扁平窗口响应。本插件只使用 Control Key 路径。 |

本插件沿用 DSH OpenDesign Quota 的当前工作区解析和按剩余积分计算百分比的方法，适配 DSH Cost Meter 的 Control Key 请求与钱包契约，采用 Orca Quota 的状态栏、Worker、组件面板和加密存储用法。DSH Subusage 作为 Cookie 接口契约的交叉参考。上述参考项目与 Orca 源码均为 MIT，移植部分的许可证保存在 `licenses/`。

- [Orca 插件文档](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md) · [Orca Quota](https://github.com/dinhkarate/orca-quota/tree/bca180c)
- [OpenDesign Quota](https://github.com/WuWei-Peng/dsh-od-quota/tree/1b5b27d) · [DSH Subusage](https://github.com/KouzakiUmi/dsh-subusage/tree/57ebf2e)
- [Control Key 真实账号实测 #313](https://github.com/Han-1413141/dsh-cost-meter/issues/313) · [DSH Cost Meter 现有客户端](https://github.com/Han-1413141/dsh-cost-meter/blob/fcbf45d/lib/opendesign.js)

## 测试与打包

在已安装完整 Orca 桌面版的开发机上执行：

```sh
orca plugin validate .
orca plugin check .
orca plugin test .
./scripts/package.sh
```

打包脚本需要 Node.js 和 `zip`。源码中的 TS 与 TSX 由 Orca 加载，无需安装运行时依赖。包内包含完整运行源码，项目根目录另有测试和打包脚本。

开发验证使用 Orca CLI 1.4.281 校验清单，并通过 Orca 官方测试运行时运行面板与核心测试。当前开发环境的 Linux 服务端不提供插件安装服务，已确认发起设备授权的真实接口返回 HTTP 201，尚需在 macOS 桌面端用真实账号完成网页登录和额度联调。联调时在启用插件后对照 OpenDesign 控制台的额度和重置时间，手动刷新，等待一次自动刷新，连接远程 Ubuntu 后再刷新，最后重启 Orca 确认密钥恢复并验证卸载。
