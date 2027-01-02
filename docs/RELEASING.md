# Releasing Quasnooze

How a `v*` tag becomes a GitHub release and an npm package published with
provenance via trusted publishing. The machinery is
`.github/workflows/release.yml`; this page is the maintainer checklist
around it.

## Status

- **npm:** `quasnooze@1.0.0` is **published** (2026-12-28;
  `latest` dist-tag, provenance attestation attached on the registry).
  The first publish used a granular bypass-2FA token and arrived as a
  staged release a maintainer approved on npmjs.com; publishing has since
  switched to **trusted publishing (OIDC)** — no token secret is involved
  any more. `package.json` is at `1.0.0`, `publishConfig.access` is `public`.
- The tarball budget guard in `test/cli.test.js` is 1 MiB (1,048,576
  bytes). `main` alone packed at 995,089 bytes before the verifier-MCP /
  Indic fast-path additions; keep the packed size honest when adding files
  under `bin/`, `src/`, `public/` or the `files` allowlist.

## Maintainer checklist (every release)

1. **Trusted publisher (one-time, already configured):** on npmjs.com,
   the package's Settings → Trusted Publisher connects GitHub Actions —
   organization/user `Quasynvo`, repository `Quasnooze`, workflow
   `release.yml`, environment blank, with **Allow npm publish** checked.
   The workflow's npm job (`id-token: write`, no token secret) exchanges
   the GitHub OIDC token for a short-lived publish credential and runs
   `npm publish --access public --provenance`. If the connection is ever
   removed, recreate it exactly so — without *Allow npm publish* the
   connection only *stages* releases for manual approval on npmjs.com.
2. **Keep the npm job enabled:** repository variable `NPM_PUBLISH=on`
   (kill switch: unset/anything else skips the job; tag pushes then run
   the `verify` and GitHub-release jobs only). No `NPM_TOKEN` secret is
   needed any more — token-based publishing would bypass trusted
   publishing and stage instead of publishing.
3. **Bump `package.json` `version`** to the release version, and keep it
   in sync with the tag: the workflow refuses to publish when the tag is
   not exactly `v<version>`.
4. **Push the tag** (`v1.0.1`, …) from `main`. The `verify` job must pass
   first — full test suite, `scripts/audit.js`, bench freshness
   (`scripts/bench.js --check`), and a mock-brain boot smoke — before the
   release or npm jobs run.
5. **After each publish,** verify from a clean directory:

   ```bash
   npm install -g quasnooze   # or: npx quasnooze ...
   quasnooze verify        # 20/20 fault-injection proof, no model needed
   quasnooze verify-mcp    # standalone verifier MCP server (stdio)
   ```

   If the package page shows the `0.0.0-stage` placeholder instead of the
   new version, the publish staged (trusted connection or its
   *Allow npm publish* setting missing) — approve it under npmjs.com
   account Settings → Staged Packages as a fallback, then fix the
   connection before the next release.

## Manual publish (discouraged)

`npm publish` locally still works for a maintainer logged in with 2FA
(trusted publishing is CI-only), and `prepublishOnly` runs the audit and
the no-suite bench check first. Prefer the tagged workflow: it adds
provenance, the version/tag sync check, and the full verify gate in CI.

## What the tarball must contain

Test-enforced (`test/cli.test.js`): every `run("…")` target dispatched by
`bin/quasnooze.js`, both bin shims, `src/config.js`, `public/index.html`,
the Windows companion sources, `LICENSE` and `README.md` — and no `.env`,
`data/`, `test/` or `.github/` paths, even when such files exist next to
the sources being packed. The seeded-pack test extracts the real tarball
and runs `--version`, `ask`, `verify` and the verifier-MCP handshake
offline from the extracted tree.

## Windows release assets

`.github/workflows/release.yml` runs a least-privilege `windows-assets` job
(`permissions: contents: read`) after `verify` passes. It builds and
checksum-verifies:

- `Quasnooze-Setup-<version>-win-x64.exe` — Alpha installer (Authenticode-signed when the signing secrets below are configured; otherwise unsigned and SmartScreen may warn)
- `Quasnooze-Portable-<version>-win-x64.zip` — portable Windows x64 archive
- `SHA256SUMS.txt` — LF-delimited SHA-256 checksums for all assets
- `build-manifest.json` — commit SHA, bundled Node version, and signing status

The `release` job downloads those artifacts from the same workflow run,
runs `sha256sum -c SHA256SUMS.txt` before uploading, and attaches them to
the GitHub Release (using `--clobber` if the release already exists).

### Code signing (optional, secret-gated)

Signing is wired but **off until a maintainer configures a certificate** —
absent secrets keep today's unsigned Alpha bit-for-bit. To sign release
installers, add two repository secrets:

- `WINDOWS_SIGNING_PFX_BASE64` — the code-signing certificate (.pfx),
  base64-encoded (`[Convert]::ToBase64String([IO.File]::ReadAllBytes('cert.pfx'))`
  in PowerShell).
- `WINDOWS_SIGNING_PFX_PASSWORD` — its password (omit only the secret if the
  .pfx has none).

With them set, `scripts/build-windows-installer.ps1` signs the Setup exe with
signtool (SHA-256 + RFC 3161 timestamp), verifies the Authenticode signature
before recording anything, and only then computes the size, SHA-256,
`SHA256SUMS.txt` and `build-manifest.json` (`signed: true`) — so the
checksums always describe the exact bytes that ship. The release notes read
the manifest and say "signed" only when it does. Without a reachable
signtool the build fails loudly instead of silently publishing unsigned.
A fresh certificate still trips SmartScreen until its reputation builds;
that is a property of the certificate, not of this pipeline.

### Minimum hardware (Windows installer)

- **OS:** Windows 10 (version 1809 or later) or Windows 11, **64-bit** only.
  The installer is `win-x64` and bundles a 64-bit Node runtime; 32-bit
  Windows is not supported.
- **CPU / RAM:** any modern x64 dual-core with 4 GB RAM runs the base app
  and panel comfortably. Local AI models and optional voice engines carry
  their own per-engine requirements (see the frozen `requirements` on each
  engine in `src/voice/providers.js`, summarised in docs/VOICE.md) — those
  are downloads the user installs separately, not part of the base install.
- **Disk:** the installed app (bundled Node runtime included) is a few
  hundred MB; the exact per-release figure is `installerSizeBytes` in that
  release's `build-manifest.json`. Leave a few GB free if you plan to
  install local models/engines afterwards.
- **GPU:** not required for the base app or the built-in System.Speech
  voice; some optional engines can use one (per-engine requirements above).
- **Microphone:** only for voice features. Text mode installs and runs
  without one.

### Backfilling assets on an existing release

`v1.0.0` was published before the asset jobs existed and was backfilled on
2027-01-01. If an older release is still missing assets, run the workflow
manually with its tag:

```bash
gh workflow run release.yml -f tag=v1.0.0
```

Or use **Actions → release → Run workflow** and enter the tag. A manual run:

- checks out the requested tag and re-runs the full release gate against it;
- builds the installer, portable ZIP, checksums and manifest;
- uploads them to the **existing** release with `--clobber`;
- never creates a release and never publishes to npm when the tag already
  exists.

A manual run updates assets only; it does not rewrite existing release notes.
If the release predates the Windows download section, add it by hand after the
upload.

For a new release, push a `v*` tag as usual; that path creates the release
and may publish npm when `NPM_PUBLISH=on`.

Verify a downloaded Windows release locally:

```powershell
Get-FileHash -Algorithm SHA256 .\Quasnooze-Setup-<version>-win-x64.exe
Get-Content .\SHA256SUMS.txt
```

```bash
sha256sum -c SHA256SUMS.txt
```
