import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, LogOut, Plus, Trash2, Users } from 'lucide-react';
import { apiRequest, createBoardSocket } from './api';

const COLUMNS = [
  { key: 'TODO', label: 'To Do' },
  { key: 'IN_PROGRESS', label: 'In Progress' },
  { key: 'DONE', label: 'Done' },
];

const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH'];

export default function App() {
  const [authMode, setAuthMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const [token, setToken] = useState(() => localStorage.getItem('kanban_token') || '');
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('kanban_user') || 'null');
    } catch {
      return null;
    }
  });

  const [boards, setBoards] = useState([]);
  const [activeBoardId, setActiveBoardId] = useState(null);
  const [boardTitle, setBoardTitle] = useState('');
  const [tasks, setTasks] = useState([]);
  const [logs, setLogs] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [draggedTaskId, setDraggedTaskId] = useState(null);
  const [bannerError, setBannerError] = useState('');

  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState('MEDIUM');
  const [newStatus, setNewStatus] = useState('TODO');

  const socketRef = useRef(null);

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setAuthError('');
    try {
      const path = authMode === 'register' ? '/auth/register' : '/auth/login';
      const payload =
        authMode === 'register' ? { name, email, password } : { email, password };
      const data = await apiRequest(path, { method: 'POST', body: payload });
      localStorage.setItem('kanban_token', data.token);
      localStorage.setItem('kanban_user', JSON.stringify(data.user));
      setToken(data.token);
      setUser(data.user);
    } catch (err) {
      setAuthError(err.message);
    }
  }

  function handleLogout() {
    localStorage.removeItem('kanban_token');
    localStorage.removeItem('kanban_user');
    setToken('');
    setUser(null);
    setTasks([]);
    setLogs([]);
    setOnlineUsers([]);
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
  }

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    async function loadBoards() {
      try {
        const list = await apiRequest('/boards', { token });
        if (cancelled) return;
        setBoards(list);
        if (list.length > 0) {
          setActiveBoardId((prev) => prev || list[0].id);
        }
      } catch (err) {
        if (err.message.includes('Invalid token') || err.message.includes('Missing token')) {
          handleLogout();
        } else {
          setBannerError(err.message);
        }
      }
    }

    loadBoards();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!token || !activeBoardId) return;
    let cancelled = false;

    async function loadBoardData() {
      try {
        const data = await apiRequest(`/boards/${activeBoardId}`, { token });
        if (cancelled) return;
        setBoardTitle(data.board.title);
        setTasks(data.tasks || []);
        setLogs(data.logs || []);
      } catch (err) {
        setBannerError(err.message);
      }
    }

    loadBoardData();

    const socket = createBoardSocket(token);
    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('board:join', activeBoardId);
    });

    socket.on('presence:update', (users) => {
      setOnlineUsers(users || []);
    });

    socket.on('task:created', (task) => {
      setTasks((prev) => (prev.some((t) => t.id === task.id) ? prev : [...prev, task]));
    });

    socket.on('task:updated', (updated) => {
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    });

    socket.on('task:deleted', ({ id }) => {
      setTasks((prev) => prev.filter((t) => t.id !== id));
    });

    socket.on('audit:updated', (latestLogs) => {
      setLogs(latestLogs || []);
    });

    return () => {
      cancelled = true;
      socket.disconnect();
    };
  }, [token, activeBoardId]);

  async function handleCreateTask(e) {
    e.preventDefault();
    if (!newTitle.trim() || !activeBoardId) return;
    setBannerError('');
    try {
      const created = await apiRequest(`/boards/${activeBoardId}/tasks`, {
        method: 'POST',
        token,
        body: {
          title: newTitle.trim(),
          description: newDesc.trim(),
          status: newStatus,
          priority: newPriority,
        },
      });
      setTasks((prev) => (prev.some((t) => t.id === created.id) ? prev : [...prev, created]));
      setNewTitle('');
      setNewDesc('');
    } catch (err) {
      setBannerError(err.message);
    }
  }

  async function moveTaskToColumn(taskId, targetStatus) {
    const target = tasks.find((t) => t.id === taskId);
    if (!target || target.status === targetStatus) return;

    const previousTasks = tasks;
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, status: targetStatus } : t))
    );

    try {
      await apiRequest(`/tasks/${taskId}`, {
        method: 'PATCH',
        token,
        body: { status: targetStatus },
      });
    } catch (err) {
      setTasks(previousTasks);
      setBannerError(err.message);
    }
  }

  async function handleDeleteTask(taskId) {
    const previousTasks = tasks;
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
    try {
      await apiRequest(`/tasks/${taskId}`, { method: 'DELETE', token });
    } catch (err) {
      setTasks(previousTasks);
      setBannerError(err.message);
    }
  }

  const tasksByColumn = useMemo(() => {
    const map = { TODO: [], IN_PROGRESS: [], DONE: [] };
    for (const task of tasks) {
      if (!map[task.status]) map[task.status] = [];
      map[task.status].push(task);
    }
    return map;
  }, [tasks]);

  if (!token) {
    return (
      <div className="auth-shell">
        <form className="auth-card" onSubmit={handleAuthSubmit}>
          <h1>PulseBoard</h1>
          <p className="muted">Real-Time Collaborative Kanban & Issue Sync</p>

          <div className="auth-tabs">
            <button
              type="button"
              className={authMode === 'login' ? 'active' : ''}
              onClick={() => setAuthMode('login')}
            >
              Login
            </button>
            <button
              type="button"
              className={authMode === 'register' ? 'active' : ''}
              onClick={() => setAuthMode('register')}
            >
              Register
            </button>
          </div>

          {authMode === 'register' && (
            <input
              type="text"
              placeholder="Full name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          )}
          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            type="password"
            placeholder="Password (min 6 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          {authError && <div className="error-text">{authError}</div>}

          <button type="submit" className="primary-btn">
            {authMode === 'register' ? 'Create Account' : 'Sign In'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1>{boardTitle || 'Kanban Board'}</h1>
          <span className="muted">Signed in as {user?.email}</span>
        </div>

        <div className="topbar-right">
          {boards.length > 1 && (
            <select
              value={activeBoardId || ''}
              onChange={(e) => setActiveBoardId(Number(e.target.value))}
            >
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          )}

          <div className="presence-pill" title="Online collaborators in this board">
            <Users size={15} />
            <span>{onlineUsers.length} online</span>
          </div>

          <button type="button" className="ghost-btn" onClick={handleLogout}>
            <LogOut size={15} />
            Logout
          </button>
        </div>
      </header>

      {bannerError && <div className="banner-error">{bannerError}</div>}

      <form className="create-bar" onSubmit={handleCreateTask}>
        <input
          type="text"
          placeholder="New task title..."
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          required
        />
        <input
          type="text"
          placeholder="Short description (optional)"
          value={newDesc}
          onChange={(e) => setNewDesc(e.target.value)}
        />
        <select value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
          {COLUMNS.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <select value={newPriority} onChange={(e) => setNewPriority(e.target.value)}>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <button type="submit" className="primary-btn">
          <Plus size={16} />
          Add Task
        </button>
      </form>

      <div className="workspace">
        <main className="board-grid">
          {COLUMNS.map((col) => (
            <section
              key={col.key}
              className="column"
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (draggedTaskId !== null) {
                  moveTaskToColumn(draggedTaskId, col.key);
                  setDraggedTaskId(null);
                }
              }}
            >
              <div className="column-header">
                <h2>{col.label}</h2>
                <span className="count">{(tasksByColumn[col.key] || []).length}</span>
              </div>

              <div className="card-list">
                {(tasksByColumn[col.key] || []).map((task) => (
                  <article
                    key={task.id}
                    className="task-card"
                    draggable
                    onDragStart={() => setDraggedTaskId(task.id)}
                  >
                    <div className="task-top">
                      <span className={`badge prio-${task.priority.toLowerCase()}`}>
                        {task.priority}
                      </span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Delete task"
                        onClick={() => handleDeleteTask(task.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <h3>{task.title}</h3>
                    {task.description && <p>{task.description}</p>}
                  </article>
                ))}
              </div>
            </section>
          ))}
        </main>

        <aside className="audit-panel">
          <div className="audit-header">
            <Activity size={16} />
            <h2>Live Activity</h2>
          </div>
          <ul className="audit-list">
            {logs.map((item) => (
              <li key={item.id}>
                <strong>{item.actor_email}</strong> {item.detail}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
