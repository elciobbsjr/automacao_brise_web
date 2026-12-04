import test from "node:test";
import assert from "node:assert/strict";
import { resolvePowerMode } from "../src/lib/brise-power-mode";

test("Desligar usa modeDevice=0, e não somente setpointCool=0", () => {
  assert.equal(resolvePowerMode(1, 0, false), 0);
  assert.equal(resolvePowerMode(3, 2, false), 0);
});

test("Ligar restaura o modo anterior ou Manual quando estava desligado", () => {
  assert.equal(resolvePowerMode(1, 0, true), 1);
  assert.equal(resolvePowerMode(3, 2, true), 3);
  assert.equal(resolvePowerMode(0, 0, true), 1);
});

test("Ligar em Automático usa modo Eco obrigatório", () => {
  assert.equal(resolvePowerMode(0, 2, true), 3);
});
