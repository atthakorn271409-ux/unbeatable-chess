const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(__dirname));

const rooms = {};

function getRoomSnapshot(roomId) {
  const room = rooms[roomId];
  if (!room) {
    return { roomId, players: [], isFull: false };
  }
  return {
    roomId,
    players: room.players.map((p) => ({ color: p.color })),
    isFull: room.players.length >= 2
  };
}

io.on('connection', (socket) => {
  socket.on('joinRoom', (roomId) => {
    const cleanRoom = String(roomId || '').trim().toUpperCase();
    if (!cleanRoom) return;

    if (!rooms[cleanRoom]) {
      rooms[cleanRoom] = { players: [] };
    }

    const room = rooms[cleanRoom];
    let color = null;

    if (!room.players.some((p) => p.color === 'w')) {
      color = 'w';
    } else if (!room.players.some((p) => p.color === 'b')) {
      color = 'b';
    } else {
      socket.emit('roomFull', cleanRoom);
      return;
    }

    // ถ้าผู้เล่นเคยอยู่ในห้องอื่นก่อนหน้า ให้เอาออกจากห้องเก่าก่อน
    const prevRoomId = socket.data.roomId;
    if (prevRoomId && rooms[prevRoomId]) {
      socket.leave(prevRoomId);
      rooms[prevRoomId].players = rooms[prevRoomId].players.filter((p) => p.id !== socket.id);
      if (rooms[prevRoomId].players.length === 0) {
        delete rooms[prevRoomId];
      } else {
        io.to(prevRoomId).emit('roomStateUpdate', getRoomSnapshot(prevRoomId));
      }
    }

    room.players.push({ id: socket.id, color });
    socket.join(cleanRoom);
    socket.data.roomId = cleanRoom;
    socket.data.color = color;

    socket.emit('roomJoined', {
      roomId: cleanRoom,
      color,
      ...getRoomSnapshot(cleanRoom)
    });

    socket.to(cleanRoom).emit('roomStateUpdate', getRoomSnapshot(cleanRoom));
  });

  socket.on('makeMove', (data) => {
    const roomId = socket.data.roomId;
    if (!roomId || !data) return;
    socket.to(roomId).emit('opponentMove', data);
  });

  socket.on('resetGame', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.to(roomId).emit('gameReset');
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (!roomId || !rooms[roomId]) return;

    rooms[roomId].players = rooms[roomId].players.filter((p) => p.id !== socket.id);

    if (rooms[roomId].players.length === 0) {
      delete rooms[roomId];
    } else {
      io.to(roomId).emit('roomStateUpdate', getRoomSnapshot(roomId));
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});