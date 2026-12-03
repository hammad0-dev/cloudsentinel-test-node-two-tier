'use strict';

const express = require('express');
const { Pool } = require('pg');

const app = express();
app.use(express.json({ limit: '10kb' }));

const port = Number(process.env.PORT) || 3000;

// Fixed SQL statements. User input only ever travels as bound parameters.
const SQL = Object.freeze({
  ping: 'SELECT 1',
  createTable:
    'CREATE TABLE IF NOT EXISTS items (id SERIAL PRIMARY KEY, name TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now())',
  listItems: 'SELECT id, name, created_at FROM items ORDER BY id DESC LIMIT 50',
  insertItem: 'INSERT INTO items (name) VALUES ($1) RETURNING id, name',
});

// ---- Data access layer -------------------------------------------------
let pool = null;

function dbSettings() {
  const base = { connectionTimeoutMillis: 3000, max: 5 };
  if (process.env.DATABASE_URL) {
    return { ...base, connectionString: process.env.DATABASE_URL };
  }
  if (process.env.DB_HOST) {
    return {
      ...base,
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
    };
  }
  return null;
}

function getPool() {
  const settings = dbSettings();
  if (!settings) return null;
  if (!pool) {
    pool = new Pool(settings);
    pool.on('error', (err) => console.error('db pool error:', err.message));
  }
  return pool;
}

async function pingDatabase(db) {
  await db.query(SQL.ping);
}

async function createItemsTable(db) {
  await db.query(SQL.createTable);
}

async function fetchItems(db) {
  const result = await db.query(SQL.listItems);
  return result.rows;
}

async function storeItem(db, name) {
  const result = await db.query(SQL.insertItem, [name]);
  return result.rows[0];
}

// ---- HTTP layer ---------------------------------------------------------
// The database is optional at startup: the app stays healthy even if the
// database is not reachable yet (the platform checks /health).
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
    await pingDatabase(db);
    return res.json({ database: 'connected' });
  } catch (err) {
    console.error('db-status failed:', err.message);
    return res.status(503).json({ database: 'unreachable' });
  }
});

app.get('/items', async (req, res) => {
  const db = getPool();
  if (!db) return res.status(503).json({ error: 'database not configured' });
  try {
    await createItemsTable(db);
    return res.json(await fetchItems(db));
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
    await createItemsTable(db);
    return res.status(201).json(await storeItem(db, name));
  } catch (err) {
    console.error('create item failed:', err.message);
    return res.status(503).json({ error: 'database unreachable' });
  }
});

app.listen(port, () => {
  console.log(`listening on ${port}`);
});
