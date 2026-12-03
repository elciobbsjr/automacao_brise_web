/**
 * Inicialização portátil do Brise:
 * Docker/PostgreSQL, migração, primeiro ADMIN, UDP e Next.js.
 * Sem depender do Cloud Brise ou Neon para autenticação.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";

config({ path: ".env.local" });

const windows = process.platform === "win32";
const npmCommand = windows ? "npm.cmd" : "npm";

const env: NodeJS.ProcessEnv = {
  ...process.env,
  // Estas flags são intencionalmente impostas por local:start e afetam
  // apenas os processos filhos (não são gravadas em .env.local).
  BRISE_LOCAL_RUNTIME_ENABLED: "true",
  BRISE_LOCAL_PROTOTYPE_ENABLED: "true",
  BRISE_LOCAL_FALLBACK_ENABLED: "true",
  BRISE_LOCAL_READ_PREFERRED: "true",
  BRISE_LOCAL_WRITE_MODE: "local",
};

function execNpm(script: string) {
  const result = spawnSync(npmCommand, ["run", script], {
    env, stdio: "inherit", shell: windows,
  });
  if (result.status !== 0) {
    throw new Error("Falha ao executar npm run " + script);
  }
}

function dockerIsReady(): boolean {
  const result = spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], {
    encoding: "utf8", timeout: 5000, shell: windows,
  });
  return result.status === 0;
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function ensureDocker() {
  if (dockerIsReady()) return;
  if (windows) {
    const candidates = [
      join(process.env.ProgramFiles ?? "C:\\Program Files",
        "Docker", "Docker", "Docker Desktop.exe"),
      join(process.env.LOCALAPPDATA ?? "", "Programs",
        "DockerDesktop", "Docker Desktop.exe"),
    ];
    const desktop = candidates.find(candidate => existsSync(candidate));
    if (desktop) {
      console.log("[brise] Inicializando Docker Desktop...");
      const spawned = spawn(desktop, [], {
        stdio: "ignore", detached: true,
      });
      spawned.unref();
    }
  }
  // Docker Desktop pode precisar inicializar seu engine após abrir o GUI.
  for (let attempt = 0; attempt < 40; attempt++) {
    if (dockerIsReady()) return;
    await delay(1500);
  }
  throw new Error("Docker Engine não iniciou. Abra Docker Desktop e tente novamente.");
}

const children: ChildProcess[] = [];
let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.pid || child.exitCode !== null) continue;
    if (windows) {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }
  }
  process.exitCode = code;
}

async function main() {
  if (!process.env.BRISE_LOCAL_DATABASE_URL) {
    throw new Error("Defina BRISE_LOCAL_DATABASE_URL em .env.local.");
  }
  if (!process.env.BRISE_LOCAL_USERNAME ||
      !process.env.BRISE_LOCAL_PASSWORD) {
    console.warn("[brise] Credenciais HTTP Basic locais ausentes; leitura e comandos LAN podem falhar.");
  }

  await ensureDocker();
  console.log("[brise] Inicializando PostgreSQL local...");
  execNpm("db:local:up");
  execNpm("db:local:migrate");
  execNpm("db:local:generate");
  execNpm("local:bootstrap");

  if (process.env.BRISE_SIMULATE_CLOUD_OUTAGE === "true") {
    console.warn("[brise] Simulação de falha do Cloud Brise está ativa.");
  }
  console.log("[brise] Login local habilitado. Descoberta e comandos pela LAN habilitados.");
  console.log("[brise] Abra http://localhost:3000/login");
  console.log("[brise] Pressione Ctrl+C para encerrar os dois processos da aplicação.");

  for (const task of ["inventory:watch", "dev"]) {
    const child = spawn(npmCommand, ["run", task], {
      cwd: process.cwd(),
      env,
      stdio: "inherit",
      shell: windows,
    });
    children.push(child);
    child.on("error", (error) => {
      console.error("[brise] Erro ao iniciar " + task + ":", error.message);
      shutdown(1);
    });
    child.on("exit", (code, signal) => {
      if (!stopping) {
        console.error("[brise] Processo " + task + " encerrado (" +
          (code ?? signal) + ").");
        shutdown(code || 1);
      }
    });
  }
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

main().catch(error => {
  console.error("[brise] Não foi possível iniciar:",
    error instanceof Error ? error.message : error);
  shutdown(1);
});
