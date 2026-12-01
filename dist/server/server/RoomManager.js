import { Room } from './Room.js';
export class RoomManager {
    roomsById = new Map();
    roomsByCode = new Map();
    clientRoom = new Map();
    nextClientNum = 1;
    generateCode() {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let code = '';
        do {
            code = '';
            for (let i = 0; i < 5; i++) {
                code += chars[Math.floor(Math.random() * chars.length)];
            }
        } while (this.roomsByCode.has(code));
        return code;
    }
    makeClient(ws, name, color) {
        const id = `p-${this.nextClientNum++}`;
        return {
            id,
            name: (name || 'Explorer').trim().slice(0, 16) || 'Explorer',
            color: color || '#38bdf8',
            ws,
            latestInput: {
                seq: 0,
                moveX: 0,
                moveZ: 0,
                yaw: 0,
                jump: false,
                sprint: false,
                shove: false,
            },
        };
    }
    sendError(ws, message) {
        const payload = { type: 'error', message };
        if (ws.readyState === 1) {
            ws.send(JSON.stringify(payload));
        }
    }
    handleMessage(ws, raw) {
        let msg;
        try {
            msg = JSON.parse(raw);
        }
        catch {
            this.sendError(ws, 'Invalid packet format');
            return;
        }
        if (msg.type === 'create_room') {
            this.leaveCurrentRoom(ws);
            const client = this.makeClient(ws, msg.name, msg.color);
            const code = this.generateCode();
            const roomId = `room-${code}`;
            const room = new Room({
                roomId,
                code,
                host: client,
                isPublic: msg.isPublic,
                mode: msg.mode,
                mapId: msg.mapId,
                botCount: msg.botCount,
                botDifficulty: msg.botDifficulty,
            });
            this.roomsById.set(roomId, room);
            this.roomsByCode.set(code, room);
            this.clientRoom.set(ws, { room, clientId: client.id });
            room.sendTo(client, {
                type: 'room_joined',
                playerId: client.id,
                lobby: room.getLobbyState(),
            });
            return;
        }
        if (msg.type === 'join_room') {
            const code = msg.code.trim().toUpperCase();
            const room = this.roomsByCode.get(code);
            if (!room) {
                this.sendError(ws, `Room "${code}" not found.`);
                return;
            }
            if (room.inMatch) {
                this.sendError(ws, `Room "${code}" is already in a match.`);
                return;
            }
            if (room.clients.size >= 8) {
                this.sendError(ws, `Room "${code}" is full (8/8).`);
                return;
            }
            this.leaveCurrentRoom(ws);
            const client = this.makeClient(ws, msg.name, msg.color);
            this.clientRoom.set(ws, { room, clientId: client.id });
            room.addClient(client);
            return;
        }
        if (msg.type === 'quick_play') {
            this.leaveCurrentRoom(ws);
            const client = this.makeClient(ws, msg.name, msg.color);
            // Find an open public room not currently in match
            let targetRoom = null;
            for (const r of this.roomsById.values()) {
                if (r.isPublic && !r.inMatch && r.clients.size < 8) {
                    targetRoom = r;
                    break;
                }
            }
            if (targetRoom) {
                this.clientRoom.set(ws, { room: targetRoom, clientId: client.id });
                targetRoom.addClient(client);
            }
            else {
                const code = this.generateCode();
                const roomId = `room-${code}`;
                const room = new Room({
                    roomId,
                    code,
                    host: client,
                    isPublic: true,
                    mode: 'race_survival',
                    mapId: 'emerald_lagoon',
                    botCount: 4,
                    botDifficulty: 'normal',
                });
                this.roomsById.set(roomId, room);
                this.roomsByCode.set(code, room);
                this.clientRoom.set(ws, { room, clientId: client.id });
                room.sendTo(client, {
                    type: 'room_joined',
                    playerId: client.id,
                    lobby: room.getLobbyState(),
                });
            }
            return;
        }
        const mapping = this.clientRoom.get(ws);
        if (!mapping)
            return;
        const { room, clientId } = mapping;
        if (msg.type === 'update_lobby') {
            room.updateLobbySettings(clientId, {
                mode: msg.mode,
                mapId: msg.mapId,
                botCount: msg.botCount,
                botDifficulty: msg.botDifficulty,
                isPublic: msg.isPublic,
            });
        }
        else if (msg.type === 'start_match') {
            room.startMatch(clientId);
        }
        else if (msg.type === 'input') {
            room.setClientInput(clientId, msg.input);
        }
        else if (msg.type === 'leave_room') {
            this.leaveCurrentRoom(ws);
        }
    }
    leaveCurrentRoom(ws) {
        const mapping = this.clientRoom.get(ws);
        if (!mapping)
            return;
        const { room, clientId } = mapping;
        this.clientRoom.delete(ws);
        room.removeClient(clientId);
        if (room.clients.size === 0) {
            room.stopLoop();
            this.roomsById.delete(room.roomId);
            this.roomsByCode.delete(room.code);
        }
    }
    getStats() {
        let players = 0;
        for (const r of this.roomsById.values()) {
            players += r.clients.size;
        }
        return { rooms: this.roomsById.size, players };
    }
}
