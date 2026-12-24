# PulseBoard — Real-Time Collaborative Kanban Board

A full-stack real-time Kanban and issue tracking board built with Node.js, Express, Socket.io, SQLite (`sql.js`), and React (Vite).

## Tech Stack
- **Backend:** Node.js, Express, Socket.io, JWT (`jsonwebtoken`), `bcryptjs`, `sql.js`
- **Frontend:** React (Vite), `socket.io-client`, `lucide-react`

## Key Features
- JWT authentication (register/login) and protected board/task REST APIs.
- Board-scoped Socket.io rooms with live online presence (`presence:update`).
- Optimistic drag-and-drop task movement across `TODO`, `IN_PROGRESS`, and `DONE`.
- Real-time audit activity feed (`audit:updated`).

## Quick Start
1. Start backend (`http://localhost:5000`):
bash
cd backend
npm install
node src/server.js
2. Start frontend (`http://localhost:5173`):
bash
cd frontend
npm install
npm run dev
