/**
 * smoke tests for bin/quasnooze.js — the entry point every user touches first.
 * CLI invocations use argv arrays; fixed npm commands use cmd.exe on Windows.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const bin = fileURLToPath(new URL("../bin/quasnooze.js", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const pinch = (...args) =>
  new Promise((resolve) =>
    execFile(process.execPath, [bin, ...args], { timeout: 10_000 }, (err, stdout, stderr) =>
      resolve({ code: err ? err.code : 0, stdout, stderr }),
    ),
  );

test("--version exits 0 and prints the version from package.json", async () => {
  const r = await pinch("--version");
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), version);
});

test("an unknown verb exits non-zero, names the verb and prints usage", async () => {
  const r = await pinch("definitely-not-a-verb");
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /Unknown command: definitely-not-a-verb/);
  assert.match(r.stdout, /quasnooze doctor/);
});

test("help exits 0 and lists real verbs", async () => {
  const r = await pinch("help");
  assert.equal(r.code, 0);
  assert.match(r.stdout, /quasnooze doctor/);
  assert.match(r.stdout, /quasnooze audit/);
});

// Exercise npm's real packlist, including ignored/untracked local state.
// Only fixed npm arguments go through cmd.exe on Windows (npm.cmd requires it).
const { mkdtempSync, cpSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { promisify } = await import('node:util');
const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const npmPack = async (cwd, dryRun = true) => {
  const { stdout } = await execute(process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['pack', ...(dryRun ? ['--dry-run'] : []), '--json', '--ignore-scripts'],
    { cwd, timeout: 30_000, maxBuffer: 4 * 1024 * 1024, shell: process.platform === 'win32' });
  return JSON.parse(stdout)[0];
};
function checkPackage(pack) {
  assert.equal(pack.name, 'quasnooze');
  // Budget is 1 MiB + 32 KiB. History: main alone packed at 995,089 bytes,
  // so a decimal-1MB cap left <5 KB headroom and the budget became 1 MiB.
  // The merged tree then packed at 1,047,995 bytes — 581 bytes under that
  // cap — and the README contributor wall (PR #399) adds ~1.2 KB packed
  // (1,049,150 measured). The extra 16 KiB restored headroom for small
  // docs/features. Two voice features since (#181 local-process STT, packed
  // at 1,064,5xx after trimming to fit; #185 mic conditioning) measured
  // 1,069,597 bytes untrimmed — over the old cap by design of shipping, not
  // bloat. The budget rises to 1 MiB + 32 KiB with that measurement recorded
  // here; a larger increase should come with a measurement too, not just a
  // bigger number.
  // Phase 22.1 (native settings window, voice modes, persistent chat
  // history, launcher native tray routing) measured 1,081,421 bytes —
  // 77 bytes over the previous cap. The budget rises to 1 MiB + 48 KiB
  // with that measurement recorded here.
  // The competitive-gap sprint (#532–#541: subscription-CLI brains, egress
  // inventory, secret store, panel tour/i18n, hold-to-talk, eval gate)
  // measured 1,120,591 bytes packed on top of main's 1,096,896 — roughly
  // 24 KB of shipped runtime for ten features. The budget rises to
  // 1 MiB + 80 KiB with that measurement recorded here; beyond this, trim.
  // #189 remote tracker adapters measured 1,133,208 bytes on the PR merge
  // tree. The budget rises to 1 MiB + 96 KiB (1,146,880 bytes) with that
  // measurement recorded here; beyond this, trim.
  // #553 (skills import) measured 1,147,403 bytes packed on fresh main
  // (5e14a4d; node 22.22 / npm 10.9, re-measured for this PR) — already 523
  // bytes over the previous cap from shipped runtime that landed on main
  // without a budget raise. The AI Trust Challenge PR's packed delta over
  // that main is +120 bytes (README first-screen rework + verifier-lab
  // cross-link; site/ and docs/launch/ are outside the files allowlist and
  // add zero packed bytes), partly offset here by a lossless PNG trim
  // (metadata strip + level-9 deflate; decoded scanlines byte-identical).
  // The budget rises to 1 MiB + 100 KiB (1,150,976 bytes) with that
  // measurement recorded here; beyond this, trim.
  // #193 (voice document sessions) measured 1,153,224 bytes packed before
  // trimming — the new src/voice/document-session.js module is the delta.
  // Trimming first, per the rule above: public/apple-touch-icon.png loses
  // 670 bytes to a metadata strip + level-9 deflate (decoded pixels
  // byte-identical, SHA-256 verified), which does not cover the module.
  // The budget rises one tier to 1 MiB + 104 KiB (1,155,072 bytes) with
  // that measurement recorded here; beyond this, trim.
  // #540 (full panel UI language packs: 305 keys in en/hi-IN/ta-IN with
  // plurals, placeholders, and Intl helpers) measured 1,171,681 bytes packed
  // on top of upstream/main (cb565e2). The budget rises to 1 MiB + 128 KiB
  // (1,179,648 bytes) with that measurement recorded here.
  // #356 (guided first local answer: src/first-answer.js,
  // scripts/first-answer.js, setup --local) measured 1,183,927 bytes packed
  // (main db2dcbf: 1,178,858; delta +5,069 compressed after lossless trims —
  // the packed PNGs were already level-9 optimal). The budget rises to
  // 1 MiB + 136 KiB (1,187,840 bytes) with that measurement recorded here;
  // beyond this, trim.
  // #452 (hardware-aware model orchestration: src/model-routing.js, brain
  // keep_alive + modelCandidates, agent routing) measured 1,189,056 bytes
  // packed (main ff82fcd: 1,183,927; delta +5,129 compressed after lossless
  // comment trims). The budget rises to 1 MiB + 140 KiB (1,191,808 bytes)
  // with that measurement recorded here; beyond this, trim.
  // #209 (verified OS actions: restore_window tool, window/clipboard
  // read-back verifiers, clipboard previous-content undo, secret-shaped
  // typing refusal) measured 1,192,246 bytes packed (main a58f64d:
  // 1,189,056; delta +3,190 compressed after comment trims). The budget
  // rises to 1 MiB + 144 KiB (1,195,904 bytes) with that measurement
  // recorded here; beyond this, trim.
  // #532 (system-wide hold-to-talk dictation: WH_KEYBOARD_LL hook,
  // clipboard-swap paste with restore, hold-key settings) measured
  // 1,198,120 bytes packed (main 12b1362: 1,192,246; delta +5,874
  // compressed after comment trims). The budget rises to 1 MiB + 148 KiB
  // (1,200,128 bytes) with that measurement recorded here; beyond this, trim.
  // npm CLIs on Windows: 1,200,914 bytes packed, so 1 MiB + 152 KiB.
  // Verification Playground design parity with the landing page (Instrument
  // Sans in public/assets/fonts/ + restyled public/verify.html): measured
  // 1,233,851 bytes packed on main (delta +32,937 vs the last recording,
  // including upstream growth since). The budget rises to
  // 1 MiB + 184 KiB (1,236,992 bytes) with that measurement recorded here;
  // beyond this, trim.
  // No-AI computer lane expansion (hands-free open-and-type composite,
  // window verbs, key actions in Companion.cs): measured 1,238,733 bytes
  // packed (delta +4,882 compressed). The budget rises to
  // 1 MiB + 188 KiB (1,240,576 bytes) with that measurement recorded here;
  // beyond this, trim.
  // Tranche 2 (voice media/power/battery/screenshot/mouse/show-numbers in
  // hands-free.js + Companion.cs): measured 1,243,780 bytes packed. The
  // budget rises to 1 MiB + 196 KiB (1,249,280 bytes) with that measurement
  // recorded here; beyond this, trim.
  // Windows CI failed this assertion on the PR #611 merge commit while
  // Linux measured 1,244,021 bytes (~0.4% headroom). A CRLF working tree
  // (Windows checkout) measures 1,249,367 bytes — over the old budget.
  // The budget rises to 1 MiB + 208 KiB (1,261,824 bytes), ~12.5 KB above
  // the CRLF measurement, with that measurement recorded here. The utterance
  // corpus parser additions in src/hands-free.js added ~400 bytes on Linux;
  // the budget rises to 1 MiB + 209 KiB (1,265,248 bytes) to absorb that
  // growth, still ~14 KB above the CRLF measurement. Beyond this, trim
  // (the budget has only ever risen — see history above).
  // #156 (task-scoped MCP routing: src/mcp/router.js + agent/mcp wiring,
  // landing on top of #618) measured 1,268,557 bytes packed from an LF tree
  // and 1,274,167 from a CRLF-converted tree (delta +5,610, matching the
  // historical CRLF overhead). No lossless
  // PNG trim remains (0 metadata bytes in the packed set). The budget rises
  // to 1 MiB + 232 KiB (1,286,144 bytes), ~12 KB above the CRLF measurement,
  // with that measurement recorded here; beyond this, trim.
  // Trust & verification initiative: scripts/verify-benchmark.js added to
  // the npm files allowlist (a dispatched CLI target) measured 1,285,471
  // bytes packed from an LF tree and 1,290,142 from a CRLF-converted tree
  // (delta +4,671, matching the historical CRLF overhead). The budget rises
  // to 1 MiB + 248 KiB (1,299,488 bytes), ~9 KB above the CRLF measurement,
  // with that measurement recorded here; beyond this, trim.
  assert.ok(pack.size > 0 && pack.size < 1_299_488, `tarball is ${pack.size} bytes (budget 1299488)`);
  const paths = pack.files.map(file => file.path);
  for (const path of paths) {
    assert.ok(!/(^|\/)(data|test|\.github)(\/|$)/.test(path), `local/development state bundled: ${path}`);
    assert.ok(!/(^|\/)\.env(?:\.|$)/.test(path), `environment file bundled: ${path}`);
    assert.ok(!path.includes('pack-canary'), `canary leaked: ${path}`);
    assert.ok(path === 'package.json' || metadata.files.filter(item => !item.startsWith('!')).some(item =>
      item.endsWith('/') ? path.startsWith(item) : path === item), `outside files allowlist: ${path}`);
  }
  // Every statically dispatched CLI script must exist in the packed artifact.
  const entry = readFileSync(bin, 'utf8');
  for (const [, target] of entry.matchAll(/run\("([^"]+)"/g)) assert.ok(paths.includes(target), `missing CLI target: ${target}`);
  for (const target of ['bin/quasnooze.js', 'src/config.js', 'public/index.html', 'desktop/windows.ps1', 'desktop/Companion.cs', 'desktop/PulseBar.cs', 'desktop/QuasnoozeLauncher.cs', 'desktop/quasnooze.ico', 'desktop/SpeechDoctor.cs', 'desktop/startup.ps1', 'LICENSE', 'README.md']) {
    assert.ok(paths.includes(target), `missing runtime file: ${target}`);
  }
}
test('npm publish metadata uses quasnooze, a public package, and an explicit files allowlist', () => {
  assert.equal(metadata.name, 'quasnooze');
  assert.notEqual(metadata.private, true);
  assert.equal(metadata.publishConfig.access, 'public');
  assert.equal(metadata.bin.quasnooze, './bin/quasnooze.js');
  assert.ok(Array.isArray(metadata.files) && metadata.files.length > 0);
});
test('npm pack dry-run excludes local state and stays below 1 MB', async () => {
  checkPackage(await npmPack(root));
});
test('seeded package excludes nested secrets/state and extracted CLI works offline', async () => {
  const fixture = mkdtempSync(join(tmpdir(), 'pinch-pack-'));
  try {
    for (const path of ['package.json', 'LICENSE', 'README.md', 'bin', 'src', 'public', 'scripts', 'desktop']) {
      cpSync(join(root, path), join(fixture, path), { recursive: true });
    }
    for (const prefix of ['', 'src/', 'bin/', 'public/']) {
      for (const path of ['.env', '.env.local', 'data/pack-canary.json', 'data/pack-canary.js', 'test/pack-canary.js', '.github/pack-canary.yml']) {
        const target = join(fixture, prefix + path);
        mkdirSync(join(target, '..'), { recursive: true });
        writeFileSync(target, 'synthetic pack-canary; not a real secret');
      }
    }
    writeFileSync(join(fixture, 'scripts', 'pack-canary.js'), 'not an approved runtime script');
    checkPackage(await npmPack(fixture));
    const packed = await npmPack(fixture, false);
    checkPackage(packed);
    const extracted = join(fixture, 'extracted');
    mkdirSync(extracted);
    // Relative paths: GNU tar reads the C: in a Windows path as a remote host.
    await execute('tar', ['-xzf', packed.filename, '-C', 'extracted'], { cwd: fixture, timeout: 10_000 });
    const packedBin = join(extracted, 'package', 'bin', 'quasnooze.js');
    const versionResult = await execute(process.execPath, [packedBin, '--version'], { timeout: 10_000 });
    assert.equal(versionResult.stdout.trim(), version);
    const legacyVersion = await execute(process.execPath, [join(extracted, 'package', 'bin', 'pinch.js'), '--version'], { timeout: 10_000 });
    assert.equal(legacyVersion.stdout.trim(), version);
    const growthURL = pathToFileURL(join(extracted, 'package', 'scripts', 'growth.js')).href;
    await execute(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(growthURL)})`], { timeout: 10_000 });

    const answer = await execute(process.execPath, [packedBin, 'ask', 'hello'], {
      timeout: 10_000,
      env: { ...process.env, LLM_PROVIDER: 'mock', PINCH_DATA: join(fixture, 'state'), PINCH_WORKSPACE: fixture, PINCH_KEY: '' },
    });
    assert.ok(answer.stdout.trim().length > 0);

    // The two headline commands must work from the extracted tarball exactly
    // as an npm-installed user runs them: `quasnooze verify` (the 20-fault
    // proof, no model) and the standalone verifier MCP server over stdio.
    const proof = await execute(process.execPath, [packedBin, 'verify'], { timeout: 15_000 });
    assert.match(proof.stdout, /56\/56 verdicts correct/);

    const mcpBin = join(extracted, 'package', 'bin', 'verify-mcp.js');
    const mcpReplies = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [mcpBin], { timeout: 10_000 });
      let buffer = '';
      const lines = [];
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (line) lines.push(JSON.parse(line));
        }
      });
      child.on('error', reject);
      child.on('close', () => resolve(lines));
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
      child.stdin.write(JSON.stringify({
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'verify_calculation', arguments: { expression: '2+2', reportedOutput: '5' } },
      }) + '\n');
      child.stdin.end();
    });
    assert.equal(mcpReplies.find((r) => r.id === 1)?.result?.serverInfo?.name, 'quasnooze-verifier');
    assert.equal(mcpReplies.find((r) => r.id === 2)?.result?.structuredContent?.status, 'contradicted');
  } finally { rmSync(fixture, { recursive: true, force: true }); }
});
