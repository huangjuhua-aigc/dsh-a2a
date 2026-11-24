# 文件交付：present 与受控下载

[English](file-delivery.en.md) · [简体中文](file-delivery.md)

本功能在 Microsandbox 执行模式下提供 `present` 工具，沿用 DSH 的输入和 `deliverables/presented` 事件形式。A2A 适配器在访客 VM 内解析路径，读取不可变文件快照并生成下载授权；它不是把原生工具的宿主机任意路径直接暴露出去。

```json
{"files":[{"path":"/source/介绍.pdf","description":"公共介绍"},{"path":"/work/报告.docx","description":"你的报告"}]}
```

相对路径以 `/work` 为根。公共资料 `/source` 只读：不能新增文件或目录，不能覆盖、删除、重命名或修改属性；允许读取和发送。私有 `/work` 只属于当前已认证访客，可供未来受控写入/执行工具增删改。其他访客目录、后端记录、宿主机文件不挂载。`present` 本身不会修改任何源文件，也不自动开启 Python、Shell 或写入工具。非 Microsandbox 模式暂不注册此工具。

公开源文件先按内容复制成与原件不同的文件，再在同一个 Agent 的后端快照池中共用。每位访客保留一个只读目录视图，视图内文件用受控硬链接引用快照池；相同目录、相同版本只有一份文件内容，不按访客重复占用完整文件空间。原始资料和私有文件不参与这些硬链接。源目录中符号链接仍拒绝，私有工作区中硬链接仍拒绝。资料变更生成新版本，旧视图切换后回收无引用版本。目录条目仍有少量开销，尚在使用的不同版本会并存。

`present` 完成导出、且 DSH 接受工具结果后，A2A 任务增加文件 artifact，含 `artifactId`、文件名、MIME、SHA-256、字节数、到期时间和 URL。不把源路径当成下载参数。已有源文件以后被修改或删除，不会改变已交付的快照。

- 本地下载：`GET/HEAD <A2A RPC 地址>/files/<artifactId>`。
- 中继下载：`GET/HEAD https://relay.example/r/<Agent编号>/a2a/files/<artifactId>`。
- 每次请求都使用原访客的 `Authorization: Bearer …`。文件 ID 不是访问凭据；其他访客即使知道 ID 也得到 404。
- 公共文件也按本次任务签发访客下载授权。不同授权可以引用同一份内容，但不能互相使用 ID。
- 下载不扣聊天轮数；公开访问被关闭或凭据失效后会拒绝下载。令牌不放进 URL。
- 支持单段 `Range`、`If-Range`、`ETag`、`Content-Length`、附件下载响应头。响应采用分块流和背压，断开会取消本地读取。

文件保存在本机后端状态目录的 `files/` 中，聊天记录和该目录都不挂给访客。相同字节只存一份，授权单独保存。默认每个任务最多 8 个文件、单文件 256 MiB、后端交付存储上限 2 GiB、最多 1024 个有效授权，保留 7 天；启动或下一次交付时回收过期授权及无引用内容。访客私有磁盘的原文件不随交付过期删除。备份应包括后端状态目录。

下载不需要唤醒 VM，但本机 Agent 和 Connector 必须在线。Relay 和跨实例 Redis 消息通道只转发字节，不提供云端文件存储或离线下载。Relay 终止 HTTPS，因此这不是对 Relay 运营方隐藏内容的端到端加密。

## 访客端

新版调用技能会显示文件 ID。保存到访客自己的磁盘：

```sh
node ~/.agents/skills/a2a/bin/a2a.mjs download <联系人> <文件ID> <本机保存路径>
```

CLI 只请求通讯录保存的 RPC 地址下的文件接口，不向模型返回的任意地址发送 Token；按 1 MiB Range 分段下载并校验 SHA-256，不覆盖已有文件。下载失败可以再次执行下载，不要重新发送生成文件的聊天请求。浏览器直接打开 URL 不会自动携带访客 Token。文本、图片、视频等都作为原始字节传输；本功能不转换内容，也尚未实现访客上传。

## 更新与测试

先更新 Relay，再更新并重启 Connector，然后更新插件和调用技能。新 Relay 对未声明文件能力的旧 Connector 返回 501，普通聊天保留；旧 Relay 不认识下载路由。独立部署需把插件的 `publicUrl` 配成已登记的完整公网 RPC 地址，通用客户端才能使用 artifact 中的绝对 URL。

```powershell
$env:A2A_MICROSANDBOX_TEST='1'
$env:A2A_RELAY_SOURCE='D:\code\a2a-relay-server'
$env:A2A_CONNECTOR_SOURCE='D:\code\Talk2MyAgent\packages\a2a-connector'
pnpm test
pnpm test:package
```

自动化测试使用真实 DSH 调度、原生 VM、HTTP/WebSocket Relay、Connector、CLI 和合成二进制文件；模型输出由确定性适配器触发工具。覆盖公共禁止写/删/增、私有 CRUD、共享数据去重、旧副本迁移、链接/路径越界、跨访客拒绝下载、分段与完整性校验、重启持久化。Relay 仓库另有真实 PostgreSQL + Redis 两进程文件转发测试。
