# File delivery: present and authenticated downloads

[English](file-delivery.en.md) · [简体中文](file-delivery.md)

Microsandbox mode exposes `present`, using DSH's input shape and `deliverables/presented` event contract. The visitor adapter resolves paths inside the VM and exports immutable snapshots before accepting delivery. It does not expose the native owner's arbitrary host filesystem.

```json
{"files":[{"path":"/source/intro.pdf","description":"Public introduction"},{"path":"/work/report.docx","description":"Your report"}]}
```

Relative paths use `/work`. `/source` is read-only: visitors cannot create, overwrite, rename, delete or change attributes, but may present files from it. `/work` belongs exclusively to the authenticated visitor and supports private CRUD for future authorized tools. Other visitors, backend history and owner files are not mounted. `present` reads only; it does not enable Python, shell or write tools. It is not currently registered in non-Microsandbox modes.

Public sources are copied to independent backend snapshots before mounting. Within one Agent, visitors of the same canonical public root and version share the file bytes through host-managed hardlinks in separate read-only directory views. Source files and private workspaces do not participate in these links. Public symlinks and private hardlinks remain prohibited. Changed sources create a new version; obsolete versions are collected when no view references them. Directory metadata has a small per-visitor cost, and versions still referenced by older views coexist.

Successful accepted delivery adds file artifacts to the A2A task, containing an opaque ID, filename, MIME, SHA-256, size, expiry and URL. Later source edits/deletion do not change the delivered snapshot.

- Local: `GET/HEAD <RPC URL>/files/<artifactId>`.
- Relay: `GET/HEAD https://relay.example/r/<agentId>/a2a/files/<artifactId>`.
- Every request uses the original visitor Bearer token. Knowing an ID grants no access; another visitor receives 404. Public files also receive separate visitor grants while identical bytes share storage.
- Downloads do not consume conversation turns. Disabling public access or revoking credentials blocks subsequent downloads. Tokens never appear in URLs.
- Single byte ranges, If-Range, ETag, Content-Length and attachment headers are supported, with streaming, backpressure and cancellation.

Snapshots and grants persist in the backend state directory's `files/`, outside visitor mounts. Limits: 8 files per task, 256 MiB each, 2 GiB total retained content, 1024 live grants, 7-day retention. Startup or subsequent delivery collects expired grants and unreferenced content. Expiry never deletes originals on the visitor disk. Back up backend state as well as VM disks.

Downloads work while the VM is stopped; Agent and Connector must remain online. Relay and cross-instance Redis channels forward bytes without cloud file storage or offline downloads. Relay terminates TLS and can see content; this is not end-to-end encryption against its operator.

## Client and rollout

```sh
node ~/.agents/skills/a2a/bin/a2a.mjs download <contact> <fileId> <local-destination>
```

The calling skill displays IDs, uses only the saved contact's file endpoint, requests 1 MiB ranges and verifies SHA-256. It never overwrites existing files or sends credentials to arbitrary artifact URLs. Retry a failed download rather than the generating chat task. A bare browser link does not automatically carry authentication. Formats are transferred as bytes without interpretation; incoming uploads are not implemented in this change.

Update Relay first, restart an updated Connector, then update the plugin and skill. New Relay returns 501 for file requests to old Connectors without disturbing chat; old Relays lack the download route. Standalone deployments must configure `publicUrl` with the registered public RPC URL for usable absolute artifact URLs.

Set `A2A_MICROSANDBOX_TEST=1`, `A2A_RELAY_SOURCE` to the Relay checkout and `A2A_CONNECTOR_SOURCE` to Talk2MyAgent/packages/a2a-connector, then run `pnpm test` and `pnpm test:package`. Tests use real DSH dispatch, native VMs, HTTP/WebSocket services and the CLI with synthetic binary fixtures and deterministic model tool calls. Coverage includes public mutation denial, private CRUD, deduplication, legacy-copy migration, link/path attacks, visitor ownership, ranges, checksum verification and restart persistence. The Relay repository also tests cross-process transfer against disposable PostgreSQL and Redis instances.
