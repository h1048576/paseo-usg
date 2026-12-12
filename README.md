# paseo-usage

Paseo 插件：为 Factory（Droid）提供用量来源，在 Paseo 的用量面板中显示 5 小时、每周、每月三个窗口的剩余额度。数据来源与 deck 的 Droid 用量一致（`https://api.factory.ai/api/billing/limits`）。

Paseo 已内置 Codex、Claude 等用量来源，所以这里只补 Factory。

## 前置条件

- Paseo >= 0.16.0。
- 在 `~/.paseo/config.json` 中启用用量功能：`daemon.usage.enabled: true`。
- Factory API Key 满足以下任一条件：
  - daemon 进程环境变量中有 `FACTORY_API_KEY`；
  - `config.json` 的 `agents.providers.<id>.env` 中有 `FACTORY_API_KEY`（变量名两端的空格会被忽略）。

## 安装

```powershell
# 从 GitHub 安装
paseo plugin install git:h1048576/paseo-usg

# 或从本地目录安装
paseo plugin install I:\code\github\paseo-usg
```

也可以在 `config.json` 的 `plugins` 中添加：

```json
"factory-usage-source": {
  "source": "directory",
  "path": "I:\\code\\github\\paseo-usg",
  "enabled": true
}
```

修改后执行 `paseo plugin reload factory-usage-source` 或重启 daemon。

## 侧边栏

插件在侧边栏底部添加一行 `Factory 5h 83% | wk 62%`（剩余额度，每分钟刷新）。点击后弹出详情：三个窗口的剩余百分比、进度条和重置时间。

侧边栏数据由插件自己的 RPC `factory-usage.get` 提供（服务端缓存 30 秒），不依赖 `daemon.usage.enabled`。

## 行为

- 窗口：`5h`、`wk`（5 小时与每周默认进入摘要），`mo`（每月）。
- 重置时间取自接口的 `windowEnd`。
- 401/403 显示为登录被拒绝；接口无任何窗口时显示无额度。
- 插件只保存 Key 的位置（环境变量名或 provider id），不保存 Key 本身。账号标识为 Key 的 SHA-256。

## 开发

```powershell
npm install
npm run typecheck
```
