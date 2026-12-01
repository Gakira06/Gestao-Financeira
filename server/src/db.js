import { readFile } from 'node:fs/promises';
import pg from 'pg';

// Datas sem fuso voltam como texto: "2026-12-05" (DATE) e "2026-12-05T14:00:00" (TIMESTAMP).
// Assim o dia nunca muda por causa de fuso entre servidor e navegador.
pg.types.setTypeParser(1082, (value) => value);
pg.types.setTypeParser(1114, (value) => value.replace(' ', 'T'));
// NUMERIC vira número (o app faz contas com ele)
pg.types.setTypeParser(1700, (value) => Number(value));

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function query(text, params) {
  const { rows } = await pool.query(text, params);
  return rows;
}

export async function one(text, params) {
  return (await query(text, params))[0] ?? null;
}

export async function migrate() {
  const sql = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
  // o Postgres pode demorar alguns segundos para aceitar conexões na primeira subida
  for (let attempt = 1; ; attempt += 1) {
    try {
      await pool.query(sql);
      return;
    } catch (error) {
      if (attempt >= 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}
