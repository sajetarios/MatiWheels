#!/usr/bin/env python3
"""Create a compact, reproducible Mati road dataset from a local OSM PBF.
No downloads, credentials, personal contributor metadata or inferred geometry.
Requires pyosmium (see README). The bbox includes a margin around all 26 barangays.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import osmium

BOUNDS = (6.24, 126.07, 7.14, 126.41)  # south, west, north, east
HIGHWAYS = frozenset('motorway motorway_link trunk trunk_link primary primary_link secondary secondary_link tertiary tertiary_link unclassified residential living_street service track road'.split())
PREFIXES = ('access', 'vehicle', 'motor_vehicle', 'motorcar', 'motorcycle', 'oneway', 'maxspeed', 'restriction')
KEYS = frozenset('highway name ref junction surface smoothness service barrier ford construction proposed route area toll lanes width maxheight maxwidth maxweight'.split())


def relevant(tags):
    return {t.k: t.v for t in tags if t.k in KEYS or any(t.k == p or t.k.startswith(p + ':') for p in PREFIXES)}


def inside(lat, lon):
    return BOUNDS[0] <= lat <= BOUNDS[2] and BOUNDS[1] <= lon <= BOUNDS[3]


class Extractor(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.nodes = {}
        self.node_tags = {}
        self.ways = []
        self.relations = []
        self.way_ids = set()
        self.missing_ways = 0

    def node(self, node):
        if not node.location.valid() or not inside(node.location.lat, node.location.lon):
            return
        t = relevant(node.tags)
        if t and ('barrier' in t or 'ford' in t or any(k.startswith(('access', 'vehicle', 'motor_vehicle', 'motorcar', 'motorcycle')) for k in t)):
            self.node_tags[node.id] = t

    def way(self, way):
        tags = relevant(way.tags)
        if tags.get('highway') not in HIGHWAYS:
            return
        refs = []
        for n in way.nodes:
            if not n.location.valid():
                # A missing coordinate must never produce an invented connector.
                refs.append(None)
            else:
                refs.append((n.ref, n.location.lat, n.location.lon))
        if not any(n and inside(n[1], n[2]) for n in refs):
            return
        if any(n is None for n in refs):
            self.missing_ways += 1
            return
        runs, run = [], []
        for n in refs:
            if inside(n[1], n[2]):
                run.append(n)
            else:
                if len(run) >= 2:
                    runs.append(run)
                run = []
        if len(run) >= 2:
            runs.append(run)
        for run in runs:
            self.ways.append([way.id, [n[0] for n in run], tags])
            self.way_ids.add(way.id)
            for ident, lat, lon in run:
                self.nodes[ident] = [round(lat, 7), round(lon, 7)]

    def relation(self, rel):
        if rel.tags.get('type') != 'restriction' and not str(rel.tags.get('type', '')).startswith('restriction:'):
            return
        members = [[m.type, m.ref, m.role] for m in rel.members]
        if not any(t == 'w' and ref in self.way_ids for t, ref, _ in members):
            return
        tags = relevant(rel.tags)
        if rel.tags.get('except'):
            tags['except'] = rel.tags['except']
        if rel.tags.get('type'):
            tags['type'] = rel.tags['type']
        self.relations.append([rel.id, members, tags])


def main():
    p = argparse.ArgumentParser()
    p.add_argument('pbf', type=Path)
    p.add_argument('output', type=Path)
    p.add_argument('--source-url', required=True, help='Source URL of the local, licensed extract')
    args = p.parse_args()
    if not args.source_url.startswith('https://'):
        p.error('Use a documented HTTPS extract URL')
    with args.pbf.open('rb') as f:
        sha = hashlib.file_digest(f, 'sha256').hexdigest()
    reader = osmium.io.Reader(str(args.pbf))
    snapshot = reader.header().get('osmosis_replication_timestamp') or reader.header().get('timestamp')
    reader.close()
    if not snapshot:
        p.error('Source must contain a timestamp; do not infer a data date')
    h = Extractor()
    h.apply_file(str(args.pbf), locations=True, idx='flex_mem')
    if h.missing_ways:
        p.error(f'{h.missing_ways} road ways in region had missing node locations; use a complete regional extract')
    if not h.nodes or not h.ways:
        p.error('No road data in the bounding box')
    nodes = [[k, *v, h.node_tags[k]] if k in h.node_tags else [k, *v] for k, v in sorted(h.nodes.items())]
    h.ways.sort(key=lambda x: (x[0], x[1][0]))
    h.relations.sort(key=lambda x: x[0])
    dataset = dict(schema=1, source=dict(url=args.source_url, snapshot=snapshot, sha256=sha,
        attribution='© OpenStreetMap contributors', license='ODbL-1.0', licenseUrl='https://opendatacommons.org/licenses/odbl/1-0/',
        copyrightUrl='https://www.openstreetmap.org/copyright', bounds=list(BOUNDS), derivation='adjacent OSM way-node references within region; no inferred links'),
        nodes=nodes, ways=h.ways, restrictions=h.relations)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open('wb') as f:
        with gzip.GzipFile(filename='', mode='wb', fileobj=f, mtime=0, compresslevel=9) as g:
            g.write(json.dumps(dataset, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode())
    print(json.dumps({'snapshot': snapshot, 'inputSha256': sha, 'nodes': len(nodes), 'wayRuns': len(h.ways), 'restrictionRelations': len(h.relations), 'outputBytes': args.output.stat().st_size}, indent=2))

if __name__ == '__main__':
    main()
