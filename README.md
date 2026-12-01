# Meu Cantinho

Finanças pessoais, tarefas e agenda em um lugar só. Três partes:

| Parte | Onde | Porta |
|---|---|---|
| App (React + Vite, servido pelo nginx) | `src/`, `Dockerfile`, `nginx/` | http://localhost:8088 |
| API (Node + Express) | `server/` | http://localhost:3333 |
| Banco (Postgres 17) | volume `db_data` | localhost:5435 |

## Rodar no Docker

```bash
cp .env.example .env      # troque a senha do banco e a API_KEY
docker compose up -d --build
```

Abra http://localhost:8088. O banco começa vazio: cadastre suas contas em **Cadastros** e comece a lançar.
As tabelas são criadas sozinhas quando a API sobe (`server/schema.sql`).

- Atualizar depois de mudar o código: `docker compose up -d --build`
- Ver logs da API: `docker compose logs -f api`
- Abrir no celular (mesma rede Wi-Fi): `WEB_BIND=0.0.0.0` no `.env` e acesse `http://IP-DO-PC:8088`
- Backup do banco: `docker compose exec db pg_dump -U cantinho cantinho > backup.sql`
- **Apagar tudo e começar do zero:** `docker compose down -v` (o `-v` apaga o banco)

## Chave da API

Toda chamada à API precisa do cabeçalho `X-API-Key` com a `API_KEY` do `.env`.
O nginx do app coloca a chave sozinho, então o navegador nunca a vê. A IA central usa a mesma chave.

## IA central (Maestro)

O Maestro (`TrabalhoSelfMachine/ia-central`) tem as ferramentas `financas_*` (resumo, lançar despesa, receita
ou transferência, consultar e alterar finanças, tarefas e agenda). Elas só aparecem quando quem fala é o Gabriel:
o Leo e os agentes que atendem clientes não veem nada. No `.env` da IA:

```
FINANCAS_API_URL=http://localhost:3333     # IA rodando no Docker: http://host.docker.internal:3333
FINANCAS_API_KEY=<a API_KEY daqui>
FINANCAS_DONO=gabriel
```

A IA hospedada na Render não alcança `localhost`. Para usar por lá, a API precisa de um endereço público.

## Desenvolvimento sem Docker

```bash
docker compose up -d db api   # banco e API
npm install && npm run dev    # app em http://localhost:5173 chamando http://localhost:3333
```

Para o `npm run dev` funcionar com a chave, rode a API sem `API_KEY` (só local) ou use o app do Docker.
Testes: `npm test` (app) e `npm run lint`.
