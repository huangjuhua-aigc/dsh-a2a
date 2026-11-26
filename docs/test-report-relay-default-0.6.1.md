# 默认中继与 0.6.1 发布验证

日期：2026-11-26（Asia/Shanghai）。

本次将配套 Talk2MyAgent Portal 的默认 Relay 改为 `https://relay.huangjuhua.cn`，更新中英文说明及默认安装源 `dsh-a2a-server@^0.6.1`。npm 插件本次仅更新版本标识与文档，不改变协议、访客权限或沙箱实现。Portal 仍接受兼容的 0.6.0 已安装运行时，不因文档补丁强制重装。

新 Relay 独立保存注册信息，旧默认服务的地址和设备密钥不会迁移。显式自定义 host 仍被保留；环境变量覆盖和显式空值禁用仍有效。使用新默认服务需重新获取地址和邀请。本机管理页地址不变。

## 自动化结果

| 检查 | 结果 |
| --- | --- |
| Server `pnpm typecheck`、`pnpm test`、`pnpm test:package` | 类型检查、258 项常规 Vitest、16 项日历核心测试、构建及仅声明依赖的导入验证通过 |
| 真实 Microsandbox 与文件交付集成补跑 | 13 项通过：公共只读、私有可写、跨访客拒绝、持久化、动态访客隔离、DSH → Relay → Connector → 调用技能下载 |
| Portal `pnpm test:all` | 35 项后端测试、类型检查、Web 构建、59 项 Playwright UI 测试通过 |
| 打包后的首次安装 | 0.6.1 tgz 在独立临时 DSH profile 中安装成功，沙箱环境准备及缓存复用成功，1 项通过 |
| Relay `pnpm test` | 20 项通过，包括独立 namespace 与镜像凭据引用 |
| 公网 `scripts/smoke-public.mjs` | 新域名 HTTPS、健康检查、保留测试编号、WSS、名片地址改写、UTF-8 SSE、认证文件 GET/HEAD/Range、重连不重放通过；测试发布结束后关闭 |

新增 UI 用例验证管理页与新建向导均显示新的默认地址、页面加载不自动注册，以及已保存旧自定义 host 在查看和保存后仍保持不变。已有 UI 集成用例验证注册、邀请、调用技能聊天及自定义中继。

常规测试中默认跳过的原生沙箱和文件链路已单独开启补跑，因此共 271 项 Vitest 通过。保留跳过两项旧 Docker 用例与一项真实等待 10 分钟的计时用例；生命周期通过受控时钟驱动真实 VM 验证。Portal 默认跳过的首次安装用例也已针对本次 tgz 单独补跑。

公网验收使用真实网络、Connector 和部署服务，但上游回复及文件为合成数据；不代表本次调用了外部模型或真实日历。未重启线上 Relay，未迁移用户 Agent，未更改用户资料。长时空闲观测与集群重启恢复不在本次复跑范围。

## 复跑关键参数

集成检查同时设置 `A2A_RELAY_SOURCE` 和 `A2A_CONNECTOR_SOURCE`；真实沙箱补跑另设 `A2A_MICROSANDBOX_TEST=1`，可用 `A2A_MSB_TEST_RUNTIME` 指向本机缓存。

Portal 测试设置 `A2A_PLUGIN_SOURCE` 指向已构建插件源码；首次安装改为待发布 tgz，并设置 `A2A_HOST_RUNTIME_TEST=1`。所有测试使用独立临时配置与合成访客凭据。

公网脚本设置 `RELAY_QA_ORIGIN=https://relay.huangjuhua.cn`、`A2A_CONNECTOR_SOURCE`、私有 `RELAY_QA_STATE_FILE` 与报告路径；本次复用之前关闭的 QA 身份，不设置 `RELAY_QA_KUBECONFIG`，因此不会重启集群工作负载。设备凭据不进入仓库。

待发布包 SHA-512：

```text
sha512-wL/tmnFVoZS2RscWlQmzPsFrj9vwbVxCU+ZHewTfiQ0W88GHNIz9yuXRpKXeRLnKdGws5GZkQ4jRQpM1WO969Q==
```
