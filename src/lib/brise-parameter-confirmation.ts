/**
 * Comparação sem conversões arbitrárias: os campos do firmware são
 * numéricos. Identifica precisamente o que não foi confirmado.
 * Um campo ausente não é tratado como confirmado.
 */
export const BRISE_PARAMETER_KEYS = [
  "modeDevice",
  "modeAC",
  "fanSpeed",
  "setpointCool",
  "setpointHeat",
  "ecoCool",
  "ecoHeat",
] as const;

export type BriseParameterKey = (typeof BRISE_PARAMETER_KEYS)[number];
export type BriseParameterSet = Record<BriseParameterKey, number>;

export function parameterDifferences(
  current: Partial<BriseParameterSet> | null | undefined,
  expected: BriseParameterSet,
): BriseParameterKey[] {
  return BRISE_PARAMETER_KEYS.filter((key) =>
    typeof current?.[key] !== "number" ||
    !Number.isFinite(current[key]) ||
    current[key] !== expected[key],
  );
}
