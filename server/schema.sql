-- Banco do Meu Cantinho. Roda a cada inicialização da API (tudo idempotente).

CREATE TABLE IF NOT EXISTS wallets (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  type            TEXT NOT NULL DEFAULT 'Corrente',
  -- o saldo exibido é o inicial + o que já foi efetivado nas transações
  initial_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS categories (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('Receita', 'Despesa')),
  color_hex  TEXT NOT NULL DEFAULT '#bb5a29',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
  id           SERIAL PRIMARY KEY,
  description  TEXT NOT NULL,
  amount       NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  type         TEXT NOT NULL CHECK (type IN ('Receita', 'Despesa')),
  wallet_id    INTEGER NOT NULL REFERENCES wallets (id) ON DELETE CASCADE,
  category_id  INTEGER REFERENCES categories (id) ON DELETE SET NULL,
  due_date     DATE NOT NULL,
  payment_date TIMESTAMPTZ,
  status       TEXT NOT NULL DEFAULT 'Pendente' CHECK (status IN ('Efetivado', 'Pendente')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS transactions_due_date_idx ON transactions (due_date);
CREATE INDEX IF NOT EXISTS transactions_wallet_idx ON transactions (wallet_id);

CREATE TABLE IF NOT EXISTS tasks (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  description TEXT,
  status      TEXT NOT NULL DEFAULT 'A Fazer' CHECK (status IN ('A Fazer', 'Em Andamento', 'Concluído')),
  priority    TEXT NOT NULL DEFAULT 'Média' CHECK (priority IN ('Alta', 'Média', 'Baixa')),
  color       TEXT,
  due_date    DATE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS events (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  description TEXT,
  start_date  TIMESTAMP NOT NULL,
  end_date    TIMESTAMP,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
