/**
 * Configura UM primeiro ADMIN no PostgreSQL local.
 * Não lê nem copia usuários e senhas do Neon.
 */
import { config } from "dotenv";
import { createInterface, emitKeypressEvents } from "node:readline";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { hashPassword } from "../src/lib/password";

config({ path: ".env.local" });

function localUrl() {
  const url = process.env.BRISE_LOCAL_DATABASE_URL;
  if (!url) throw new Error("Configure BRISE_LOCAL_DATABASE_URL no .env.local.");
  const parsed = new URL(url);
  if (parsed.protocol !== "postgresql:" ||
      !["localhost", "127.0.0.1"].includes(parsed.hostname) ||
      parsed.port !== "55432") {
    throw new Error("Bootstrap somente para o PostgreSQL local (55432).");
  }
  return url;
}

async function prompt(label: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(label, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function secret(label: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    throw new Error("Abra um PowerShell interativo para cadastrar a senha.");
  }
  process.stdout.write(label);
  emitKeypressEvents(input);
  const previousRaw = input.isRaw;
  input.setRawMode(true);
  input.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    function cleanup() {
      input.off("keypress", onKeypress);
      input.setRawMode(previousRaw ?? false);
      input.pause();
      process.stdout.write("\n");
    }
    function onKeypress(character: string, key: { name?: string; ctrl?: boolean }) {
      if (key?.ctrl && key.name === "c") {
        cleanup();
        reject(new Error("Cadastro cancelado."));
      } else if (key?.name === "return" || key?.name === "enter") {
        cleanup();
        resolve(value);
      } else if (key?.name === "backspace") {
        if (value.length) {
          value = value.slice(0, -1);
          process.stdout.write("\b \b");
        }
      } else if (character && !key?.ctrl && character >= " ") {
        value += character;
        process.stdout.write("*");
      }
    }
    input.on("keypress", onKeypress);
  });
}

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: localUrl() }),
  });
  try {
    const admins = await db.user.count({
      where: { role: "ADMIN", active: true },
    });
    if (admins) {
      console.log("Administrador local ativo já cadastrado. Bootstrap ignorado.");
      return;
    }
    console.log("Primeiro acesso offline: crie a conta ADMIN do notebook.");
    const name = await prompt("Nome: ");
    const email = (await prompt("E-mail de login local: ")).toLowerCase();
    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("Nome ou e-mail inválido.");
    }
    const password = await secret("Senha local (mínimo 12 caracteres): ");
    if (password.length < 12) throw new Error("Senha local muito curta.");
    const confirm = await secret("Confirme a senha local: ");
    if (password !== confirm) throw new Error("As senhas não coincidem.");
    const passwordHash = await hashPassword(password);
    await db.user.create({
      data: { name, email, passwordHash, role: "ADMIN", active: true },
    });
    console.log("ADMIN local criado. Use estas credenciais em localhost:3000/login.");
  } finally {
    await db.$disconnect();
  }
}
main().catch(error => {
  console.error("Falha na criação do ADMIN local:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
