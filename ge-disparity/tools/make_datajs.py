#!/usr/bin/env python3
"""Builds data.js: every tradeable RS3 item (id, name, GE buy limit, members, icon, high alch) plus an offline
price snapshot (real-time instabuy/instasell, 1h + 24h averages, GE guide prices).

Usage: make_datajs.py <work dir with mapping.json latest.json 1h.json 24h.json geprices.json> <out data.js>
"""
import json, os, sys, time

W, OUT = sys.argv[1], sys.argv[2]
def load(n): return json.load(open(os.path.join(W, n)))

mapping = load('mapping.json')
latest = load('latest.json')['data']
h1, d1 = load('1h.json'), load('24h.json')
guide = load('geprices.json')

items = []
for m in sorted(mapping, key=lambda m: m['name'].lower()):
    icon = m.get('icon') or ''
    items.append([m['id'], m['name'], m.get('limit') or 0, 1 if m.get('members') else 0,
                  0 if icon == m['name'] + '.png' else icon, m.get('highalch') or 0])

def lat(v): return [v.get('high'), v.get('highTime'), v.get('low'), v.get('lowTime')]
def avg(v): return [v.get('avgHighPrice'), v.get('highPriceVolume') or 0, v.get('avgLowPrice'), v.get('lowPriceVolume') or 0]
names = {m['name'] for m in mapping}
snap = {
    'fetchedAt': int(time.time() * 1000),
    'latest': {k: lat(v) for k, v in latest.items()},
    'h1': {'ts': h1.get('timestamp'), 'd': {k: avg(v) for k, v in h1['data'].items()}},
    'd1': {'ts': d1.get('timestamp'), 'd': {k: avg(v) for k, v in d1['data'].items()}},
    'guide': {'updated': guide.get('%LAST_UPDATE%'), 'updatedText': guide.get('%LAST_UPDATE_F%'),
              'prices': {k: v for k, v in guide.items() if k in names}},
}
data = {'built': int(time.time()), 'items': items, 'snap': snap}
out = ('/* Generated from prices.runescape.wiki (real-time GE trades) and the RuneScape Wiki (GE guide prices). '
       'Do not edit by hand; run tools/update_data.sh. */\nwindow.GE_DATA=' + json.dumps(data, separators=(',', ':')) + ';\n')
open(OUT, 'w').write(out)
print(f'{len(out)//1024} KB, {len(items)} items, {len(snap["latest"])} live prices, {len(snap["guide"]["prices"])} guide prices')
