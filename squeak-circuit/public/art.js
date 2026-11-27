// Chunky 3x5 pixel font and hamster sprites authored as text pixel maps.

const GLYPHS = {
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
  K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
  P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
  Z: '111001010100111', 0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110',
  4: '101101111001001', 5: '111100110001110', 6: '011100111101111', 7: '111001010010010', 8: '111101111101111',
  9: '111101111001110', ' ': '000000000000000', '.': '000000000000010', ':': '000010000010000', '!': '010010010000010',
  '-': '000000111000000', '+': '000010111010000', '/': '001001010100100', '?': '110001010000010', "'": '010010000000000',
  '<': '001010100010001', '>': '100010001010100', '=': '000111000111000', ',': '000000000010100', '%': '101001010100101',
  '^': '010101000000000', '#': '101111101111101',
};

export function textWidth(str, s = 1) {
  return str.length * 4 * s - s;
}

export function drawText(ctx, str, x, y, s = 1, color = '#fff', shadow = 'rgba(0,0,0,0.55)') {
  str = String(str).toUpperCase();
  const draw = (ox, oy, c) => {
    ctx.fillStyle = c;
    for (let i = 0; i < str.length; i++) {
      const g = GLYPHS[str[i]] ?? GLYPHS['?'];
      for (let p = 0; p < 15; p++) {
        if (g[p] === '1') ctx.fillRect(Math.round(x + ox + (i * 4 + (p % 3)) * s), Math.round(y + oy + Math.floor(p / 3) * s), s, s);
      }
    }
  };
  if (shadow) draw(s, s, shadow);
  draw(0, 0, color);
}

export function drawTextCentered(ctx, str, cx, y, s, color, shadow) {
  drawText(ctx, str, Math.round(cx - textWidth(String(str), s) / 2), y, s, color, shadow);
}

// 12x12 maps. Palette: o outline, f fur, b belly, e eye, n nose, p pink (ears/feet), w white shine, t tear/sweat, s shut eye.
const POSES = {
  run0: [
    '............',
    '..oo....oo..',
    '.opfo..ofpo.',
    '.offfoofffo.',
    'offffffffffo',
    'offeffffeffo',
    'ofwffnnffwfo',
    'ofbbbbbbbbfo',
    '.obbbbbbbbo.',
    '..obbbbbbo..',
    '.pp.o..o.pp.',
    '............',
  ],
  run1: [
    '............',
    '..oo....oo..',
    '.opfo..ofpo.',
    '.offfoofffo.',
    'offffffffffo',
    'offeffffeffo',
    'ofwffnnffwfo',
    'ofbbbbbbbbfo',
    '.obbbbbbbbo.',
    '..obbbbbbo..',
    '...pp..pp...',
    '............',
  ],
  tuck: [
    '............',
    '............',
    '....oooo....',
    '..oofpffoo..',
    '.offffffffo.',
    '.ofssffssfo.',
    'offffnnffffo',
    'offbbbbbbffo',
    'offbbbbbbffo',
    '.offbbbbffo.',
    '..oooooooo..',
    '............',
  ],
  air: [
    '.pp......pp.',
    '.ooo....ooo.',
    '.opfo..ofpo.',
    '.offfoofffo.',
    'offffffffffo',
    'ofeeffffeefo',
    'ofeeffffeefo',
    'ofbbbonbbbfo',
    '.obbboobbbo.',
    '..obbbbbbo..',
    '..pp....pp..',
    '............',
  ],
  sad: [
    '............',
    '..oo....oo..',
    '.opfo..ofpo.',
    '.offfoofffo.',
    'offffffffffo',
    'offeffffefto',
    'ofeffnnffeto',
    'ofbbbbbbbbfo',
    '.obbboobbbo.',
    '..obbbbbbo..',
    '.pp.o..o.pp.',
    '............',
  ],
  dizzy: [
    '............',
    '..oo....oo..',
    '.opfo..ofpo.',
    '.offfoofffo.',
    'offffffffffo',
    'ofefefefeffo',
    'offeffffefo.',
    'ofefefnefefo',
    '.obbboobbbo.',
    '..obbbbbbo..',
    '.pp.o..o.pp.',
    '............',
  ],
  cheer: [
    'pp........pp',
    'oo.oo..oo.oo',
    '.oopfooofpo.',
    '..offfoofffo',
    '.offffffffo.',
    'offsffffsffo',
    'ofpffnnffpfo',
    'ofbboooobbfo',
    '.obbbppbbbo.',
    '..obbbbbbo..',
    '.pp.o..o.pp.',
    '............',
  ],
};

// Two hamsters with distinct coats so each screen reads at a glance.
export const COATS = [
  { f: '#e8952e', b: '#fde7c2', o: '#5a2b10', p: '#ff9db0', ball: 'rgba(255,214,140,0.20)', rim: '#ffd27a', trail: [255, 170, 60], name: 'P1' },
  { f: '#9a9fb0', b: '#f4f4f7', o: '#2c2f3d', p: '#ff9db0', ball: 'rgba(150,210,255,0.20)', rim: '#8fd3ff', trail: [90, 190, 255], name: 'P2' },
];

const cache = new Map();

export function hamsterSprite(pose, coat) {
  const key = pose + coat.f;
  if (cache.has(key)) return cache.get(key);
  const map = POSES[pose];
  const c = new OffscreenCanvas(12, 12);
  const g = c.getContext('2d');
  const pal = { o: coat.o, f: coat.f, b: coat.b, e: '#111', n: '#d9546b', p: coat.p, w: '#fff', t: '#7ad0ff', s: coat.o };
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
    const ch = map[y][x];
    if (ch === '.') continue;
    g.fillStyle = pal[ch];
    g.fillRect(x, y, 1, 1);
  }
  cache.set(key, c);
  return c;
}

// Deterministic hash noise for scenery so both screens draw the same cage.
export function hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
