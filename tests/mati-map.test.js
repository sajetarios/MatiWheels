import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { matiTile } from "../cloud/mati-tiles.js";

test("R2 reads bounded ranges of the actual Mati archive and matches the static map", async () => {
  const file = readFileSync("maps/mati.pmtiles");
  const reads = [];
  const bucket = {
    async get(key, { range: { offset, length } }) {
      reads.push([key, offset, length]);
      return {
        body: true,
        etag: "version",
        arrayBuffer: async () =>
          Uint8Array.from(file.subarray(offset, offset + length)).buffer,
      };
    },
  };
  const request = (path) =>
    new Request("https://mati.example/api/mati/" + path + ".pbf");
  for (const path of ["14/0/0", "15/13936/7874", "14/13936/7874/bad"]) {
    assert.equal((await matiTile(request(path), bucket)).status, 404);
  }
  assert.equal(reads.length, 0);
  const path = "14/13936/7874";
  const result = await matiTile(request(path), bucket);
  assert.equal(result.status, 200);
  assert.deepEqual(
    Buffer.from(await result.arrayBuffer()),
    readFileSync("out/pages/mati/" + path + ".pbf"),
  );
  assert.ok(
    reads.length >= 2 &&
      reads.every(
        ([key, offset, length]) =>
          key === "mati.pmtiles" && length < file.length && offset >= 0,
      ),
  );
  assert.equal(
    (await matiTile(request(path), { get: async () => null })).status,
    503,
  );
  const svg = readFileSync("out/pages/mati/" + path + ".svg", "utf8");
  assert.match(svg, /<path /);
  assert.doesNotMatch(svg, /<script|href=/i);
});
