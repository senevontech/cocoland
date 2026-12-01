import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomManager } from './RoomManager.js';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
};
function resolveClientDist() {
    const candidates = [
        path.resolve(process.cwd(), 'dist/client'),
        path.resolve(__dirname, '../../dist/client'),
        path.resolve(__dirname, '../../../dist/client'),
    ];
    for (const c of candidates) {
        if (fs.existsSync(path.join(c, 'index.html')))
            return c;
    }
    return null;
}
export function createCocoServer(port = Number(process.env.PORT) || 3001) {
    const roomManager = new RoomManager();
    const clientDist = resolveClientDist();
    const server = http.createServer((req, res) => {
        const reqUrl = (req.url || '/').split('?')[0];
        if (reqUrl === '/api/health') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, ...roomManager.getStats() }));
            return;
        }
        if (clientDist) {
            let filePath = path.join(clientDist, reqUrl === '/' ? 'index.html' : reqUrl);
            if (!filePath.startsWith(clientDist) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
                filePath = path.join(clientDist, 'index.html');
            }
            const ext = path.extname(filePath);
            res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
            fs.createReadStream(filePath).pipe(res);
            return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('CocoLand WebSocket Server running. Use Vite dev client on port 5173 or build dist/client.');
    });
    const wss = new WebSocketServer({ server, path: '/ws' });
    wss.on('connection', (ws) => {
        ws.on('message', (data) => {
            roomManager.handleMessage(ws, data.toString());
        });
        ws.on('close', () => {
            roomManager.leaveCurrentRoom(ws);
        });
        ws.on('error', () => {
            roomManager.leaveCurrentRoom(ws);
        });
    });
    return { server, wss, roomManager, port };
}
const isDirectRun = process.argv[1] &&
    path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();
if (isDirectRun) {
    const { server, port } = createCocoServer();
    server.listen(port, '0.0.0.0', () => {
        console.log(`[CocoLand Server] Listening on http://localhost:${port} (ws://localhost:${port}/ws)`);
    });
}
