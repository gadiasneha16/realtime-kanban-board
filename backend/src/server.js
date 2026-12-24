require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const { initDb } = require('./db');

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-kanban-secret-change-in-prod';

const app = express();
app.use(cors({ origin: 'http://localhost:5173', credentials: true }));
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: 'http://localhost:5173', methods: ['GET', 'POST', 'PATCH', 'DELETE'] },
});

// Track online users per board: Map<boardId, Map<socketId, { id, name, email }>>
const boardPresence = new Map();

function getOnlineUsers(boardId) {
  const roomMap = boardPresence.get(String(boardId));
  if (!roomMap) return [];
  const unique = new Map();
  for (const user of roomMap.values()) {
    unique.set(user.email, user);
  }
  return Array.from(unique.values());
}

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

async function start() {
  const db = await initDb();

  function logAudit(boardId, actorEmail, action, detail) {
    db.runStmt(
      'INSERT INTO audit_logs (board_id, actor_email, action, detail) VALUES (?, ?, ?, ?)',
      [boardId, actorEmail, action, detail]
    );
    const latest = db.queryAll(
      'SELECT * FROM audit_logs WHERE board_id = ? ORDER BY id DESC LIMIT 20',
      [boardId]
    );
    io.to(`board:${boardId}`).emit('audit:updated', latest);
  }

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', service: 'realtime-kanban-backend' });
  });

  // Auth: Register
  app.post('/api/auth/register', (req, res) => {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email, and password are required' });
    }
    const existing = db.queryOne('SELECT id FROM users WHERE email = ?', [email.toLowerCase()]);
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const hash = bcrypt.hashSync(password, 10);
    const info = db.runStmt(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      [name.trim(), email.toLowerCase().trim(), hash, 'MEMBER']
    );
    const user = { id: info.lastInsertRowid, name: name.trim(), email: email.toLowerCase().trim(), role: 'MEMBER' };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '24h' });
    res.status(201).json({ token, user });
  });

  // Auth: Login
  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'email and password are required' });
    }
    const userRow = db.queryOne('SELECT * FROM users WHERE email = ?', [email.toLowerCase()]);
    if (!userRow || !bcrypt.compareSync(password, userRow.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const user = { id: userRow.id, name: userRow.name, email: userRow.email, role: userRow.role };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '24h' });
    res.json({ token, user });
  });

  // Get boards
  app.get('/api/boards', authMiddleware, (req, res) => {
    const boards = db.queryAll('SELECT * FROM boards ORDER BY id ASC');
    res.json(boards);
  });

  // Get board details (tasks + audit logs)
  app.get('/api/boards/:boardId', authMiddleware, (req, res) => {
    const boardId = Number(req.params.boardId);
    const board = db.queryOne('SELECT * FROM boards WHERE id = ?', [boardId]);
    if (!board) return res.status(404).json({ error: 'Board not found' });

    const tasks = db.queryAll(
      'SELECT * FROM tasks WHERE board_id = ? ORDER BY status ASC, position ASC, id ASC',
      [boardId]
    );
    const logs = db.queryAll(
      'SELECT * FROM audit_logs WHERE board_id = ? ORDER BY id DESC LIMIT 20',
      [boardId]
    );
    res.json({ board, tasks, logs });
  });

  // Create task
  app.post('/api/boards/:boardId/tasks', authMiddleware, (req, res) => {
    const boardId = Number(req.params.boardId);
    const { title, description = '', status = 'TODO', priority = 'MEDIUM' } = req.body || {};
    if (!title) return res.status(400).json({ error: 'title is required' });

    const countRow = db.queryOne(
      'SELECT COUNT(*) AS count FROM tasks WHERE board_id = ? AND status = ?',
      [boardId, status]
    );
    const info = db.runStmt(
      'INSERT INTO tasks (board_id, title, description, status, priority, position) VALUES (?, ?, ?, ?, ?, ?)',
      [boardId, title.trim(), description.trim(), status, priority, countRow ? countRow.count : 0]
    );
    const task = db.queryOne('SELECT * FROM tasks WHERE id = ?', [info.lastInsertRowid]);
    io.to(`board:${boardId}`).emit('task:created', task);
    logAudit(boardId, req.user.email, 'CREATED', `Created "${task.title}" in ${task.status}`);
    res.status(201).json(task);
  });

  // Move / update task
  app.patch('/api/tasks/:taskId', authMiddleware, (req, res) => {
    const taskId = Number(req.params.taskId);
    const existing = db.queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
    if (!existing) return res.status(404).json({ error: 'Task not found' });

    const title = req.body.title !== undefined ? req.body.title.trim() : existing.title;
    const description = req.body.description !== undefined ? req.body.description.trim() : existing.description;
    const status = req.body.status !== undefined ? req.body.status : existing.status;
    const priority = req.body.priority !== undefined ? req.body.priority : existing.priority;
    const position = req.body.position !== undefined ? Number(req.body.position) : existing.position;

    db.runStmt(
      `UPDATE tasks
       SET title = ?, description = ?, status = ?, priority = ?, position = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [title, description, status, priority, position, taskId]
    );
    const updated = db.queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
    io.to(`board:${existing.board_id}`).emit('task:updated', updated);

    const action = existing.status !== updated.status ? 'MOVED' : 'UPDATED';
    const detail =
      action === 'MOVED'
        ? `Moved "${updated.title}" from ${existing.status} to ${updated.status}`
        : `Updated "${updated.title}"`;
    logAudit(existing.board_id, req.user.email, action, detail);

    res.json(updated);
  });

  // Delete task
  app.delete('/api/tasks/:taskId', authMiddleware, (req, res) => {
    const taskId = Number(req.params.taskId);
    const existing = db.queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
    if (!existing) return res.status(404).json({ error: 'Task not found' });

    db.runStmt('DELETE FROM tasks WHERE id = ?', [taskId]);
    io.to(`board:${existing.board_id}`).emit('task:deleted', { id: taskId });
    logAudit(existing.board_id, req.user.email, 'DELETED', `Deleted "${existing.title}"`);
    res.json({ deleted: true, id: taskId });
  });

  // Socket.io auth & live rooms
  io.use((socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next(new Error('Unauthorized'));
    try {
      socket.user = jwt.verify(token, JWT_SECRET);
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    socket.on('board:join', (boardId) => {
      const room = `board:${boardId}`;
      socket.join(room);
      socket.currentBoardId = String(boardId);

      if (!boardPresence.has(socket.currentBoardId)) {
        boardPresence.set(socket.currentBoardId, new Map());
      }
      boardPresence.get(socket.currentBoardId).set(socket.id, {
        id: socket.user.id,
        name: socket.user.name,
        email: socket.user.email,
      });
      io.to(room).emit('presence:update', getOnlineUsers(boardId));
    });

    socket.on('disconnect', () => {
      if (socket.currentBoardId && boardPresence.has(socket.currentBoardId)) {
        boardPresence.get(socket.currentBoardId).delete(socket.id);
        io.to(`board:${socket.currentBoardId}`).emit(
          'presence:update',
          getOnlineUsers(socket.currentBoardId)
        );
      }
    });
  });

  server.listen(PORT, () => {
    console.log(`Kanban backend running on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
