import type { DeviceParameters } from "@/types/device-control";

export interface DeviceCommandResult {
  success: boolean;
  connectionSource?: "local" | "cloud";
  confirmed?: boolean;
  warning?: string | null;
  message?: string;
}

export async function updateDeviceParameters(
  deviceId: number,
  parameters: DeviceParameters,
): Promise<DeviceCommandResult> {
  const response = await fetch(
    `/api/brise/devices/${deviceId}/parameters`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(parameters),
    },
  );

  const result = await response.json();

  if (!response.ok) {
    throw new Error(
      result.error ||
        "Não foi possível enviar o comando ao dispositivo.",
    );
  }

  return result as DeviceCommandResult;
}

export async function getDeviceParameters(
  deviceId: number,
): Promise<DeviceParameters | null> {
  const response = await fetch(
    "/api/brise/devices/" + deviceId + "/parameters",
    { cache: "no-store" },
  );

  if (!response.ok) return null;

  const data = await response.json() as {
    success?: boolean;
    parameters?: DeviceParameters;
  };
  if (data.success !== true || !data.parameters) return null;
  return data.parameters;
}

export async function waitForDeviceConfirmation(
  deviceId: number,
  expected: DeviceParameters,
): Promise<boolean> {
  const attempts = 6;

  for (let attempt = 0; attempt < attempts; attempt++) {
    await delay(attempt === 0 ? 1000 : 2000);

    try {
      const current = await getDeviceParameters(deviceId);
      if (current && parametersMatch(current, expected)) {
        return true;
      }
    } catch {
      // Uma leitura transitória não encerra a confirmação.
    }
  }

  return false;
}

function parametersMatch(
  current: DeviceParameters,
  expected: DeviceParameters,
) {
  return (
    current.modeDevice === expected.modeDevice &&
    current.modeAC === expected.modeAC &&
    current.fanSpeed === expected.fanSpeed &&
    current.setpointCool === expected.setpointCool &&
    current.setpointHeat === expected.setpointHeat &&
    current.ecoCool === expected.ecoCool &&
    current.ecoHeat === expected.ecoHeat
  );
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });
}