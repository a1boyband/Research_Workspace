import test from "node:test";
import assert from "node:assert/strict";
import { checkAccess } from "../src/lib/server/access";

test("LAN HTTP accepts private IPv4 hosts and rejects public hosts", () => {
  for (const host of ["127.0.0.1", "10.88.37.241", "172.20.1.4", "192.168.1.8"]) {
    assert.doesNotThrow(() => checkAccess(new Request(`http://${host}:3000/api/v2`)));
  }
  assert.throws(() => checkAccess(new Request("http://8.8.8.8:3000/api/v2")), /仅允许本机或局域网/);
});

test("LAN writes require a matching browser origin", () => {
  assert.doesNotThrow(() => checkAccess(new Request("http://192.168.1.8:3000/api/v2", { method: "POST", headers: { origin: "http://192.168.1.8:3000" } }), true));
  assert.throws(() => checkAccess(new Request("http://192.168.1.8:3000/api/v2", { method: "POST", headers: { origin: "http://192.168.1.9:3000" } }), true), /跨站写入/);
});

test("Next wildcard binding checks the actual Host header", () => {
  assert.doesNotThrow(() => checkAccess(new Request("http://0.0.0.0:3000/api/v2", { headers: { host: "10.88.37.241:3000" } })));
  assert.throws(() => checkAccess(new Request("http://0.0.0.0:3000/api/v2", { headers: { host: "8.8.8.8:3000" } })), /仅允许本机或局域网/);
  assert.doesNotThrow(() => checkAccess(new Request("http://0.0.0.0:3000/api/v2", { method: "POST", headers: { host: "10.88.37.241:3000", origin: "http://10.88.37.241:3000" } }), true));
});
