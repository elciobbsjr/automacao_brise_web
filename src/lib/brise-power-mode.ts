/**
 * O firmware usa modeDevice=0 para Desligado.
 * setpointCool=0, isoladamente, NÃO desliga o controlador.
 */
export function resolvePowerMode(
  previousMode: number,
  modeAC: number,
  enabled: boolean,
): number {
  if (!enabled) return 0;
  if (previousMode === 0) {
    // A API exige modo Eco quando modeAC=2 (Automático).
    return modeAC === 2 ? 3 : 1;
  }
  return previousMode;
}
