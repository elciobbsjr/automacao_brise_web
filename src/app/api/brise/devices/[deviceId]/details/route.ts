import {
  NextResponse,
} from "next/server";

import {
  getBriseDeviceData,
} from "@/services/brise-hybrid.service";

import {
  requireApiRole,
} from "@/features/auth/guards/require-api-role";

import {
  BRISE_READ_ROLES,
} from "@/features/auth/permissions/roles";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{
    deviceId: string;
  }>;
}

type EndpointResult =
  | {
      success: true;
      data: unknown;
    }
  | {
      success: false;
      error: string;
    };

async function safelyRequest(
  deviceId: number,
  resource: "configs" | "variables" | "parameters",
): Promise<EndpointResult> {
  try {
    const { data } = await getBriseDeviceData<unknown>(
      deviceId,
      resource,
    );

    return {
      success: true,
      data,
    };
  } catch (error) {
    return {
      success: false,

      error:
        error instanceof Error
          ? error.message
          : "Erro desconhecido ao consultar a API.",
    };
  }
}

export async function GET(
  request: Request,
  context: RouteContext,
) {
  const permission =
    await requireApiRole(
      BRISE_READ_ROLES,
    );

  if (!permission.ok) {
    return permission.response;
  }

  const {
    deviceId,
  } = await context.params;

  if (
    !/^\d+$/.test(
      deviceId,
    )
  ) {
    return NextResponse.json(
      {
        error:
          "O número de série do dispositivo é inválido.",
      },
      {
        status: 400,
      },
    );
  }

  const id = Number(deviceId);
  const [config, variables, parameters] = await Promise.all([
    safelyRequest(id, "configs"),
    safelyRequest(id, "variables"),
    safelyRequest(id, "parameters"),
  ]);

  const safeConfig =
    config.success &&
    typeof config.data ===
      "object" &&
    config.data !== null
      ? (() => {
          const {
            USRID,
            USRPASS,
            ...rest
          } =
            config.data as Record<
              string,
              unknown
            >;

          void USRID;
          void USRPASS;

          return {
            success:
              true as const,

            data:
              rest,
          };
        })()
      : config;

  return NextResponse.json(
    {
      deviceId: Number(deviceId),
      config: safeConfig,
      variables,
      parameters,
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0, must-revalidate",
      },
    },
  );
}