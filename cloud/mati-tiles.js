import { PMTiles } from "pmtiles";

export const bounds = [126.09, 6.84, 126.39, 7.05];
export function extent(z) {
  const n = 2 ** z;
  const x = (lon) => Math.floor(((180 + lon) * n) / 360);
  const y = (lat) =>
    Math.floor(
      (n * (1 - Math.asinh(Math.tan((Math.PI * lat) / 180)) / Math.PI)) / 2,
    );
  return [x(bounds[0]), y(bounds[3]), x(bounds[2]), y(bounds[1])];
}

// No caller-controlled bucket key, byte offset, remote URL or credentials.
export async function matiTile(request, bucket) {
  const match = /^\/api\/mati\/(1[0-4])\/(\d{1,5})\/(\d{1,5})\.pbf$/.exec(
    new URL(request.url).pathname,
  );
  if (!bucket || request.method !== "GET" || !match)
    return new Response(null, { status: 404 });
  const [z, x, y] = match.slice(1).map(Number);
  const [west, north, east, south] = extent(z);
  if (x < west || x > east || y < north || y > south)
    return new Response(null, { status: 404 });
  const key = "mati.pmtiles";
  const archive = new PMTiles({
    getKey: () => key,
    async getBytes(offset, length, signal, etag) {
      const object = await bucket.get(key, {
        range: { offset, length },
        onlyIf: etag ? { etagMatches: etag } : undefined,
      });
      if (!object?.body) throw Error("Missing or changed map");
      return { data: await object.arrayBuffer(), etag: object.etag };
    },
  });
  try {
    const tile = await archive.getZxy(z, x, y);
    if (tile)
      return new Response(tile.data, {
        headers: {
          "Content-Type": "application/vnd.mapbox-vector-tile",
          "Cache-Control": "public, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        },
      });
  } catch {}
  return new Response(null, { status: 503 });
}
