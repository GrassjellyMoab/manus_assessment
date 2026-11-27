import test from 'node:test';
import assert from 'node:assert/strict';
import { CHARACTERS, CHARACTER_IDS, STYLES, idsForStyle } from '../src/lib/characters.js';
import { sanitizeAvatar } from '../src/lib/client.js';

const COLOR = /^(#[0-9a-f]{6}|rgba\(\d+,\d+,\d+,\.?\d+\)|none)$/i;

test('T17 every built-in character is well formed and passes the receiver check', () => {
  assert.ok(CHARACTER_IDS.length >= 24);
  for (const s of STYLES) assert.ok(idsForStyle(s.id).length >= 8, `${s.id} has at least 8 characters`);
  for (const [id, c] of Object.entries(CHARACTERS)) {
    assert.ok(sanitizeAvatar({ kind: 'icon', id, color: 'teal' }), `${id} is accepted by sanitizeAvatar`);
    if (c.style === 'pixel') {
      assert.equal(c.rows.length, 12, id);
      for (const row of c.rows) {
        assert.equal(row.length, 12, `${id} row "${row}"`);
        for (const ch of row) assert.ok(ch === '.' || c.palette[ch], `${id} uses undefined palette letter "${ch}"`);
      }
    } else {
      assert.ok(c.ops.length > 0, id);
      for (const op of c.ops) {
        assert.ok(['r', 'c', 'p'].includes(op.k), `${id} op kind`);
        assert.match(op.f, COLOR, `${id} fill`);
        if (op.s) assert.match(op.s, COLOR, `${id} stroke`);
        if (op.k === 'p') assert.match(op.d, /^[MLQHVZ0-9 .,-]+$/, `${id} path data`);
      }
    }
  }
});
