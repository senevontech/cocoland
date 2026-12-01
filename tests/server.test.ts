import { describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import { RoomManager } from '../server/RoomManager.js';
import type { ServerMessage } from '../shared/types.js';

class MockWebSocket {
  public readyState = 1;
  public messages: ServerMessage[] = [];

  send(data: string): void {
    this.messages.push(JSON.parse(data) as ServerMessage);
  }
}

describe('RoomManager & Authoritative Match Loop', () => {
  it('supports private room creation, joining by code, host updates, and starting a match with bots', async () => {
    const manager = new RoomManager();
    const hostWs = new MockWebSocket();
    const guestWs = new MockWebSocket();

    manager.handleMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({
        type: 'create_room',
        name: 'HostHero',
        color: '#38bdf8',
        isPublic: false,
        mode: 'race_survival',
        mapId: 'emerald_lagoon',
        botCount: 2,
        botDifficulty: 'normal',
      })
    );

    const joined = hostWs.messages.find((m) => m.type === 'room_joined') as Extract<
      ServerMessage,
      { type: 'room_joined' }
    >;
    expect(joined).toBeDefined();
    expect(joined.lobby.code).toHaveLength(5);

    manager.handleMessage(
      guestWs as unknown as WebSocket,
      JSON.stringify({
        type: 'join_room',
        code: joined.lobby.code,
        name: 'GuestJump',
        color: '#f97316',
      })
    );

    const guestJoined = guestWs.messages.find((m) => m.type === 'room_joined') as Extract<
      ServerMessage,
      { type: 'room_joined' }
    >;
    expect(guestJoined.lobby.players).toHaveLength(2);

    manager.handleMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({
        type: 'update_lobby',
        mode: 'last_survivor',
        mapId: 'sunken_ruins',
        botCount: 3,
        botDifficulty: 'hard',
        isPublic: false,
      })
    );

    const lobbyUpdated = guestWs.messages
      .filter((m) => m.type === 'lobby_update')
      .pop() as Extract<ServerMessage, { type: 'lobby_update' }>;
    expect(lobbyUpdated.lobby.mode).toBe('last_survivor');
    expect(lobbyUpdated.lobby.botCount).toBe(3);

    manager.handleMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'start_match' })
    );

    const matchStart = guestWs.messages.find((m) => m.type === 'match_start') as Extract<
      ServerMessage,
      { type: 'match_start' }
    >;
    expect(matchStart).toBeDefined();
    expect(matchStart.players).toHaveLength(5); // 2 humans + 3 bots

    // Wait ~120ms for authoritative snapshot broadcast
    await new Promise((r) => setTimeout(r, 120));
    const snapshot = guestWs.messages.find((m) => m.type === 'snapshot') as Extract<
      ServerMessage,
      { type: 'snapshot' }
    >;
    expect(snapshot).toBeDefined();
    expect(snapshot.slabs.length).toBeGreaterThan(10);
    expect(snapshot.monsters.length).toBeGreaterThanOrEqual(4);

    // Clean up room timers
    manager.leaveCurrentRoom(hostWs as unknown as WebSocket);
    manager.leaveCurrentRoom(guestWs as unknown as WebSocket);
    expect(manager.getStats().rooms).toBe(0);
  });

  it('matches players into the same public room via Quick Play', () => {
    const manager = new RoomManager();
    const p1 = new MockWebSocket();
    const p2 = new MockWebSocket();

    manager.handleMessage(
      p1 as unknown as WebSocket,
      JSON.stringify({ type: 'quick_play', name: 'One', color: '#38bdf8' })
    );
    manager.handleMessage(
      p2 as unknown as WebSocket,
      JSON.stringify({ type: 'quick_play', name: 'Two', color: '#10b981' })
    );

    const p1Join = p1.messages.find((m) => m.type === 'room_joined') as Extract<
      ServerMessage,
      { type: 'room_joined' }
    >;
    const p2Join = p2.messages.find((m) => m.type === 'room_joined') as Extract<
      ServerMessage,
      { type: 'room_joined' }
    >;

    expect(p1Join.lobby.code).toBe(p2Join.lobby.code);
    expect(p2Join.lobby.players).toHaveLength(2);
    expect(manager.getStats()).toEqual({ rooms: 1, players: 2 });

    manager.leaveCurrentRoom(p1 as unknown as WebSocket);
    manager.leaveCurrentRoom(p2 as unknown as WebSocket);
  });
});
