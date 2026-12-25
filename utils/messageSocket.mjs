import jwt from 'jsonwebtoken';
import { WebSocket, WebSocketServer } from 'ws';
import Registration from '../models/registration.mjs';
import { allowedFrontendOrigins } from '../config/frontend.mjs';
import { isMemberEligible } from './discoveryVisibility.mjs';

const connections = new Map();

export const notifyMembers = (memberIds) => {
  for (const id of new Set(memberIds.map(String))) {
    for (const socket of connections.get(id) || []) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      try {
        socket.send(JSON.stringify({ type: 'refresh' }), (error) => {
          if (error) console.error('Message notification failed:', error.name);
        });
      } catch (error) {
        console.error('Message notification failed:', error.name);
      }
    }
  }
};

export const attachMessageSocket = (server) => {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!socket.isAlive) {
        socket.terminate();
      } else {
        socket.isAlive = false;
        socket.ping();
      }
    }
  }, 30000);
  heartbeat.unref();
  server.on('close', () => clearInterval(heartbeat));
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/api/members/messages/live' ||
        !allowedFrontendOrigins.includes(request.headers.origin) || sockets.clients.size >= 1000) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit('connection', client));
  });
  sockets.on('connection', (socket) => {
    socket.isAlive = true;
    socket.on('pong', () => { socket.isAlive = true; });
    let memberId;
    let expiryTimer;
    const authTimer = setTimeout(() => socket.close(1008, 'Authentication required'), 5000);
    socket.once('message', async (raw) => {
      try {
        const message = JSON.parse(raw.toString());
        if (message.type !== 'authenticate' || typeof message.token !== 'string') {
          socket.close(1008, 'Authentication required');
          return;
        }
        const payload = jwt.verify(message.token, process.env.JWT_SECRET);
        const member = await Registration.findByPk(payload.id, {
          attributes: ['_id', 'role', 'age', 'dateOfBirth', 'ageVerified', 'policyVersion', 'resumeSlug'],
        });
        if (!isMemberEligible(member) || !payload.exp) {
          socket.close(1008, 'Not eligible');
          return;
        }
        if (socket.readyState !== WebSocket.OPEN) return;
        memberId = String(member._id);
        const clients = connections.get(memberId) || new Set();
        if (clients.size >= 5) {
          socket.close(1008, 'Too many connections');
          return;
        }
        clients.add(socket);
        connections.set(memberId, clients);
        clearTimeout(authTimer);
        const remaining = payload.exp * 1000 - Date.now();
        if (remaining <= 0) {
          socket.close(1008, 'Session expired');
          return;
        }
        expiryTimer = setTimeout(() => socket.close(1008, 'Session expired'), Math.min(remaining, 2147483647));
        socket.send(JSON.stringify({ type: 'ready' }));
        socket.on('message', () => socket.close(1008, 'Unexpected message'));
      } catch (error) {
        console.error('Message socket authentication failed:', error.name);
        socket.close(1008, 'Authentication failed');
      }
    });
    socket.on('error', (error) => console.error('Message socket error:', error.name));
    socket.on('close', () => {
      clearTimeout(authTimer);
      clearTimeout(expiryTimer);
      if (!memberId) return;
      const clients = connections.get(memberId);
      clients?.delete(socket);
      if (clients?.size === 0) connections.delete(memberId);
    });
  });
};
