# sync

> **Process:** main.

## Purpose

Exchange saved workspace files with a main computer or a local folder managed by a cloud provider. Sharing requires explicit setup for this workspace. No remote directory listing or file transfer goes through the renderer.

## Contract

[`src/contracts/sync.ts`](../../contracts/sync.ts)

## Behavior

- `index.ts` owns one connection per workspace. Only the private app profile stores a pairing secret, address, cloud folder path and baseline. A missing or mismatched marker stops reconciliation. A copied marker alone grants no access. Closing the workspace stops sync requests and listeners. Disconnect also forgets local pairing and removes the matching local marker.
- `network.ts` binds the chosen private IPv4 interface. Paired clients on that subnet use TLS with a random pre-shared key and request lists, bytes and conditional mutations. The main computer is the common peer. The invitation remains valid until disconnect. Clients exchange changes only at setup or on explicit request and use `syncTimeoutMs` for requests. Clone only downloads into a new subfolder.
- `nearby.ts` and `nearby-ipc.ts` handle one-time transfers independent of workspace sync. The window restores the opt-in discovery preference. Devices announce and answer discovery on local multicast. Ephemeral P-256 keys feed HKDF and TLS-PSK, and users can compare device fingerprints. Native confirmations on both computers precede the payload. Files use exclusive creation. Accepted text goes to the clipboard. Closing the window or disabling Nearby stops both sockets.
- `folder.ts` handles portable relative paths and byte hashes. Hidden and ignored entries and links are excluded. Transfers are bounded by `syncFileLimitBytes`. Cloud copies are plain directories created or chosen through the native picker. The cloud provider controls replication between its local folders.
- `reconcile.ts` compares both listings against the last successful baseline. Missing files only propagate as deletions after previous agreement. A concurrent edit survives deletion. For two edits the client writes its version under a conflict name on each side before taking the shared version. Hash checks guard overwrites and Trash. Empty directories are removed only after their children.

## Dependencies

access, write-path, config, workspace-path, ignore

## Budget rows owned

none

## Tests

`sync.test.ts` exercises temp folders, restarts, offline changes, conflicts, deletions, marker loss, link checks and racing writes. `nearby.test.ts` covers discovery, refresh, approvals and two-way file and text transfers. `network.test.ts` exercises pairing and transfer on loopback. `scripts/desktop/sync.mjs` runs the cloud and network workflows in an isolated Electron profile.
