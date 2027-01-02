# Windows Release Trust

The state of Windows release integrity — what is signed, what is not, and what
is honestly pending.

## Current status: unsigned engineering preview

The Windows build is an **unsigned engineering preview**. An unsigned
executable triggers a Windows SmartScreen blocking message on first run. This
is a known, documented limitation — not a hidden defect.

**Quasnooze does not describe unsigned builds as signed, and does not promise
that signing eliminates every Windows warning.** Signing removes the
"unknown publisher" warning; it does not change what the application does.

## What signing support requires (implemented pipeline, pending credentials)

The release pipeline is built to support legitimate Windows code signing using
approved signing infrastructure **where credentials are available**, and to
produce a clearly-labelled unsigned build **where they are not**. The pipeline
supports:

- **Protected signing credentials.** Signing keys are injected through
  restricted CI secrets, never committed to the repository.
- **Restricted release workflows.** Signing runs only in the release workflow,
  never in forked pull requests.
- **Signature verification.** Built artifacts are checked for a valid signature
  before release.
- **Timestamp verification.** Signatures are timestamped so they remain valid
  after the certificate expires.
- **Artifact integrity checks.** Release artifacts are verified against
  recorded hashes.
- **SHA-256 release manifests.** Every release publishes a manifest of file
  hashes so users can verify what they downloaded.
- **Build provenance.** Builds record their source commit and environment.
- **Reproducible version metadata.** Version metadata is derived from the
  build, not hardcoded.

## What we do NOT do

- **We do not invent certificates.** No fake or self-generated "trusted"
  certificate is used to silence the warning.
- **We do not expose private signing keys.** Keys live only in restricted CI
  secrets.
- **We do not describe unsigned builds as signed.** The preview designation
  remains until release criteria are genuinely satisfied.

## What is pending

- **Credentials.** No signing certificate has been provisioned for this
  repository. The pipeline is ready; the credential is the missing piece.
- **Native Windows validation.** Real window-list and clipboard read-backs on a
  live Windows host are pending. The benchmark's desktop scenarios use an
  injected adapter; they measure the verifier, not the physical Windows
  integration. See [VERIFICATION-LIMITATIONS.md](VERIFICATION-LIMITATIONS.md).
- **End-to-end recording.** A continuous, unedited screen recording of the full
  task flow on a disposable Windows workspace is pending. A reproducible
  recording workflow and acceptance checklist are provided in
  [DEMO-SHOTLIST.md](DEMO-SHOTLIST.md); the actual recording is marked pending
  and is not represented as completed.

## Installation

Until signing is available, install with the understanding that Windows will
show a SmartScreen warning. The installation guide documents the
`quasnooze install` command and the expected warning. Signing credentials, once
provisioned, will remove the warning without any change to the install flow.
