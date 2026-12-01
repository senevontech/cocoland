import { getMapDefinition } from '@shared/maps';
import { createInitialSimulation } from '@shared/simulation';
import type { BotDifficulty, GameMode, MapId } from '@shared/types';
import { SoundEngine } from './audio/SoundEngine';
import { GameEngine } from './game/GameEngine';
import { LocalSession, type LocalMatchOptions } from './game/LocalSession';
import { OnlineSession } from './game/OnlineSession';
import { UIManager } from './ui/UIManager';

const viewport = document.getElementById('viewport')!;
const uiRoot = document.getElementById('ui-root')!;

const engine = new GameEngine(viewport);
let localSession: LocalSession | null = null;
let onlineSession: OnlineSession | null = null;
let lastOfflineOpts: LocalMatchOptions | null = null;
let menuBackdropActive = true;
let highQuality = true;
let onlineLocalPlayerId: string | null = null;

function loadMenuBackdrop(): void {
  const previewMap = getMapDefinition('emerald_lagoon', 101);
  const previewSim = createInitialSimulation(previewMap, 'race_survival', [], true);
  engine.loadMatchScene(previewMap, 'race_survival', [], previewSim.monsters, null);
  menuBackdropActive = true;
}

let lastBackdropTime = performance.now();
function backdropLoop(now: number): void {
  requestAnimationFrame(backdropLoop);
  const dt = Math.min(0.05, (now - lastBackdropTime) / 1000);
  lastBackdropTime = now;
  if (menuBackdropActive && !localSession) {
    engine.renderIdleBackdrop(dt);
  }
}
requestAnimationFrame(backdropLoop);

function stopActiveMatches(): void {
  if (localSession) {
    localSession.stop();
    localSession = null;
  }
  onlineSession?.stopRenderLoop();
}

const ui = new UIManager(uiRoot, {
  onStartOffline: (opts) => {
    SoundEngine.unlock();
    stopActiveMatches();
    menuBackdropActive = false;
    lastOfflineOpts = opts;
    ui.showHud();

    localSession = new LocalSession(engine, opts, {
      onHudUpdate: (state, localId, scoreboardOpen) => {
        ui.updateHud(state, localId, scoreboardOpen, engine.cameraController.pointerLocked);
      },
      onBanner: (text, tone, ms) => ui.showBanner(text, tone, ms),
      onMatchEnd: (winnerId, coopSuccess, reason, rankings) => {
        ui.showResults(winnerId, coopSuccess, reason, rankings, false);
      },
    });
    localSession.start();
    engine.requestPointerLock();
  },

  onQuickPlay: async (name, color) => {
    SoundEngine.unlock();
    try {
      const online = await ensureOnlineConnected();
      online.quickPlay(name, color);
    } catch (err) {
      ui.setError((err as Error).message);
    }
  },

  onCreateRoom: async (opts) => {
    SoundEngine.unlock();
    try {
      const online = await ensureOnlineConnected();
      online.createRoom(opts);
    } catch (err) {
      ui.setError((err as Error).message);
    }
  },

  onJoinRoom: async (code, name, color) => {
    SoundEngine.unlock();
    try {
      const online = await ensureOnlineConnected();
      online.joinRoom(code, name, color);
    } catch (err) {
      ui.setError((err as Error).message);
    }
  },

  onUpdateLobby: (settings: {
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
    isPublic: boolean;
  }) => {
    onlineSession?.updateLobby(settings);
  },

  onStartOnlineMatch: () => {
    SoundEngine.unlock();
    onlineSession?.startMatch();
  },

  onLeaveLobby: () => {
    onlineSession?.leaveRoom();
    loadMenuBackdrop();
    ui.showMenu();
  },

  onExitMatch: () => {
    stopActiveMatches();
    onlineSession?.leaveRoom();
    loadMenuBackdrop();
    ui.showMenu();
  },

  onPlayAgain: () => {
    if (onlineSession && onlineSession.getLobby()) {
      onlineSession.stopRenderLoop();
      loadMenuBackdrop();
      const lobby = onlineSession.getLobby()!;
      const localPlayer = lobby.players.find((p) => p.name === lastOfflineOpts?.playerName) ?? lobby.players[0];
      ui.showLobby(lobby, onlineLocalPlayerId ?? localPlayer?.id ?? '');
      return;
    }
    if (lastOfflineOpts) {
      stopActiveMatches();
      menuBackdropActive = false;
      ui.showHud();
      localSession = new LocalSession(engine, lastOfflineOpts, {
        onHudUpdate: (state, localId, scoreboardOpen) => {
          ui.updateHud(state, localId, scoreboardOpen, engine.cameraController.pointerLocked);
        },
        onBanner: (text, tone, ms) => ui.showBanner(text, tone, ms),
        onMatchEnd: (winnerId, coopSuccess, reason, rankings) => {
          ui.showResults(winnerId, coopSuccess, reason, rankings, false);
        },
      });
      localSession.start();
      engine.requestPointerLock();
    } else {
      loadMenuBackdrop();
      ui.showMenu();
    }
  },

  onRequestPointerLock: () => {
    SoundEngine.unlock();
    engine.requestPointerLock();
  },

  onToggleCamera: () => engine.cameraController.toggleViewMode(),

  onToggleMute: () => {
    SoundEngine.muted = !SoundEngine.muted;
    return SoundEngine.muted;
  },

  onToggleQuality: () => {
    highQuality = !highQuality;
    engine.applyQuality(highQuality);
    return highQuality;
  },
});

engine.attachCameraControls((mode) => {
  ui.setCameraMode(mode);
});

async function ensureOnlineConnected(): Promise<OnlineSession> {
  if (!onlineSession) {
    onlineSession = new OnlineSession(engine, {
      onConnected: () => {},
      onDisconnected: (reason) => {
        menuBackdropActive = true;
        ui.setError(reason);
        ui.showMenu();
        loadMenuBackdrop();
      },
      onError: (msg) => ui.setError(msg),
      onLobbyUpdate: (lobby, localId) => {
        menuBackdropActive = true;
        onlineLocalPlayerId = localId;
        ui.showLobby(lobby, localId);
      },
      onMatchStart: () => {
        stopActiveMatches();
        menuBackdropActive = false;
        ui.showHud();
        engine.requestPointerLock();
      },
      onHudUpdate: (state, localId, scoreboardOpen) => {
        ui.updateHud(state, localId, scoreboardOpen, engine.cameraController.pointerLocked);
      },
      onBanner: (text, tone, ms) => ui.showBanner(text, tone, ms),
      onMatchEnd: (winnerId, coopSuccess, reason, rankings) => {
        ui.showResults(winnerId, coopSuccess, reason, rankings, true);
      },
    });
  }
  await onlineSession.connect();
  return onlineSession;
}

loadMenuBackdrop();
