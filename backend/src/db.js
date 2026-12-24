const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dbPath = path.join(__dirname, '..', 'kanban.db');

let SQL = null;
let rawDb = null;

function saveDb() {
  if (!rawDb) return;
  const data = rawDb.export();
  fs.writeFileSync(dbPath, Buffer.from(data));
}

function queryAll(sql, params = []) {
  const stmt = rawDb.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

function queryOne(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows[0] || null;
}

function runStmt(sql, params = []) {
  rawDb.run(sql, params);
  const meta = queryOne('SELECT last_insert_rowid() AS id, changes() AS changes');
  saveDb();
  return {
    lastInsertRowid: meta ? meta.id : null,
    changes: meta ? meta.changes : 0,
  };
}

async function initDb() {
  if (rawDb) return { queryAll, queryOne, runStmt, saveDb };

  if (!SQL) {
    SQL = await initSqlJs();
  }

  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    rawDb = new SQL.Database(fileBuffer);
  } else {
    rawDb = new SQL.Database();
  }

  rawDb.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'MEMBER',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS boards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      owner_id INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      board_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'TODO',
      priority TEXT NOT NULL DEFAULT 'MEDIUM',
      position INTEGER NOT NULL DEFAULT 0,
      assignee_id INTEGER,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      board_id INTEGER NOT NULL,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const boardCountRow = queryOne('SELECT COUNT(*) AS count FROM boards');
  if (!boardCountRow || boardCountRow.count === 0) {
    runStmt(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      ['Demo Lead', 'lead@kanban.local', '$2a$10$placeholderhashforseedonly', 'ADMIN']
    );
    const owner = queryOne('SELECT id FROM users WHERE email = ?', ['lead@kanban.local']);
    const boardRes = runStmt(
      'INSERT INTO boards (title, owner_id) VALUES (?, ?)',
      ['Placement Prep Sprint Board', owner.id]
    );
    const boardId = boardRes.lastInsertRowid;

    runStmt(
      'INSERT INTO tasks (board_id, title, description, status, priority, position) VALUES (?, ?, ?, ?, ?, ?)',
      [boardId, 'Finalize Project 2 API', 'JWT auth + Socket.io rooms', 'IN_PROGRESS', 'HIGH', 0]
    );
    runStmt(
      'INSERT INTO tasks (board_id, title, description, status, priority, position) VALUES (?, ?, ?, ?, ?, ?)',
      [boardId, 'Add Drag & Drop Board', 'Optimistic updates in React', 'TODO', 'MEDIUM', 1]
    );
    runStmt(
      'INSERT INTO tasks (board_id, title, description, status, priority, position) VALUES (?, ?, ?, ?, ?, ?)',
      [boardId, 'Pin Campus Portal Repo', 'Done on GitHub profile', 'DONE', 'LOW', 0]
    );
  }

  saveDb();
  return { queryAll, queryOne, runStmt, saveDb };
}

module.exports = { initDb };
