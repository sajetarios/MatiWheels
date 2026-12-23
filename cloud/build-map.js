import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { extent } from "./mati-tiles.js";

// A script-free, local Leaflet layer also works on WebViews without WebGL.
function streets(tile, z) {
  let svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 4096 4096"><rect width="4096" height="4096" fill="#f4f2ec"/>';
  for (const name of [
    "landcover",
    "water",
    "building",
    "waterway",
    "transportation",
    "transportation_name",
    "place",
  ]) {
    const layer = tile.layers[name];
    const labels = new Set();
    for (let i = 0; i < (layer?.length || 0); i++) {
      const f = layer.feature(i),
        p = f.properties;
      const paths = f
        .loadGeometry()
        .map((line) =>
          line.map((pt) => [
            Math.round((pt.x * 4096) / layer.extent),
            Math.round((pt.y * 4096) / layer.extent),
          ]),
        );
      if (name === "transportation_name" || name === "place") {
        if (!p.name || labels.has(p.name)) continue;
        const line = paths[0],
          [x, y] = line[Math.floor(line.length / 2)];
        if (x < 400 || y < 180 || x > 3696 || y > 3916) continue;
        const size = name === "place" ? 172 : 120;
        if (labels.size >= 8) break;
        const text = String(p.name)
          .slice(0, 48)
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;");
        svg +=
          '<text x="' +
          x +
          '" y="' +
          y +
          '" text-anchor="middle" font-family="sans-serif" font-size="' +
          size +
          '" fill="#32445b" stroke="white" stroke-width="28" paint-order="stroke">' +
          text +
          "</text>";
        labels.add(p.name);
        continue;
      }
      const fill = {
        water: "#abdbef",
        landcover: "#d6e6cc",
        building: "#dbd7cf",
      }[name];
      const major = ["primary", "secondary", "trunk", "motorway"].includes(
        p.class,
      );
      const style = fill
        ? 'fill="' + fill + '" fill-rule="evenodd"'
        : 'fill="none" stroke="' +
          (name === "waterway" ? "#91cde9" : major ? "#e5a652" : "#9faeb8") +
          '" stroke-width="' +
          (major ? 48 : z === 14 ? 22 : 15) +
          '"';
      svg +=
        "<path " +
        style +
        ' d="' +
        paths.map((line) => "M" + line.join("L")).join("") +
        '"/>';
    }
  }
  return svg + "</svg>";
}

export async function buildMap(root) {
  const bytes = await readFile("maps/mati.pmtiles");
  const archive = new PMTiles({
    getKey: () => "mati",
    getBytes: async (o, l) => ({
      data: Uint8Array.from(bytes.subarray(o, o + l)).buffer,
    }),
  });
  for (let z = 10; z <= 14; z++) {
    const [west, north, east, south] = extent(z);
    for (let x = west; x <= east; x++) {
      const dir = root + "/mati/" + z + "/" + x;
      await mkdir(dir, { recursive: true });
      for (let y = north; y <= south; y++) {
        const { data } = await archive.getZxy(z, x, y);
        const tile = new VectorTile(new Pbf(new Uint8Array(data)));
        await writeFile(dir + "/" + y + ".pbf", new Uint8Array(data));
        await writeFile(dir + "/" + y + ".svg", streets(tile, z));
      }
    }
  }
}
