import test from "node:test";
import assert from "node:assert/strict";
import { parameterDifferences, type BriseParameterSet } from "../src/lib/brise-parameter-confirmation";

const expected: BriseParameterSet = {
  modeDevice: 1, modeAC: 0, fanSpeed: 2,
  setpointCool: 24, setpointHeat: 18,
  ecoCool: 21, ecoHeat: 20,
};

test("todas as propriedades correspondentes confirmam", () => {
  assert.deepEqual(parameterDifferences({ ...expected }, expected), []);
});
test("detecta campo divergente e campo ausente", () => {
  const altered = { ...expected, setpointCool: 23 };
  delete (altered as Partial<BriseParameterSet>).fanSpeed;
  assert.deepEqual(parameterDifferences(altered, expected),
    ["fanSpeed", "setpointCool"]);
});
test("valores não numéricos não são tratados como confirmação", () => {
  assert.ok(parameterDifferences({ ...expected, modeAC: "0" } as unknown as BriseParameterSet, expected).includes("modeAC"));
});
