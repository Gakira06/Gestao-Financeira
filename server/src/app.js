import express from 'express';
import { one, query } from './db.js';

const TIMEZONE = process.env.TZ_APP || 'America/Sao_Paulo';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const bad = (message) => new HttpError(400, message);
const notFound = (what) => new HttpError(404, `${what} não encontrada.`);

// ---------- validação simples ----------

function text(value, field, { required = true } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (required) throw bad(`Informe ${field}.`);
    return null;
  }
  return String(value).trim();
}

function money(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw bad(`${field} inválido.`);
  return Math.round(number * 100) / 100;
}

function oneOf(value, options, field, fallback) {
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) return fallback;
    throw bad(`Informe ${field}.`);
  }
  if (!options.includes(value)) throw bad(`${field} deve ser: ${options.join(', ')}.`);
  return value;
}

function day(value, field, { required = true } = {}) {
  if (!value) {
    if (required) throw bad(`Informe ${field}.`);
    return null;
  }
  const key = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || Number.isNaN(Date.parse(key))) throw bad(`${field} inválida (use AAAA-MM-DD).`);
  return key;
}

function dateTime(value, field, { required = true } = {}) {
  if (!value) {
    if (required) throw bad(`Informe ${field}.`);
    return null;
  }
  // aceita "2026-12-05T14:00", "2026-12-05 14:00:00" ou só o dia; guarda sem fuso
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?))?/);
  if (!match) throw bad(`${field} inválida.`);
  return `${match[1]} ${match[2] || '00:00'}`;
}

const id = (value) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw bad('Id inválido.');
  return number;
};

/** Monta "SET a = $1, b = $2" só com os campos enviados */
function updates(body, fields) {
  const sets = [];
  const values = [];
  for (const [key, [column, parse]] of Object.entries(fields)) {
    if (!(key in body)) continue;
    values.push(parse(body[key]));
    sets.push(`${column} = $${values.length}`);
  }
  if (!sets.length) throw bad('Nada para alterar.');
  return { sets: sets.join(', '), values };
}

// ---------- consultas ----------

const WALLET_SELECT = `
  SELECT w.id, w.name, w.type,
         w.initial_balance + coalesce(sum(CASE WHEN t.status = 'Efetivado' THEN CASE WHEN t.type = 'Receita' THEN t.amount ELSE -t.amount END END), 0) AS balance
    FROM wallets w
    LEFT JOIN transactions t ON t.wallet_id = w.id`;

const walletById = (walletId) => one(`${WALLET_SELECT} WHERE w.id = $1 GROUP BY w.id`, [walletId]);

const CATEGORY_SELECT = 'SELECT id, name, type, color_hex AS "colorHex" FROM categories';

const TRANSACTION_SELECT = `
  SELECT id, description, amount, type, wallet_id AS "walletId", category_id AS "categoryId",
         due_date AS "dueDate", payment_date AS "paymentDate", status
    FROM transactions`;

const TASK_SELECT = 'SELECT id, title, description, status, priority, color, due_date AS "dueDate" FROM tasks';

const EVENT_SELECT = 'SELECT id, title, description, start_date AS "startDate", end_date AS "endDate" FROM events';

// Transferências entre contas: categoria cujo nome começa com "Transfer"
const NOT_TRANSFER = `(category_id IS NULL OR category_id NOT IN (SELECT id FROM categories WHERE unaccent_lower(name) LIKE 'transfer%'))`;

async function ensureUnaccent() {
  await query(`
    CREATE OR REPLACE FUNCTION unaccent_lower(value TEXT) RETURNS TEXT AS $$
      SELECT lower(translate(value, 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc'))
    $$ LANGUAGE sql IMMUTABLE`);
}

function transactionFilters(params) {
  const where = [];
  const values = [];
  const add = (sql, value) => {
    values.push(value);
    where.push(sql.replace('?', `$${values.length}`));
  };

  if (params.startDate || params.endDate) {
    if (params.startDate) add('due_date >= ?', day(params.startDate, 'a data inicial'));
    if (params.endDate) add('due_date <= ?', day(params.endDate, 'a data final'));
  } else if (params.month && params.year) {
    values.push(day(`${Number(params.year)}-${String(Number(params.month)).padStart(2, '0')}-01`, 'o mês'));
    where.push(`due_date >= $${values.length}::date AND due_date < ($${values.length}::date + interval '1 month')`);
  }
  if (params.walletId) add('wallet_id = ?', id(params.walletId));
  if (params.categoryId) add('category_id = ?', id(params.categoryId));
  if (params.status) add('status = ?', oneOf(params.status, ['Efetivado', 'Pendente'], 'status'));
  if (params.type) add('type = ?', oneOf(params.type, ['Receita', 'Despesa'], 'type'));
  if (params.search) add('unaccent_lower(description) LIKE unaccent_lower(?)', `%${params.search}%`);

  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', values };
}

function transactionInput(body) {
  const status = oneOf(body.status, ['Efetivado', 'Pendente'], 'status', 'Pendente');
  return {
    description: text(body.description, 'a descrição'),
    amount: (() => {
      const value = money(body.amount, 'Valor');
      if (value <= 0) throw bad('O valor precisa ser maior que zero.');
      return value;
    })(),
    type: oneOf(body.type, ['Receita', 'Despesa'], 'o tipo (Receita ou Despesa)'),
    walletId: id(body.walletId),
    categoryId: body.categoryId ? id(body.categoryId) : null,
    dueDate: day(body.dueDate, 'o vencimento'),
    status,
    paymentDate: status === 'Efetivado' ? body.paymentDate || new Date().toISOString() : null,
  };
}

async function assertWallet(walletId) {
  if (!(await one('SELECT 1 FROM wallets WHERE id = $1', [walletId]))) throw bad('Conta não encontrada.');
}

async function assertCategory(categoryId) {
  if (categoryId && !(await one('SELECT 1 FROM categories WHERE id = $1', [categoryId]))) throw bad('Categoria não encontrada.');
}

// ---------- app ----------

export async function prepare() {
  await ensureUnaccent();
}

export function createApp({ apiKey = process.env.API_KEY } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // CORS: o app em desenvolvimento (Vite) chama a API direto
  app.use((req, res, next) => {
    res.set('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
    res.set('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.get('/health', async (_req, res) => {
    await query('SELECT 1');
    res.json({ ok: true });
  });

  // Com API_KEY definida, toda chamada precisa do cabeçalho X-API-Key
  // (o nginx do app coloca a chave sozinho; a IA manda a dela).
  app.use((req, _res, next) => {
    if (apiKey && req.get('x-api-key') !== apiKey) return next(new HttpError(401, 'Chave de API inválida.'));
    next();
  });

  // ----- contas -----
  app.get('/wallets', async (_req, res) => {
    res.json(await query(`${WALLET_SELECT} GROUP BY w.id ORDER BY w.id`));
  });

  app.post('/wallets', async (req, res) => {
    const name = text(req.body.name, 'o nome da conta');
    const type = text(req.body.type, 'o tipo', { required: false }) || 'Corrente';
    const balance = req.body.balance === undefined || req.body.balance === '' ? 0 : money(req.body.balance, 'Saldo');
    const created = await one('INSERT INTO wallets (name, type, initial_balance) VALUES ($1, $2, $3) RETURNING id', [name, type, balance]);
    res.status(201).json(await walletById(created.id));
  });

  app.patch('/wallets/:id', async (req, res) => {
    const walletId = id(req.params.id);
    const current = await walletById(walletId);
    if (!current) throw notFound('Conta');
    const name = 'name' in req.body ? text(req.body.name, 'o nome da conta') : current.name;
    const type = 'type' in req.body ? text(req.body.type, 'o tipo') : current.type;
    // "balance" é o saldo que a pessoa vê: ajusta o inicial para chegar nele
    const shift = 'balance' in req.body ? money(req.body.balance, 'Saldo') - current.balance : 0;
    await query('UPDATE wallets SET name = $1, type = $2, initial_balance = initial_balance + $3 WHERE id = $4', [name, type, shift, walletId]);
    res.json(await walletById(walletId));
  });

  app.delete('/wallets/:id', async (req, res) => {
    const removed = await one('DELETE FROM wallets WHERE id = $1 RETURNING id', [id(req.params.id)]);
    if (!removed) throw notFound('Conta');
    res.sendStatus(204);
  });

  // ----- categorias -----
  app.get('/categories', async (_req, res) => {
    res.json(await query(`${CATEGORY_SELECT} ORDER BY type, name`));
  });

  app.post('/categories', async (req, res) => {
    const created = await one(
      `INSERT INTO categories (name, type, color_hex) VALUES ($1, $2, $3) RETURNING id, name, type, color_hex AS "colorHex"`,
      [text(req.body.name, 'o nome da categoria'), oneOf(req.body.type, ['Receita', 'Despesa'], 'o tipo (Receita ou Despesa)'), text(req.body.colorHex, 'a cor', { required: false }) || '#bb5a29'],
    );
    res.status(201).json(created);
  });

  app.patch('/categories/:id', async (req, res) => {
    const { sets, values } = updates(req.body, {
      name: ['name', (value) => text(value, 'o nome da categoria')],
      type: ['type', (value) => oneOf(value, ['Receita', 'Despesa'], 'o tipo')],
      colorHex: ['color_hex', (value) => text(value, 'a cor')],
    });
    const updated = await one(`UPDATE categories SET ${sets} WHERE id = $${values.length + 1} RETURNING id, name, type, color_hex AS "colorHex"`, [...values, id(req.params.id)]);
    if (!updated) throw notFound('Categoria');
    res.json(updated);
  });

  app.delete('/categories/:id', async (req, res) => {
    const removed = await one('DELETE FROM categories WHERE id = $1 RETURNING id', [id(req.params.id)]);
    if (!removed) throw notFound('Categoria');
    res.sendStatus(204);
  });

  // ----- transações -----
  app.get('/transactions/dashboard', async (_req, res) => {
    const [balance] = await query(`SELECT coalesce(sum(balance), 0) AS "totalBalance" FROM (${WALLET_SELECT} GROUP BY w.id) AS w`);
    const pending = await one(
      `SELECT coalesce(sum(amount) FILTER (WHERE type = 'Despesa'), 0) AS "monthPendingPayable",
              coalesce(sum(amount) FILTER (WHERE type = 'Receita'), 0) AS "monthPendingReceivable"
         FROM transactions
        WHERE status = 'Pendente' AND ${NOT_TRANSFER}
          AND date_trunc('month', due_date) = date_trunc('month', (now() AT TIME ZONE $1)::date)`,
      [TIMEZONE],
    );
    res.json({ ...balance, ...pending });
  });

  app.get('/transactions', async (req, res) => {
    const { where, values } = transactionFilters(req.query);
    res.json(await query(`${TRANSACTION_SELECT} ${where} ORDER BY due_date DESC, id DESC`, values));
  });

  app.get('/transactions/:id', async (req, res) => {
    const found = await one(`${TRANSACTION_SELECT} WHERE id = $1`, [id(req.params.id)]);
    if (!found) throw notFound('Transação');
    res.json(found);
  });

  app.post('/transactions', async (req, res) => {
    const item = transactionInput(req.body);
    await assertWallet(item.walletId);
    await assertCategory(item.categoryId);
    const created = await one(
      `INSERT INTO transactions (description, amount, type, wallet_id, category_id, due_date, status, payment_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [item.description, item.amount, item.type, item.walletId, item.categoryId, item.dueDate, item.status, item.paymentDate],
    );
    res.status(201).json(await one(`${TRANSACTION_SELECT} WHERE id = $1`, [created.id]));
  });

  app.patch('/transactions/:id/baixa', async (req, res) => {
    const updated = await one(
      `UPDATE transactions SET status = 'Efetivado', payment_date = coalesce(payment_date, now()) WHERE id = $1 RETURNING id`,
      [id(req.params.id)],
    );
    if (!updated) throw notFound('Transação');
    res.json(await one(`${TRANSACTION_SELECT} WHERE id = $1`, [updated.id]));
  });

  app.patch('/transactions/:id', async (req, res) => {
    const transactionId = id(req.params.id);
    if ('walletId' in req.body) await assertWallet(id(req.body.walletId));
    if (req.body.categoryId) await assertCategory(id(req.body.categoryId));
    const { sets, values } = updates(req.body, {
      description: ['description', (value) => text(value, 'a descrição')],
      amount: ['amount', (value) => money(value, 'Valor')],
      type: ['type', (value) => oneOf(value, ['Receita', 'Despesa'], 'o tipo')],
      walletId: ['wallet_id', id],
      categoryId: ['category_id', (value) => (value ? id(value) : null)],
      dueDate: ['due_date', (value) => day(value, 'o vencimento')],
      status: ['status', (value) => oneOf(value, ['Efetivado', 'Pendente'], 'status')],
    });
    const updated = await one(`UPDATE transactions SET ${sets} WHERE id = $${values.length + 1} RETURNING id`, [...values, transactionId]);
    if (!updated) throw notFound('Transação');
    if ('status' in req.body) {
      await query(`UPDATE transactions SET payment_date = CASE WHEN status = 'Efetivado' THEN coalesce(payment_date, now()) END WHERE id = $1`, [transactionId]);
    }
    res.json(await one(`${TRANSACTION_SELECT} WHERE id = $1`, [transactionId]));
  });

  app.delete('/transactions/:id', async (req, res) => {
    const removed = await one('DELETE FROM transactions WHERE id = $1 RETURNING id', [id(req.params.id)]);
    if (!removed) throw notFound('Transação');
    res.sendStatus(204);
  });

  // ----- tarefas -----
  const taskFields = {
    title: ['title', (value) => text(value, 'o título')],
    description: ['description', (value) => text(value, 'a descrição', { required: false })],
    status: ['status', (value) => oneOf(value, ['A Fazer', 'Em Andamento', 'Concluído'], 'status')],
    priority: ['priority', (value) => oneOf(value, ['Alta', 'Média', 'Baixa'], 'prioridade')],
    color: ['color', (value) => text(value, 'a cor', { required: false })],
    dueDate: ['due_date', (value) => day(value, 'o prazo', { required: false })],
  };

  app.get('/tasks', async (req, res) => {
    const values = [];
    let where = '';
    if (req.query.status) {
      values.push(oneOf(req.query.status, ['A Fazer', 'Em Andamento', 'Concluído'], 'status'));
      where = 'WHERE status = $1';
    }
    res.json(await query(`${TASK_SELECT} ${where} ORDER BY due_date NULLS LAST, id DESC`, values));
  });

  app.post('/tasks', async (req, res) => {
    const body = { status: 'A Fazer', priority: 'Média', ...req.body };
    const created = await one(
      `INSERT INTO tasks (title, description, status, priority, color, due_date) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      Object.keys(taskFields).map((key) => taskFields[key][1](body[key])),
    );
    res.status(201).json(await one(`${TASK_SELECT} WHERE id = $1`, [created.id]));
  });

  app.patch('/tasks/:id', async (req, res) => {
    const { sets, values } = updates(req.body, taskFields);
    const updated = await one(`UPDATE tasks SET ${sets} WHERE id = $${values.length + 1} RETURNING id`, [...values, id(req.params.id)]);
    if (!updated) throw notFound('Tarefa');
    res.json(await one(`${TASK_SELECT} WHERE id = $1`, [updated.id]));
  });

  app.delete('/tasks/:id', async (req, res) => {
    const removed = await one('DELETE FROM tasks WHERE id = $1 RETURNING id', [id(req.params.id)]);
    if (!removed) throw notFound('Tarefa');
    res.sendStatus(204);
  });

  // ----- agenda -----
  app.get('/events', async (req, res) => {
    const values = [];
    const where = [];
    if (req.query.startDate) {
      values.push(dateTime(req.query.startDate, 'a data inicial'));
      where.push(`coalesce(end_date, start_date) >= $${values.length}`);
    }
    if (req.query.endDate) {
      values.push(dateTime(req.query.endDate, 'a data final'));
      where.push(`start_date <= $${values.length}`);
    }
    res.json(await query(`${EVENT_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY start_date`, values));
  });

  app.post('/events', async (req, res) => {
    const created = await one(
      `INSERT INTO events (title, description, start_date, end_date) VALUES ($1, $2, $3, $4) RETURNING id`,
      [
        text(req.body.title, 'o título'),
        text(req.body.description, 'a descrição', { required: false }),
        dateTime(req.body.startDate, 'o início'),
        dateTime(req.body.endDate, 'o fim', { required: false }),
      ],
    );
    res.status(201).json(await one(`${EVENT_SELECT} WHERE id = $1`, [created.id]));
  });

  app.delete('/events/:id', async (req, res) => {
    const removed = await one('DELETE FROM events WHERE id = $1 RETURNING id', [id(req.params.id)]);
    if (!removed) throw notFound('Compromisso');
    res.sendStatus(204);
  });

  app.use((_req, _res, next) => next(new HttpError(404, 'Rota não encontrada.')));

  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'JSON inválido.' });
    const status = error.status || 500;
    if (status >= 500) console.error(error);
    res.status(status).json({ message: status >= 500 ? 'Erro interno no servidor.' : error.message });
  });

  return app;
}
