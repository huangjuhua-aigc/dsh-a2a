# 0.6.0 本地发布验收（2026-11-24）

环境：Windows 本机，原生 Microsandbox 0.7.11；双实例 Relay 使用本机 Docker 中的独立 PostgreSQL 和 Redis。测试没有使用生产数据库或主人资料目录。

| 检查 | 结果 |
| --- | --- |
| 插件 Vitest | 271 通过，3 跳过 |
| 日历核心回归 | 16 通过 |
| Relay 单元及部署配置 | 19 通过 |
| PostgreSQL/Redis 双实例 Relay | 8 通过 |
| Connector、调用技能与 Relay 集成 | 50 通过 |
| Portal 后端 | 35 通过；可选首次安装测试单独执行并通过 |
| Portal Playwright UI | 57 通过 |
| 0.6.0 真实安装包首次安装 | 独立 DSH profile 安装、沙箱准备及缓存复用通过 |
| 发布检查 | 插件和 Portal 类型检查、构建、版本一致性、仅声明运行依赖的包导入通过 |

原生 VM 验证了公共资料的新增、覆盖、删除、重命名等操作被拒绝，主人原件不变；私有工作区可增删改查且跨访客不可见，停止及重建后保留。还验证了公共快照内容去重、旧副本迁移和私有硬链接拒绝。

文件交付测试实际经过 DSH 调度、原生 VM、Relay、Connector 和调用技能，验证合成图片/视频/文本的分段下载、SHA-256、跨访客拒绝、重启后授权保留，以及旧 Connector 返回不支持文件下载时普通聊天继续工作。模型输出使用确定性适配器；本次不是外部真实模型或公网部署验收。

跳过项：2 项旧 Docker 执行器测试、1 项真实等待 10 分钟的生命周期测试。Microsandbox 的暂停、停止及持久化另有受控计时配合真实 VM 的验证。本次未访问真实 Google/飞书日历。

发布前另验证 Portal 自动升级 0.4.1/0.5.0，修复缺失文件交付组件的安装，并确认只读模式不会加载 VM。

复现命令见[文件交付说明](file-delivery.md)及各仓库测试脚本。真实首次安装在 Talk2MyAgent 的 `packages/a2a-host` 下执行：

```powershell
$env:A2A_HOST_RUNTIME_TEST='1'
$env:A2A_PLUGIN_SOURCE='<已打包的 dsh-a2a-server-0.6.0.tgz 完整路径>'
# 可选：复用已经准备好的沙箱运行时缓存
$env:A2A_SANDBOX_HOME='<本机 sandbox-runtime 完整路径>'
node --import tsx --test tests/visitor-runtime.integration.test.ts
```

该测试创建并清理自己的临时 DSH profile，不改动正在使用的 Agent。
