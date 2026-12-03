'use strict';

const express = require('express');
const { Pool } = require('pg');

const app = express();
app.use(express.json({ limit: '10kb' }));

const port = Number(process.env.PORT) || 3000;

// The database is optional at startup: the app must stay healthy even if the
// database is not reachable yet (the platform checks /health).
let pool = null;
function getPool() {
  const hasUrl = Boolean(process.env.DATABASE_URL);
  const hasParts = Boolean(process.env.DB_HOST);
  if (!hasUrl && !hasParts) return null;
  if (!pool) {
    const base = { connectionTimeoutMillis: 3000, max: 5 };
    pool = hasUrl
      ? new Pool({ ...base, connectionString: process.env.DATABASE_URL })
      : new Pool({
          ...base,
          host: process.env.DB_HOST,
          port: Number(process.env.DB_PORT) || 5432,
          user: process.env.DB_USER,
          password: process.env.DB_PASSWORD,
          database: process.env.DB_NAME,
        });
    pool.on('error', (err) => console.error('db pool error:', err.message));
  }
  return pool;
}

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/', (req, res) => {
  res.json({
    app: 'cloudsentinel-test-node-two-tier',
    tiers: ['web/api (Express)', 'database (PostgreSQL)'],
    endpoints: ['/health', '/db-status', '/items'],
  });
});

app.get('/db-status', async (req, res) => {
  const db = getPool();
  if (!db) return res.json({ database: 'not configured' });
  try {
    await db.query('SELECT 1');
    return res.json({ database: 'connected' });
  } catch (err) {
    console.error('db-status failed:', err.message);
    return res.status(503).json({ database: 'unreachable' });
  }
});

async function ensureTable(db) {
  await db.query(
    'CREATE TABLE IF NOT EXISTS items (id SERIAL PRIMARY KEY, name TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now())'
  );
}

app.get('/items', async (req, res) => {
  const db = getPool();
  if (!db) return res.status(503).json({ error: 'database not configured' });
  try {
    await ensureTable(db);
    const result = await db.query('SELECT id, name, created_at FROM items ORDER BY id DESC LIMIT 50');
    return res.json(result.rows);
  } catch (err) {
    console.error('list items failed:', err.message);
    return res.status(503).json({ error: 'database unreachable' });
  }
});

app.post('/items', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 100) {
    return res.status(400).json({ error: 'name is required (max 100 characters)' });
  }
  const db = getPool();
  if (!db) return res.status(503).json({ error: 'database not configured' });
  try {
    await ensureTable(db);
    // Parameterised query: user input is never concatenated into SQL.
    const result = await db.query('INSERT INTO items (name) VALUES ($1) RETURNING id, name', [name]);
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('create item failed:', err.message);
    return res.status(503).json({ error: 'database unreachable' });
  }
});

app.listen(port, () => {
  console.log(`listening on ${port}`);
});
