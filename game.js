const game = new Chess();
const boardEl = document.getElementById('board');
const statusEl = document.getElementById('status');
const resetBtn = document.getElementById('resetBtn');
const modeBotBtn = document.getElementById('modeBotBtn');
const modePvpBtn = document.getElementById('modePvpBtn');
const modeOnlineBtn = document.getElementById('modeOnlineBtn');

const onlineControlsEl = document.getElementById('onlineControls');
const roomInputEl = document.getElementById('roomInput');
const createRoomBtn = document.getElementById('createRoomBtn');
const joinRoomBtn = document.getElementById('joinRoomBtn');
const copyRoomBtn = document.getElementById('copyRoomBtn');
const roomLobbyStatusEl = document.getElementById('roomLobbyStatus');
const activeRoomCodeEl = document.getElementById('activeRoomCode');
const playerWhiteBadgeEl = document.getElementById('playerWhiteBadge');
const playerBlackBadgeEl = document.getElementById('playerBlackBadge');

const SQUARE_SIZE = 85;
let gameMode = 'bot';
let selectedSquare = null;
let validMoves = [];
let lastMove = null;
let stockfish = null;
let isBotThinking = false;
let currentSearchId = 0;

let socket = null;
let currentRoom = null;
let myColor = null;
let roomPlayers = [];

const pieceSymbols = {
  p: '♟', r: '♜', n: '♞', b: '♝', q: '♛', k: '♚',
  P: '♙', R: '♖', N: '♘', B: '♗', Q: '♕', K: '♔'
};

function generateRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function updateLobbyBadges() {
  if (!roomLobbyStatusEl) return;
  if (!currentRoom) {
    roomLobbyStatusEl.style.display = 'none';
    return;
  }

  roomLobbyStatusEl.style.display = 'flex';
  activeRoomCodeEl.textContent = currentRoom;

  const hasWhite = roomPlayers.some((p) => p.color === 'w');
  const hasBlack = roomPlayers.some((p) => p.color === 'b');

  if (hasWhite) {
    const whiteLabel = myColor === 'w' ? 'คุณ' : 'ผู้เล่น';
    playerWhiteBadgeEl.textContent = `● ขาว: เข้ามาแล้ว (${whiteLabel})`;
    playerWhiteBadgeEl.classList.remove('waiting');
    playerWhiteBadgeEl.classList.add('joined');
  } else {
    playerWhiteBadgeEl.textContent = '○ ขาว: รอผู้เล่น...';
    playerWhiteBadgeEl.classList.remove('joined');
    playerWhiteBadgeEl.classList.add('waiting');
  }

  if (hasBlack) {
    const blackLabel = myColor === 'b' ? 'คุณ' : 'ผู้เล่น';
    playerBlackBadgeEl.textContent = `● ดำ: เข้ามาแล้ว (${blackLabel})`;
    playerBlackBadgeEl.classList.remove('waiting');
    playerBlackBadgeEl.classList.add('joined');
  } else {
    playerBlackBadgeEl.textContent = '○ ดำ: รอผู้เล่น...';
    playerBlackBadgeEl.classList.remove('joined');
    playerBlackBadgeEl.classList.add('waiting');
  }
}

async function initStockfish() {
  try {
    const response = await fetch('https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.2/stockfish.js');
    const scriptText = await response.text();
    const blob = new Blob([scriptText], { type: 'application/javascript' });
    stockfish = new Worker(URL.createObjectURL(blob));

    stockfish.postMessage('uci');
    stockfish.postMessage('setoption name Skill Level value 20');
    stockfish.postMessage('setoption name Hash value 64');
    stockfish.postMessage('setoption name Contempt value 24');
    stockfish.postMessage('ucinewgame');

    stockfish.onmessage = function (event) {
      const line = event.data;
      if (typeof line === 'string' && line.startsWith('bestmove')) {
        const activeSearchId = currentSearchId;
        if (gameMode !== 'bot' || !isBotThinking) return;

        const bestMove = line.split(' ')[1];
        if (bestMove && bestMove !== '(none)' && activeSearchId === currentSearchId) {
          const from = bestMove.substring(0, 2);
          const to = bestMove.substring(2, 4);
          const promotion = bestMove.length > 4 ? bestMove[4] : 'q';

          const move = game.move({ from, to, promotion });
          if (move) {
            lastMove = { from: move.from, to: move.to };
          }
          isBotThinking = false;
          renderBoard();
          updateStatus();
        }
      }
    };
  } catch (err) {
    if (gameMode === 'bot') {
      statusEl.textContent = 'โหลด Stockfish ไม่สำเร็จ (ตรวจสอบอินเทอร์เน็ต)';
    }
    console.error(err);
  }
}

function initSocket() {
  if (socket || typeof io === 'undefined') return;
  socket = io();

  socket.on('roomJoined', ({ roomId, color, players }) => {
    currentRoom = roomId;
    myColor = color;
    roomPlayers = players || [];
    roomInputEl.value = roomId;

    game.reset();
    selectedSquare = null;
    validMoves = [];
    lastMove = null;
    renderBoard();
    updateLobbyBadges();
    updateStatus();
  });

  socket.on('roomStateUpdate', ({ players }) => {
    roomPlayers = players || [];
    updateLobbyBadges();
    updateStatus();
  });

  socket.on('opponentMove', (data) => {
    if (gameMode !== 'online') return;
    const move = game.move({
      from: data.from,
      to: data.to,
      promotion: data.promotion || 'q'
    });
    if (move) {
      lastMove = { from: move.from, to: move.to };
      selectedSquare = null;
      validMoves = [];
      renderBoard();
      updateStatus();
    }
  });

  socket.on('gameReset', () => {
    if (gameMode !== 'online') return;
    game.reset();
    selectedSquare = null;
    validMoves = [];
    lastMove = null;
    renderBoard();
    updateStatus();
  });

  socket.on('roomFull', (roomId) => {
    statusEl.textContent = `ห้อง ${roomId} ผู้เล่นครบ 2 คนแล้ว ลองสร้างไอดีห้องใหม่ครับ`;
  });
}

function renderBoard() {
  if (!boardEl) return;

  // ล็อกโครงสร้างตาราง 8x8 ตรงๆ ป้องกัน CSS ชนกัน
  boardEl.style.display = 'grid';
  boardEl.style.gridTemplateColumns = `repeat(8, ${SQUARE_SIZE}px)`;
  boardEl.style.gridTemplateRows = `repeat(8, ${SQUARE_SIZE}px)`;
  boardEl.style.width = `${SQUARE_SIZE * 8}px`;
  boardEl.style.height = `${SQUARE_SIZE * 8}px`;
  boardEl.style.margin = '0 auto';
  boardEl.style.border = '5px solid #45475a';
  boardEl.style.boxShadow = '0 12px 32px rgba(0, 0, 0, 0.55)';

  boardEl.innerHTML = '';
  const board = game.board();

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const squareName = String.fromCharCode(97 + col) + (8 - row);
      const squareEl = document.createElement('div');
      const isLight = (row + col) % 2 === 0;

      squareEl.classList.add('square', isLight ? 'light' : 'dark');
      squareEl.style.width = `${SQUARE_SIZE}px`;
      squareEl.style.height = `${SQUARE_SIZE}px`;
      squareEl.dataset.square = squareName;

      if (selectedSquare === squareName) {
        squareEl.classList.add('selected');
      }
      if (lastMove && (lastMove.from === squareName || lastMove.to === squareName)) {
        squareEl.classList.add('last-move');
      }
      if (validMoves.includes(squareName)) {
        squareEl.classList.add('valid-move');
      }

      const piece = board[row][col];
      if (piece) {
        const key = piece.color === 'w' ? piece.type.toUpperCase() : piece.type;
        squareEl.textContent = pieceSymbols[key];
        squareEl.classList.add(piece.color === 'w' ? 'piece-white' : 'piece-black');
      }

      squareEl.addEventListener('click', () => handleSquareClick(squareName));
      boardEl.appendChild(squareEl);
    }
  }
}

function handleSquareClick(square) {
  if (game.game_over() || isBotThinking) return;
  if (gameMode === 'bot' && game.turn() !== 'w') return;
  if (gameMode === 'online') {
    if (!currentRoom || !myColor) return;
    if (game.turn() !== myColor) return;
  }

  const currentTurn = game.turn();

  if (validMoves.includes(square)) {
    const moveData = {
      from: selectedSquare,
      to: square,
      promotion: 'q'
    };
    const move = game.move(moveData);

    if (move) {
      lastMove = { from: move.from, to: move.to };
      selectedSquare = null;
      validMoves = [];
      renderBoard();
      updateStatus();

      if (gameMode === 'online' && socket && currentRoom) {
        socket.emit('makeMove', moveData);
      } else if (!game.game_over() && gameMode === 'bot' && game.turn() === 'b') {
        makeBotMove();
      }
      return;
    }
  }

  const piece = game.get(square);
  if (piece && piece.color === currentTurn) {
    selectedSquare = square;
    const moves = game.moves({ square: square, verbose: true });
    validMoves = moves.map((m) => m.to);
  } else {
    selectedSquare = null;
    validMoves = [];
  }

  renderBoard();
}

function makeBotMove() {
  if (!stockfish || gameMode !== 'bot') return;
  currentSearchId++;
  isBotThinking = true;
  statusEl.textContent = 'บอทกำลังคำนวณ (ระดับยากที่สุด)...';

  stockfish.postMessage(`position fen ${game.fen()}`);
  stockfish.postMessage('go movetime 2500');
}

function updateStatus() {
  if (!statusEl) return;

  if (gameMode === 'online' && !currentRoom) {
    statusEl.textContent = 'กด "สร้างไอดีห้อง" หรือกรอกรหัสห้องแล้วกด "เข้าห้อง"';
    return;
  }

  if (game.in_checkmate()) {
    const loser = game.turn();
    if (gameMode === 'bot') {
      const winner = loser === 'w' ? 'บอท (ฝ่ายดำ)' : 'คุณ (ฝ่ายขาว)';
      statusEl.textContent = `รุกจน! ${winner} เป็นฝ่ายชนะ`;
    } else if (gameMode === 'online') {
      const winnerColor = loser === 'w' ? 'b' : 'w';
      statusEl.textContent = winnerColor === myColor ? 'รุกจน! คุณเป็นฝ่ายชนะ' : 'รุกจน! เพื่อนเป็นฝ่ายชนะ';
    } else {
      const winner = loser === 'w' ? 'ผู้เล่นฝ่ายดำ' : 'ผู้เล่นฝ่ายขาว';
      statusEl.textContent = `รุกจน! ${winner} เป็นฝ่ายชนะ`;
    }
  } else if (game.in_draw() || game.in_stalemate() || game.in_threefold_repetition()) {
    statusEl.textContent = 'เสมอกัน!';
  } else {
    const checkText = game.in_check() ? ' — รุก!' : '';
    if (gameMode === 'bot') {
      const turnText = game.turn() === 'w' ? 'ตาของคุณ (ฝ่ายขาว)' : 'ตาของบอท (ฝ่ายดำ)';
      statusEl.textContent = turnText + checkText;
    } else if (gameMode === 'online') {
      const sideLabel = myColor === 'w' ? 'ฝ่ายขาว' : 'ฝ่ายดำ';
      const hasBoth = roomPlayers.length >= 2;
      const lobbyTag = hasBoth ? '● พร้อมเล่น' : '○ รอเพื่อนเข้าห้อง';
      const turnText = game.turn() === myColor
        ? `ตาของคุณ (${sideLabel})`
        : 'ตาของเพื่อน';
      statusEl.textContent = `[${lobbyTag}] ${turnText}${checkText}`;
    } else {
      const turnText = game.turn() === 'w' ? 'ตาผู้เล่นฝ่ายขาว' : 'ตาผู้เล่นฝ่ายดำ';
      statusEl.textContent = turnText + checkText;
    }
  }
}

function setGameMode(newMode) {
  gameMode = newMode;
  modeBotBtn.classList.toggle('active', newMode === 'bot');
  modePvpBtn.classList.toggle('active', newMode === 'pvp');
  modeOnlineBtn.classList.toggle('active', newMode === 'online');
  onlineControlsEl.style.display = newMode === 'online' ? 'flex' : 'none';

  if (newMode === 'online') {
    initSocket();
    updateLobbyBadges();
  }
  resetGame(false);
}

function resetGame(emitOnline = true) {
  currentSearchId++;
  game.reset();
  selectedSquare = null;
  validMoves = [];
  lastMove = null;
  isBotThinking = false;
  if (stockfish) {
    stockfish.postMessage('stop');
    stockfish.postMessage('ucinewgame');
  }
  if (gameMode === 'online' && emitOnline && socket && currentRoom) {
    socket.emit('resetGame');
  }
  renderBoard();
  updateStatus();
}

createRoomBtn.addEventListener('click', () => {
  const newCode = generateRoomId();
  roomInputEl.value = newCode;
  initSocket();
  socket.emit('joinRoom', newCode);
});

joinRoomBtn.addEventListener('click', () => {
  const roomId = roomInputEl.value.trim().toUpperCase();
  if (!roomId) return;
  initSocket();
  socket.emit('joinRoom', roomId);
});

copyRoomBtn.addEventListener('click', async () => {
  const codeToCopy = currentRoom || roomInputEl.value.trim().toUpperCase();
  if (!codeToCopy) return;
  try {
    await navigator.clipboard.writeText(codeToCopy);
    copyRoomBtn.textContent = 'คัดลอกแล้ว!';
    setTimeout(() => {
      copyRoomBtn.textContent = 'คัดลอก';
    }, 1500);
  } catch (err) {
    console.error(err);
  }
});

modeBotBtn.addEventListener('click', () => setGameMode('bot'));
modePvpBtn.addEventListener('click', () => setGameMode('pvp'));
modeOnlineBtn.addEventListener('click', () => setGameMode('online'));
resetBtn.addEventListener('click', () => resetGame(true));

renderBoard();
updateStatus();
initStockfish();