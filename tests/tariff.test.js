import { test } from "node:test";
import assert from "node:assert/strict";
import "../web/tariff-preview.js";
const { tiers, quote } = globalThis.MWTariffPreview;
test("Supplied tariff matrix: exact centavo boundaries and first three kilometers", () => {
  const expected = [
    [5000,5999,1500,200],[6000,7999,2000,300],[8000,8999,2000,400],
    [9000,9999,2000,500],[10000,12499,2000,600],[12500,14999,2000,700],
    [15000,17499,2500,800],[17500,20000,3000,900],
  ];
  assert.deepEqual(tiers,expected);
  for (const [i,[lo,hi,base,rate]] of expected.entries()) {
    for(const price of [lo,hi]) {
      assert.equal(quote(price,1000).fareCents,base);
      assert.equal(quote(price,3000).fareCents,base);
      assert.equal(quote(price,5000).fareCents,base+2*rate);
      assert.equal(quote(price,3500).fareCents,base+rate/2);
      assert.equal(quote(price,5000).tier,i+1);
    }
  }
  for(const price of [4999,20001,NaN,6000.5,Infinity]) assert.equal(quote(price,5000),null);
  for(const distance of [0,-1,1.5,NaN,Infinity,500001]) assert.equal(quote(6500,distance),null);
  assert.equal(quote(6500,5000).fareCents,2600);
});
