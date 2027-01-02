// 5x7 printer font, ASCII 32 to 95, one byte per column, lowest bit at the top.
const GLYPHS =
  "0000000000" + "00005f0000" + "0007000700" + "147f147f14" + "242a7f2a12" + "2313086462" + "3649552250" + "0008070300" +
  "001c224100" + "0041221c00" + "14083e0814" + "08083e0808" + "0050300000" + "0808080808" + "0060600000" + "2010080402" +
  "3e5149453e" + "00427f4000" + "4261514946" + "2141454b31" + "1814127f10" + "2745454539" + "3c4a494930" + "0171090503" +
  "3649494936" + "064949291e" + "0036360000" + "0056360000" + "0814224100" + "1414141414" + "0041221408" + "0201510906" +
  "324979413e" + "7e1111117e" + "7f49494936" + "3e41414122" + "7f4141221c" + "7f49494941" + "7f09090901" + "3e4149497a" +
  "7f0808087f" + "00417f4100" + "2040413f01" + "7f08142241" + "7f40404040" + "7f020c027f" + "7f0408107f" + "3e4141413e" +
  "7f09090906" + "3e4151215e" + "7f09192946" + "4649494931" + "01017f0101" + "3f4040403f" + "1f2040201f" + "3f4038403f" +
  "6314081463" + "0708700807" + "6151494543" + "007f414100" + "0204081020" + "0041417f00" + "0402010204" + "4040404040";

export const COLUMNS = 24;
export const PAPER_WIDTH = 1024;
const DOT = 6;
const MARGIN = (PAPER_WIDTH - COLUMNS * 6 * DOT) / 2;
const LINE = 68;

function printText(ctx, text, col, y, tall = 1) {
  const chars = [...String(text).toUpperCase()];
  chars.forEach((ch, i) => {
    const code = ch.charCodeAt(0) - 32;
    if (code < 0 || code > 63) return;
    for (let c = 0; c < 5; c++) {
      const bits = parseInt(GLYPHS.slice(code * 10 + c * 2, code * 10 + c * 2 + 2), 16);
      for (let r = 0; r < 7; r++) {
        if (bits & (1 << r)) {
          ctx.fillRect(MARGIN + ((col + i) * 6 + c) * DOT, y + r * DOT * tall, DOT + 0.6, DOT * tall + 0.6);
        }
      }
    }
  });
}

export function wrap(text, width = COLUMNS) {
  const out = [];
  let line = "";
  for (const word of String(text).split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) {
      out.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) out.push(line);
  return out;
}

function lineHeight(item) {
  if (item.gap) return item.gap * LINE;
  return item.big ? LINE * 1.75 : LINE;
}

/** Draws a receipt and returns where each marked line starts, in pixels. */
export function drawReceipt(canvas, lines, { top = 120, bottom = 60, paper = "#fbfbf8", ink = "#1b1b1d" } = {}) {
  const height = lines.reduce((sum, item) => sum + lineHeight(item), top + bottom);
  canvas.width = PAPER_WIDTH;
  canvas.height = Math.round(height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = ink;
  const marks = {};
  let y = top;
  for (const item of lines) {
    if (item.mark) marks[item.mark] = y;
    const tall = item.big ? 2 : 1;
    if (item.rule) {
      for (let c = 0; c < COLUMNS * 6; c += 4) ctx.fillRect(MARGIN + c * DOT, y + 3 * DOT, DOT * 2, DOT * 0.7);
    } else if (item.l !== undefined) {
      printText(ctx, item.l, 0, y, tall);
      const r = String(item.r);
      printText(ctx, r, COLUMNS - r.length, y, tall);
    } else if (item.t) {
      const col = item.center ? Math.floor((COLUMNS - item.t.length) / 2) : 0;
      printText(ctx, item.t, col, y, tall);
    }
    y += lineHeight(item);
  }
  marks.end = y;
  return marks;
}

export const INKS = { VERIFIED: "#1a3fc7", CONTRADICTED: "#d3210b", UNVERIFIED: "#1b1b1d" };

/** A rubber stamp mark with worn edges, on a transparent canvas. */
export function drawStamp(canvas, word, color = INKS[word] || INKS.UNVERIFIED) {
  canvas.width = 900;
  canvas.height = 300;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 900, 300);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 16;
  ctx.strokeRect(22, 34, 856, 232);
  ctx.lineWidth = 5;
  ctx.strokeRect(44, 56, 812, 188);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let size = 170;
  do {
    size -= 4;
    ctx.font = `700 ${size}px "Instrument Sans", Arial, sans-serif`;
  } while (ctx.measureText(word).width > 750);
  ctx.fillText(word, 450, 158);

  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 2600; i++) {
    ctx.globalAlpha = 0.25 + rand() * 0.6;
    const r = rand() ** 3 * 5 + 0.6;
    ctx.beginPath();
    ctx.arc(rand() * 900, rand() * 300, r, 0, 7);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}
