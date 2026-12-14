# Agentic Vault host integration

Development preview for a personal Node host. Use synthetic credentials and a separate test profile. The default configuration keeps existing Solus storage. The profile must live on the same host as the Solus server. A desktop or phone connected to a remote server uses that server's profile.

## Agent access

1. Run `make` in the Agentic Vault repository. Keep `av` and `av-iroh` together. Use a fresh v2 profile. For an older build, back up with that build, restore into a new directory, then pair peers and issue new permissions. Use absolute paths for the binary and profile.
2. Create a private profile and a vault. Use the same `--dir` for all commands on this host.
3. Use the Solus project ID on this host for `PROJECT_ID`. Register one client for each provider that needs access, such as `codex` or `claude-code`. The binding applies across the project’s folders and worktrees.

```sh
av --dir "$PROFILE" init
av --dir "$PROFILE" vault create work
av --dir "$PROFILE" secret add work/solus/staging/ci-token token
av --dir "$PROFILE" solus-project ci-codex "$PROJECT_ID" codex work/solus
av --dir "$PROFILE" scope ci-codex 'work/solus/staging/**' ask
av --dir "$PROFILE" permit ci-codex work/solus/staging/ci-token https://service.example/builds
av --dir "$PROFILE" --ttl 1h serve
```

4. Supply `SOLUS_VAULT_PROFILE` with the absolute profile path to the Node host at startup. The shared agent toolbox exposes `vault_agent`. Only sessions of the local machine owner pass the execution check. The host selects the client from the session project and provider. The agent can use `staging/ci-token` in this example. An agent can list route names, request approval and call an approved HTTPS GET. It cannot choose the target URL, run a command on the server, manage membership or read stored fields through this tool.
5. Use `av --dir "$PROFILE" rules` to inspect pending requests. Verify the client, route, item, revision and destination. Use `av --dir "$PROFILE" decide REQUEST_ID once` to approve a single operation. Use `deny` to decline. Run `av --dir "$PROFILE" client revoke ci-codex` to remove access.

The first path part selects the vault. Every paired device receives all its secrets. Create separate vaults for different device groups. Each host stores its own permissions. A scope only affects operations with an explicit permit. A move or rotation requires a new permit.

The host reads the project ID from the session record. A repository file cannot select a namespace. Use `av --dir "$PROFILE" solus folder-codex "$FOLDER" codex work/solus` to register an exact working directory instead. The host checks that directory only when it has no project ID or no client file for that project and provider. An invalid or revoked project file blocks access.

Client files live under the profile’s clients directory. The file name is the SHA-256 digest of the subject, a zero byte and the provider ID. The project subject consists of the word `project`, a zero byte and the project ID. The folder subject is the real folder path. The check controls the Solus tool. Code running with unrestricted access as the same OS user could read the capability files directly. Isolate untrusted code before relying on the permission boundary.

## Replace saved-item storage on a test host

1. Set `SOLUS_VAULT_PROFILE` as above. Also set `SOLUS_VAULT_ITEMS` to the part before the colon in the public code from `av --dir "$PROFILE" peer code work` on this host. Use the complete code for peer pairing. Start the daemon before opening the Solus vault.
2. The first list request creates a random host capability using the OS key store or Electron safe storage. File-only storage is rejected. The pending connection reports its public SHA-256 fingerprint. Verify that fingerprint from the owner session.
3. Authorize the local host with `av --dir "$PROFILE" host allow work FINGERPRINT`. Refresh the vault. Only one owner binding is active per vault. Revoke it with `av --dir "$PROFILE" host revoke work`.
4. Save a test item. The owner can check item IDs and field names with `av --dir "$PROFILE" host items work`. Saved items live at the vault root. To permit one token field, register a separate client bound to `work` and run `av --dir "$PROFILE" permit-field CLIENT builds work solus-ITEM_ID FIELD https://service.example/builds ask`. Changing the item invalidates the grant.
5. Repeat on another personal host using its own profile, local code and approval. Exchange the two vault codes through a trusted channel and enroll both ends with `av peer add`. See the Agentic Vault operations guide for addresses, offline delivery, conflicts and removal.

The owner connection uses TLS 1.3 over a second Unix socket. The client checks the certificate key against the selected vault code and presents a separate host capability. The agent and host endpoints accept different credentials. An owner can access the fields of saved Solus items in the bound vault. Ordinary CLI items stay outside the owner interface.

Saved item names, fields and values go into the encrypted profile. There is no automatic migration or dual write. The old saved items remain untouched and hidden while this backend is selected. Unset `SOLUS_VAULT_ITEMS` and restart the host to return to the previous storage. If the configured backend fails, saved items remain unavailable until it recovers. Existing 1Password links remain host-local. Broad automatic agent delivery is disabled on this backend. Existing per-use private request cards and app bindings still use the host vault.

A profile change invalidates the list without requesting a deployment. Bound apps read current values without the old in-memory cache. Local owner saves still send the existing item-specific change event. Review app bindings before enabling sync. The legacy request and deployment flows can still hand raw values to approved consumers.

## Verification and gaps

The Node adapter was exercised against a disposable daemon, test key storage and a temporary Solus database. Bun's HTTPS client failed the owner socket check. Use Node for the host. The normal Solus RPC handlers remain in place for desktop, web and mobile. New client screens for pairing, approvals, conflict resolution and status are pending. The old always-allow control can still be visible and the server rejects enabling it.

Bundling, signing, automatic daemon startup, OS-level agent isolation, managed Cloud enrollment and an independent protocol review remain open. No production vault should be switched yet.
