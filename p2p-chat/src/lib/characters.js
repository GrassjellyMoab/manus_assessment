// Built-in profile characters. These are plain data, drawn by <CharacterArt>.
// An avatar only ever carries a character id, so no image or markup is sent or received for them.

const O = '#151515'

const PIXEL_COLORS = { k: O, w: '#ffffff', r: '#ff5d73', y: '#ffd23f' }
const px = (label, palette, rows) => ({ label, style: 'pixel', palette: { ...PIXEL_COLORS, ...palette }, rows })

const cartoon = (label, ops) => ({ label, style: 'cartoon', ops })
const S = { s: O, sw: 4 }
const sleek = (label, ops) => ({ label, style: 'sleek', ops })
const W = { s: '#ffffff', sw: 3 }
const GLOW = '#7df9ff'

export const STYLES = [
  { id: 'pixel', label: 'Pixel' },
  { id: 'cartoon', label: 'Cartoon' },
  { id: 'sleek', label: 'Sleek' },
]

export const CHARACTERS = {
  // ---------- Pixel (12 x 12 sprites) ----------
  'px-cat': px('Pixel cat', { a: '#ff9f43', b: '#ffd9a8' }, [
    'kk........kk',
    'kakk....kkak',
    'kaaakkkkaaak',
    'kaaaaaaaaaak',
    'kaakaaaakaak',
    'kaakaaaakaak',
    'kaaaabbaaaak',
    'kaabbrrbbaak',
    'kaabbkkbbaak',
    'kaaabbbbaaak',
    '.kaaaaaaaak.',
    '..kkkkkkkk..',
  ]),
  'px-robot': px('Pixel robot', { a: '#9ad1ff', b: '#5aa0e0', c: '#ff5d73' }, [
    '.....cc.....',
    '.....kk.....',
    '..kkkkkkkk..',
    '.kaaaaaaaak.',
    '.kakkaakkak.',
    '.kakkaakkak.',
    '.kaaaaaaaak.',
    '.kabbbbbbak.',
    '.kakwkwkwak.',
    '.kaaaaaaaak.',
    '..kkkkkkkk..',
    '..kk....kk..',
  ]),
  'px-ghost': px('Pixel ghost', { a: '#ffffff' }, [
    '....kkkk....',
    '..kkaaaakk..',
    '.kaaaaaaaak.',
    '.kaaaaaaaak.',
    'kaakkaakkaak',
    'kaakkaakkaak',
    'kaaaaaaaaaak',
    'kaaaaakkaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kakkakkakkak',
  ]),
  'px-alien': px('Pixel alien', { a: '#a5e86b' }, [
    '....kkkk....',
    '..kkaaaakk..',
    '.kaaaaaaaak.',
    'kaaaaaaaaaak',
    'kakkkaakkkak',
    'kakkkaakkkak',
    'kaakkaakkaak',
    'kaaaaaaaaaak',
    '.kaaaakaaak.',
    '..kaaaaaaak.',
    '...kkkkkkk..',
    '............',
  ]),
  'px-shroom': px('Pixel mushroom', { a: '#ff5d73', b: '#fbe7c6' }, [
    '....kkkk....',
    '..kkaaaakk..',
    '.kaawwaaaak.',
    'kaawwaaawwak',
    'kaaaaaaawwak',
    'kaaaaaaaaaak',
    '.kkkkkkkkkk.',
    '..kbbbbbbk..',
    '..kbkbbkbk..',
    '..kbbbbbbk..',
    '..kbbrrbbk..',
    '...kkkkkk...',
  ]),
  'px-knight': px('Pixel knight', { a: '#c0c8d8', c: '#ff5d73' }, [
    '.....cc.....',
    '....cckk....',
    '..kkkkkkkk..',
    '.kaaaaaaaak.',
    '.kaaaaaaaak.',
    '.kkkkkkkkkk.',
    '.kkwkkkkwkk.',
    '.kkkkkkkkkk.',
    '.kaaaaaaaak.',
    '.kaaakkaaak.',
    '.kaaaaaaaak.',
    '..kkkkkkkk..',
  ]),
  'px-slime': px('Pixel slime', { a: '#5ee0a0' }, [
    '............',
    '............',
    '....kkkk....',
    '..kkaaaakk..',
    '.kaaaaaaaak.',
    '.kaakaakaak.',
    '.kaakaakaak.',
    'kaaaaaaaaaak',
    'kaaakkkkaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kkkkkkkkkkkk',
  ]),
  'px-heart': px('Pixel heart', { a: '#ff5d73' }, [
    '............',
    '..kkk..kkk..',
    '.kaaakkaaak.',
    'kaaaaaaaaaak',
    'kaakaaaakaak',
    'kaakaaaakaak',
    'kaaaaaaaaaak',
    'kaaaakkaaaak',
    '.kaaaaaaaak.',
    '..kaaaaaak..',
    '...kaaaak...',
    '....kkkk....',
  ]),

  // ---------- Cartoon (chunky outline, flat color, 64 x 64) ----------
  'ch-cat': cartoon('Cartoon cat', [
    { k: 'p', d: 'M12 30 L14 8 L28 18 Z', f: '#ff9f43', ...S },
    { k: 'p', d: 'M52 30 L50 8 L36 18 Z', f: '#ff9f43', ...S },
    { k: 'r', x: 10, y: 16, w: 44, h: 38, rx: 16, f: '#ffb454', ...S },
    { k: 'c', cx: 24, cy: 34, r: 3.5, f: O },
    { k: 'c', cx: 40, cy: 34, r: 3.5, f: O },
    { k: 'p', d: 'M29 42 L35 42 L32 46 Z', f: '#ff5d73', s: O, sw: 2 },
    { k: 'p', d: 'M32 46 L32 49 M26 50 Q32 54 38 50', f: 'none', s: O, sw: 2.5 },
  ]),
  'ch-bear': cartoon('Cartoon bear', [
    { k: 'c', cx: 15, cy: 17, r: 9, f: '#c98a5a', ...S },
    { k: 'c', cx: 49, cy: 17, r: 9, f: '#c98a5a', ...S },
    { k: 'c', cx: 32, cy: 36, r: 22, f: '#c98a5a', ...S },
    { k: 'c', cx: 32, cy: 43, r: 10, f: '#f0d2ae', s: O, sw: 2.5 },
    { k: 'c', cx: 23, cy: 32, r: 3, f: O },
    { k: 'c', cx: 41, cy: 32, r: 3, f: O },
    { k: 'r', x: 28, y: 39, w: 8, h: 5, rx: 2.5, f: O },
  ]),
  'ch-robot': cartoon('Cartoon robot', [
    { k: 'p', d: 'M32 14 L32 6', f: 'none', ...S },
    { k: 'c', cx: 32, cy: 6, r: 3.5, f: '#ff5d73', s: O, sw: 2.5 },
    { k: 'r', x: 10, y: 14, w: 44, h: 40, rx: 9, f: '#9ad1ff', ...S },
    { k: 'r', x: 17, y: 24, w: 13, h: 13, rx: 3, f: '#ffffff', s: O, sw: 2.5 },
    { k: 'r', x: 34, y: 24, w: 13, h: 13, rx: 3, f: '#ffffff', s: O, sw: 2.5 },
    { k: 'c', cx: 24, cy: 31, r: 3, f: O },
    { k: 'c', cx: 40, cy: 31, r: 3, f: O },
    { k: 'r', x: 21, y: 43, w: 22, h: 6, rx: 3, f: '#ffffff', s: O, sw: 2.5 },
  ]),
  'ch-frog': cartoon('Cartoon frog', [
    { k: 'c', cx: 19, cy: 20, r: 9, f: '#ffffff', ...S },
    { k: 'c', cx: 45, cy: 20, r: 9, f: '#ffffff', ...S },
    { k: 'r', x: 8, y: 24, w: 48, h: 30, rx: 15, f: '#7ed957', ...S },
    { k: 'c', cx: 19, cy: 21, r: 3.5, f: O },
    { k: 'c', cx: 45, cy: 21, r: 3.5, f: O },
    { k: 'p', d: 'M20 41 Q32 51 44 41', f: 'none', s: O, sw: 3 },
  ]),
  'ch-ghost': cartoon('Cartoon ghost', [
    { k: 'p', d: 'M12 56 L12 28 Q12 8 32 8 Q52 8 52 28 L52 56 L44 49 L38 56 L32 49 L26 56 L20 49 Z', f: '#ffffff', ...S },
    { k: 'c', cx: 24, cy: 28, r: 4, f: O },
    { k: 'c', cx: 40, cy: 28, r: 4, f: O },
    { k: 'c', cx: 32, cy: 40, r: 3.5, f: O },
    { k: 'c', cx: 18, cy: 36, r: 3, f: '#ffb3c1' },
    { k: 'c', cx: 46, cy: 36, r: 3, f: '#ffb3c1' },
  ]),
  'ch-alien': cartoon('Cartoon alien', [
    { k: 'p', d: 'M32 8 Q56 12 54 36 Q50 56 32 56 Q14 56 10 36 Q8 12 32 8 Z', f: '#a5e86b', ...S },
    { k: 'p', d: 'M13 28 Q22 24 28 37 Q19 41 13 28 Z', f: O, s: O, sw: 1 },
    { k: 'p', d: 'M51 28 Q42 24 36 37 Q45 41 51 28 Z', f: O, s: O, sw: 1 },
    { k: 'p', d: 'M27 47 Q32 50 37 47', f: 'none', s: O, sw: 2.5 },
  ]),
  'ch-shroom': cartoon('Cartoon mushroom', [
    { k: 'r', x: 18, y: 32, w: 28, h: 24, rx: 9, f: '#f7e3c4', ...S },
    { k: 'p', d: 'M5 36 Q5 7 32 7 Q59 7 59 36 Z', f: '#ff5d73', ...S },
    { k: 'c', cx: 20, cy: 22, r: 5, f: '#ffffff' },
    { k: 'c', cx: 42, cy: 19, r: 4, f: '#ffffff' },
    { k: 'c', cx: 32, cy: 28, r: 3, f: '#ffffff' },
    { k: 'c', cx: 27, cy: 45, r: 2.8, f: O },
    { k: 'c', cx: 37, cy: 45, r: 2.8, f: O },
  ]),
  'ch-ninja': cartoon('Cartoon ninja', [
    { k: 'c', cx: 32, cy: 34, r: 24, f: '#2b2b2b', ...S },
    { k: 'r', x: 9, y: 26, w: 46, h: 15, rx: 6, f: '#f2d2a9', s: O, sw: 3 },
    { k: 'c', cx: 23, cy: 33.5, r: 3, f: O },
    { k: 'c', cx: 41, cy: 33.5, r: 3, f: O },
    { k: 'p', d: 'M54 22 L62 14 M54 30 L62 36', f: 'none', s: '#ff5d73', sw: 4 },
  ]),

  // ---------- Sleek / futuristic (line art with a cyan glow, 64 x 64) ----------
  'sl-visor': sleek('Visor', [
    { k: 'r', x: 12, y: 10, w: 40, h: 44, rx: 18, f: 'rgba(255,255,255,.12)', ...W },
    { k: 'r', x: 18, y: 26, w: 28, h: 12, rx: 6, f: GLOW, s: '#ffffff', sw: 2 },
    { k: 'p', d: 'M26 46 H38', f: 'none', ...W },
  ]),
  'sl-orb': sleek('Orb', [
    { k: 'c', cx: 32, cy: 32, r: 22, f: 'none', ...W },
    { k: 'c', cx: 32, cy: 32, r: 12, f: 'rgba(125,249,255,.45)', s: GLOW, sw: 3 },
    { k: 'c', cx: 32, cy: 32, r: 3.5, f: '#ffffff' },
    { k: 'p', d: 'M6 40 Q32 56 58 24', f: 'none', s: GLOW, sw: 2 },
  ]),
  'sl-drone': sleek('Drone', [
    { k: 'r', x: 16, y: 24, w: 32, h: 20, rx: 10, f: 'rgba(255,255,255,.12)', ...W },
    { k: 'c', cx: 32, cy: 34, r: 5, f: GLOW, s: '#ffffff', sw: 2 },
    { k: 'p', d: 'M6 18 H24 M40 18 H58 M24 24 L20 18 M40 24 L44 18 M26 44 L22 52 M38 44 L42 52', f: 'none', ...W },
  ]),
  'sl-hex': sleek('Hex', [
    { k: 'p', d: 'M32 6 L54 19 L54 45 L32 58 L10 45 L10 19 Z', f: 'rgba(255,255,255,.1)', ...W },
    { k: 'p', d: 'M32 20 L44 40 L20 40 Z', f: 'rgba(125,249,255,.5)', s: GLOW, sw: 3 },
  ]),
  'sl-bolt': sleek('Bolt', [
    { k: 'p', d: 'M36 5 L15 36 H30 L26 59 L49 26 H34 Z', f: 'rgba(125,249,255,.45)', ...W },
  ]),
  'sl-catbot': sleek('Cat bot', [
    { k: 'p', d: 'M14 28 L16 8 L29 17 M50 28 L48 8 L35 17', f: 'none', ...W },
    { k: 'r', x: 11, y: 16, w: 42, h: 36, rx: 15, f: 'rgba(255,255,255,.12)', ...W },
    { k: 'p', d: 'M21 33 H28 M36 33 H43', f: 'none', s: GLOW, sw: 4 },
    { k: 'p', d: 'M28 43 Q32 46 36 43', f: 'none', ...W },
  ]),
  'sl-android': sleek('Android', [
    { k: 'r', x: 14, y: 8, w: 36, h: 46, rx: 15, f: 'rgba(255,255,255,.12)', ...W },
    { k: 'p', d: 'M14 31 H50', f: 'none', s: 'rgba(255,255,255,.4)', sw: 1.5 },
    { k: 'p', d: 'M22 24 H29 M35 24 H42', f: 'none', s: GLOW, sw: 4 },
    { k: 'p', d: 'M26 43 H38', f: 'none', ...W },
  ]),
  'sl-rocket': sleek('Rocket', [
    { k: 'p', d: 'M32 5 Q47 18 44 36 L40 46 H24 L20 36 Q17 18 32 5 Z', f: 'rgba(255,255,255,.12)', ...W },
    { k: 'c', cx: 32, cy: 24, r: 5.5, f: GLOW, s: '#ffffff', sw: 2 },
    { k: 'p', d: 'M24 40 L13 51 L23 47 M40 40 L51 51 L41 47 M28 51 L32 60 L36 51', f: 'none', ...W },
  ]),
}

export const CHARACTER_IDS = Object.keys(CHARACTERS)
export const idsForStyle = (style) => CHARACTER_IDS.filter((id) => CHARACTERS[id].style === style)
