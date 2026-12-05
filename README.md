# Orca OpenDesign Go 额度监控

Orca 状态栏从左到右显示 OpenDesign Go 的 5 小时和 7 天剩余额度百分比及重置倒计时，例如 `82% 4h 19m | 64% 5d 21h`。右侧面板还会显示钱包余额和最后成功刷新时间。

![Orca 右侧额度面板与底部状态栏](https://raw.githubusercontent.com/HZDM/orca-opendesign-usage/master/assets/opendesign-usage-redacted.png)

## 安装

需要 Orca 桌面版 **1.4.248 或更新版本**，并启用插件系统。目前仅在 **macOS** 上测试通过。

打开 Orca，在运行桌面客户端的机器上执行：

```sh
orca plugin install --environment local HZDM/orca-opendesign-usage@v0.3.1
```

也可以从 [GitHub Release](https://github.com/HZDM/orca-opendesign-usage/releases/tag/v0.3.1) 下载 ZIP，解压后把上述安装命令中的仓库名换成插件文件夹路径。按 Orca 提示审核权限并重新执行它给出的批准命令，然后在右侧边栏打开 **OpenDesign Go**。

## 登录与刷新

1. 点击 **登录 OpenDesign**。授权码出现后，点击 **打开 OpenDesign 网页授权**，在浏览器中用你的 OpenDesign Go 账号完成授权。插件会在 Orca 的加密存储中保存 Control Key 并立即查询，无需安装 Vela CLI。已有 `vela_ctrl_` Control Key 也可以直接粘贴并保存。
2. 自动刷新默认每 **300 秒**一次。在 **Settings → Plugins → OpenDesign Go** 中修改 **自动刷新间隔（秒）**，最小 **5 秒**，保存后生效。也可以点击面板中的 **刷新**。
3. 查询失败时，面板保留上次成功的数据并标记为过期。重启 Orca 后会恢复已保存的密钥并重新查询。

额度查询由 Orca 桌面客户端发出。连接远程工作区时，远程机器无需安装插件或配置密钥。

## 卸载

在面板点击 **清除密钥**，然后在 **Settings → Plugins** 中卸载 OpenDesign Go。也可以用以下命令卸载从 GitHub 安装的版本。如果是从本地 ZIP 安装，将 ID 换成 `local.opendesign-usage`。

```sh
orca plugin uninstall --environment local hzdm.opendesign-usage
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
