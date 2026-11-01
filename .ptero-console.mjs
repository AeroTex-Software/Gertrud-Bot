import WebSocket from 'ws';

const key = process.env.PTERO_KEY;
const base = 'https://panel.tricosia.de/api/client/servers/73eccb33';
const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };

const info = await (await fetch(`${base}/websocket`, { headers })).json();
const { token, socket } = info.data;

const ws = new WebSocket(socket, {
  origin: 'https://panel.tricosia.de',
  headers: { 'User-Agent': 'Mozilla/5.0' },
});

ws.on('open', () => {
  ws.send(JSON.stringify({ event: 'auth', args: [token] }));
});
ws.on('message', (raw) => {
  let msg;
  try {
    msg = JSON.parse(raw.toString());
  } catch {
    return;
  }
  if (msg.event === 'auth success') {
    ws.send(JSON.stringify({ event: 'send logs', args: [null] }));
  } else if (msg.event === 'console output') {
    process.stdout.write(msg.args.join(''));
  } else if (msg.event === 'status') {
    console.log('\nSTATUS:', msg.args.join(' '));
  }
});
ws.on('error', (error) => console.error('WS error:', error.message));

setTimeout(async () => {
  ws.close();
  const res = await (await fetch(`${base}/resources`, { headers })).json();
  console.log('\nFINAL STATE:', res.attributes.current_state);
  process.exit(0);
}, 8000);
