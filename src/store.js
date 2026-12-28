import { closeSync, createReadStream, existsSync, fstatSync, ftruncateSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

export function safeName(text) {
  const clean = String(text ?? '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');
  const name = [...clean].slice(0, 60).join('').trim().replace(/[. ]+$/, '');
  if (!name) return 'sem-nome';
  return RESERVED.test(name) ? `_${name}` : name;
}

export function readJson(path, fallback) {
  if (!existsSync(path) && fallback !== undefined) return fallback;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Não foi possível ler ${path}: ${error.message}`, { cause: error });
  }
}

/** Síncrono para que gravações de filas paralelas nunca se misturem. */
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), { flush: true });
  for (let attempt = 1; ; attempt++) {
    try {
      return renameSync(temp, path);
    } catch (error) {
      // No Windows, o antivírus pode segurar o arquivo por alguns instantes.
      if (attempt === 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 50);
    }
  }
}

export async function appendJsonl(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(value)}\n`);
}

/** Uma linha sem quebra no final foi interrompida no meio da gravação e é ignorada. */
export async function* readJsonl(path) {
  if (!existsSync(path)) return;
  let rest = '';
  let lineNumber = 0;
  for await (const chunk of createReadStream(path, 'utf8')) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      lineNumber++;
      try {
        yield JSON.parse(line);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw new Error(`JSON inválido em ${path}, linha ${lineNumber}`, { cause: error });
      }
    }
  }
}

export function repairJsonl(path) {
  if (!existsSync(path)) return;
  const file = openSync(path, 'r+');
  try {
    const { size } = fstatSync(file);
    const buffer = Buffer.alloc(64 * 1024);
    let end = size;
    while (end > 0) {
      const start = Math.max(0, end - buffer.length);
      const read = readSync(file, buffer, 0, end - start, start);
      const newline = buffer.subarray(0, read).lastIndexOf(10);
      if (newline !== -1) {
        end = start + newline + 1;
        break;
      }
      end = start;
    }
    if (end < size) ftruncateSync(file, end);
  } finally {
    closeSync(file);
  }
}
