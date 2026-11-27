import { test } from "node:test";
import assert from "node:assert/strict";
import { OutputBuffer, incompleteEscapeAt, render } from "../src/buffer.js";
import { keyToBytes } from "../src/keys.js";

test("buffer keeps absolute offsets after eviction and reports dropped chars", () => {
  const b = new OutputBuffer(100);
  b.append("a".repeat(100));
  b.append("b".repeat(100));
  b.append("c".repeat(100));
  assert.equal(b.end, 300);
  assert.ok(b.start > 0, "old output evicted");
  const s = b.slice(0, 50);
  assert.equal(s.from, b.start);
  assert.equal(s.dropped, b.start);
  assert.equal(b.slice(b.end, 10).text, "");
});

test("buffer reads a mid-range cursor exactly", () => {
  const b = new OutputBuffer(1000);
  b.append("0123456789");
  assert.deepEqual(b.slice(3, 4), { from: 3, to: 7, text: "3456", dropped: 0 });
});

test("render strips colors, OSC titles and control chars", () => {
  assert.equal(render("\x1b[31mred\x1b[0m \x1b]0;title\x07ok\x07", true), "red ok");
  assert.equal(render("\x1b[?2004hhi", true), "hi");
});

test("render collapses carriage-return progress bars and CRLF", () => {
  assert.equal(render("10%\r50%\r100%\r\ndone\r\n", true), "100%\ndone\n");
});

test("render raw mode is untouched", () => {
  assert.equal(render("\x1b[1mx", false), "\x1b[1mx");
});

test("incompleteEscapeAt detects a split escape sequence only", () => {
  assert.equal(incompleteEscapeAt("abc\x1b[3"), 3);
  assert.equal(incompleteEscapeAt("abc\x1b"), 3);
  assert.equal(incompleteEscapeAt("abc\x1b[31m"), -1);
  assert.equal(incompleteEscapeAt("plain"), -1);
});

test("keys map to terminal bytes and reject unknown names", () => {
  assert.equal(keyToBytes("ctrl-c"), "\x03");
  assert.equal(keyToBytes("Ctrl-D"), "\x04");
  assert.equal(keyToBytes("up"), "\x1b[A");
  assert.equal(keyToBytes("enter"), "\r");
  assert.throws(() => keyToBytes("hyper-q"), /Unknown key/);
});
