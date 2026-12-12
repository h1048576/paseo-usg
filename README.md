# paseo-usg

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
"paseo-usg": {
  "source": "directory",
  "path": "I:\\code\\github\\paseo-usg",
  "enabled": true
}
```

修改后执行 `paseo plugin reload paseo-usg` 或重启 daemon。

## 用量页

插件在侧边栏顶部菜单区添加“用量”，点击后在右侧打开用量页，内容与 deck 的用量页一致，每个来源一个分区，带“刷新”，页面另有“刷新全部”：

| 来源 | 数据来源 |
| --- | --- |
| Codex | `~/.codex/auth.json` 的 ChatGPT 登录 + `chatgpt.com/backend-api/wham/usage`；接口不可用时读最近的会话记录（标注“会话记录”） |
| Droid | Factory `api.factory.ai/api/billing/limits`，5 小时 / 7 天 / 月度 |
| Antigravity | 执行 `agy usage --json`（需 `agy` 在 PATH 中） |
| WorkBuddy | CodeBuddy 登录信息 + 积分接口，今日与月度积分 |

打开页面时查询一次，之后每 5 分钟自动刷新（仅工作日 08:00-22:00，与 deck 相同）。

用量页的数据由插件自己的 RPC `paseo-usg.usage` 提供，不依赖 `daemon.usage.enabled`。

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
