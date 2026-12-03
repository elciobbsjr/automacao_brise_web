import test from "node:test";
import assert from "node:assert/strict";
import {
  parseIPv4, privateIPv4, containsIPv4,
  type BriseLanNetwork,
} from "../src/lib/brise-network";

test("IPv4 privado rejeita IP público e valores inválidos", () => {
  assert.equal(privateIPv4("10.10.10.10"), true);
  assert.equal(privateIPv4("172.16.8.1"), true);
  assert.equal(privateIPv4("192.168.10.100"), true);
  assert.equal(privateIPv4("8.8.8.8"), false);
  assert.equal(privateIPv4("256.1.1.1"), false);
});

test("sub-rede /23 contém IPs dos dois intervalos válidos", () => {
  const network: BriseLanNetwork = {
    interfaceName: "Wi-Fi",
    address: "10.10.166.4",
    netmask: "255.255.254.0",
    cidr: "10.10.166.0/23",
    broadcast: "10.10.167.255",
    prefix: 23,
  };
  assert.equal(containsIPv4(network, "10.10.166.58"), true);
  assert.equal(containsIPv4(network, "10.10.167.220"), true);
  assert.equal(containsIPv4(network, "10.10.168.1"), false);
});

test("parseIPv4 preserva endereço IPv4 inteiro unsigned", () => {
  assert.equal(parseIPv4("255.255.255.255"), 4294967295);
  assert.equal(parseIPv4("0.0.0.0"), 0);
  assert.equal(parseIPv4("abc"), null);
});
