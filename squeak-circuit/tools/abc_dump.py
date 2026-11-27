import zlib, struct, sys, json, re

data = open(sys.argv[1], 'rb').read()
assert data[:3] == b'CWS'
body = zlib.decompress(data[8:])
nbits = body[0] >> 3
pos = (5 + nbits * 4 + 7) // 8 + 4

def u30(b, p):
    r = 0; s = 0
    while True:
        x = b[p]; p += 1
        r |= (x & 0x7f) << s; s += 7
        if not x & 0x80 or s >= 35:
            return r, p

out = {'ints': [], 'doubles': [], 'strings': [], 'tags': {}}
while pos < len(body):
    code_len = struct.unpack_from('<H', body, pos)[0]; pos += 2
    code, ln = code_len >> 6, code_len & 0x3f
    if ln == 0x3f:
        ln = struct.unpack_from('<I', body, pos)[0]; pos += 4
    tag = body[pos:pos + ln]; pos += ln
    out['tags'][code] = out['tags'].get(code, 0) + 1
    if code == 0: break
    if code != 82: continue
    p = 4
    while tag[p] != 0: p += 1
    p += 1 + 4
    n, p = u30(tag, p)
    for _ in range(max(0, n - 1)):
        v, p = u30(tag, p); out['ints'].append(v if v < 2**31 else v - 2**32)
    n, p = u30(tag, p)
    for _ in range(max(0, n - 1)):
        v, p = u30(tag, p)
    n, p = u30(tag, p)
    for _ in range(max(0, n - 1)):
        out['doubles'].append(struct.unpack_from('<d', tag, p)[0]); p += 8
    n, p = u30(tag, p)
    for _ in range(max(0, n - 1)):
        l, p = u30(tag, p)
        out['strings'].append(tag[p:p + l].decode('utf-8', 'replace')); p += l

json.dump(out, open(sys.argv[2], 'w'))
print('tags', out['tags'])
print('strings', len(out['strings']), 'ints', len(out['ints']), 'doubles', len(out['doubles']))
