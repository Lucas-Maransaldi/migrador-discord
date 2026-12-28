import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { REST } from 'discord.js';

// Fora do projeto, que pode estar no Git ou em uma pasta sincronizada com a nuvem.
const DEFAULT_DATA_DIR = join(homedir(), 'discord-migracao');

export function loadConfig(dataDir = DEFAULT_DATA_DIR) {
  const envPath = join(dataDir, '.env');
  let env;
  try {
    env = parseEnv(readFileSync(envPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Arquivo não encontrado: ${envPath}. Veja docs/INSTALACAO.md.`);
    throw error;
  }
  if (!env.DISCORD_TOKEN) throw new Error(`DISCORD_TOKEN está vazio em ${envPath}`);
  for (const key of ['OLD_GUILD_ID', 'NEW_GUILD_ID']) {
    if (!/^\d{17,20}$/.test(env[key] ?? '')) throw new Error(`${key} deve ter de 17 a 20 dígitos em ${envPath}`);
  }
  if (env.OLD_GUILD_ID === env.NEW_GUILD_ID) throw new Error('OLD_GUILD_ID e NEW_GUILD_ID não podem ser iguais');
  return { token: env.DISCORD_TOKEN, oldGuildId: env.OLD_GUILD_ID, newGuildId: env.NEW_GUILD_ID, dataDir };
}

export const createRest = (token) => new REST({ version: '10' }).setToken(token);

/** O servidor antigo só pode ser acessado por aqui. */
export const readOnly = (rest) => ({ get: (route, options) => rest.get(route, options) });
