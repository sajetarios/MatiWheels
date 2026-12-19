"""Package decoded OpenFreeMap /planet XYZ tiles named z-x-y (pmtiles 3.8.2)."""
from pathlib import Path
from pmtiles.writer import Writer
from pmtiles.tile import Compression, TileType, zxy_to_tileid
import gzip, math, sys

def tiles():
    for z in range(10, 15):
        n = 2**z
        def x(lon): return int((180+lon)*n/360)
        def y(lat): return int(n*(1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2)
        for i in range(x(126.09), x(126.39)+1):
            for j in range(y(7.05), y(6.84)+1):
                yield zxy_to_tileid(z,i,j), f'{z}-{i}-{j}'

with open(sys.argv[2], 'wb') as output:
    writer = Writer(output)
    for tile_id, name in sorted(tiles()):
        data = (Path(sys.argv[1])/name).read_bytes()
        assert data and data[0] == 26, name
        writer.write_tile(tile_id, gzip.compress(data, mtime=0))
    writer.finalize(dict(tile_type=TileType.MVT, tile_compression=Compression.GZIP,
        min_lon_e7=1260900000, min_lat_e7=68400000, max_lon_e7=1263900000, max_lat_e7=70500000,
        center_lon_e7=1262100000, center_lat_e7=69500000, center_zoom=13),
        {'name':'Mati', 'attribution':'OpenFreeMap © OpenMapTiles © OpenStreetMap contributors (ODbL)'})
