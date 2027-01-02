// Renders the AI Trust Challenge social cards with ImageMagick (`convert`):
//   assets/social-preview-challenge.png  1280x640  (GitHub social preview upload)
//   site/challenge/og-image.png          1200x630  (og:image for the challenge page)
// Design language mirrors the in-page downloadable result card (canvas):
// #08090b ground, #4dffb5 accent, site pill colors for the three verdicts.
// Requires ImageMagick on PATH; exits with a clear message otherwise.
// Usage: node scripts/render-challenge-social.cjs
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const master = path.join(root, 'assets', 'social-preview-challenge.png');
const ogImage = path.join(root, 'site', 'challenge', 'og-image.png');

const args = [
  '-size', '1280x640', 'xc:#08090b',
  '-fill', '#4dffb5', '-draw', 'rectangle 0,0 1280,10',
  '-font', 'DejaVu-Sans-Bold', '-fill', '#4dffb5', '-pointsize', '27', '-annotate', '+72+112', 'QUASNOOZE · VERIFIED EXECUTION',
  '-fill', '#f3f5f7', '-pointsize', '72', '-annotate', '+70+205', 'AI Trust Challenge',
  '-font', 'DejaVu-Sans', '-fill', '#cfd5dd', '-pointsize', '41', '-annotate', '+72+282', 'Can you catch an AI falsely reporting success?',
  '-fill', '#8b94a3', '-pointsize', '31', '-annotate', '+72+340', 'Judge simulated agent claims against independent read-back evidence —',
  '-annotate', '+72+384', 'graded live by the real verification engine, in your browser.',
  '-fill', '#0d1512', '-stroke', '#4dffb5', '-strokewidth', '2', '-draw', 'roundrectangle 72,432 356,488 28,28',
  '-stroke', 'none', '-fill', '#4dffb5', '-draw', 'circle 112,460 122,460',
  '-font', 'DejaVu-Sans-Bold', '-fill', '#4dffb5', '-pointsize', '27', '-annotate', '+138+470', 'Verified',
  '-fill', '#170d10', '-stroke', '#ff6b78', '-strokewidth', '2', '-draw', 'roundrectangle 384,432 742,488 28,28',
  '-stroke', 'none', '-fill', '#ff6b78', '-draw', 'circle 424,460 434,460',
  '-font', 'DejaVu-Sans-Bold', '-fill', '#ff6b78', '-pointsize', '27', '-annotate', '+450+470', 'Contradicted',
  '-fill', '#171208', '-stroke', '#f5b971', '-strokewidth', '2', '-draw', 'roundrectangle 770,432 1108,488 28,28',
  '-stroke', 'none', '-fill', '#f5b971', '-draw', 'circle 810,460 820,460',
  '-font', 'DejaVu-Sans-Bold', '-fill', '#f5b971', '-pointsize', '27', '-annotate', '+836+470', 'Unverified',
  '-fill', '#4dffb5', '-pointsize', '33', '-annotate', '+72+582', 'ranjithrosan17.github.io/Quasnooze/challenge/',
  '-font', 'DejaVu-Sans', '-fill', '#8b94a3', '-pointsize', '25', '-gravity', 'southeast', '-annotate', '+72+58', 'No install · No account',
  '-depth', '8', '-strip', '-define', 'png:compression-level=9', master,
];

try {
  execFileSync('convert', args, { stdio: 'inherit' });
} catch (err) {
  if (err.code === 'ENOENT') {
    console.error('error: ImageMagick `convert` not found on PATH — install ImageMagick to render the social cards.');
    process.exit(1);
  }
  throw err;
}
// og-image: same artwork at the 1200x630 Open Graph size (imperceptible 5% vertical fit).
execFileSync('convert', [master, '-resize', '1200x630!', '-colors', '256', '-strip', '-define', 'png:compression-level=9', ogImage], { stdio: 'inherit' });
for (const file of [master, ogImage]) {
  console.log(`wrote ${path.relative(root, file)} (${fs.statSync(file).size} bytes)`);
}
