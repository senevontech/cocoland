import { getMapDefinition } from '@shared/maps';
import { createInitialSimulation } from '@shared/simulation';
import type { BotDifficulty, GameMode, MapId } from '@shared/types';
import { SoundEngine } from './audio/SoundEngine';
import { GameEngine } from './game/GameEngine';
import { LocalSession, type LocalMatchOptions } from './game/LocalSession';
import { OnlineSession } from './game/OnlineSession';
import { isTouchDevice, TouchControls } from './game/TouchControls';
import { UIManager } from './ui/UIManager';
import type { SimulationState } from '@shared/types';
import { SHOVE_COOLDOWN } from '@shared/simulation';

const viewport = document.getElementById('viewport')!;
const uiRoot = document.getElementById('ui-root')!;

const engine = new GameEngine(viewport);
if (import.meta.env.DEV) (window as unknown as { __coco: unknown }).__coco = { engine };
let localSession: LocalSession | null = null;
let onlineSession: OnlineSession | null = null;
let lastOfflineOpts: LocalMatchOptions | null = null;
let menuBackdropActive = true;
const touchMode = isTouchDevice();
let highQuality = !touchMode;
engine.applyQuality(highQuality);
let onlineLocalPlayerId: string | null = null;
let touchControls: TouchControls | null = null;

type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void> };

function lockLandscape(): void {
  (screen.orientation as LockableOrientation | undefined)?.lock?.('landscape')?.catch(() => {});
}

/**
 * Phones: go fullscreen and lock to landscape. Needs a user gesture, and most
 * browsers only allow orientation lock while fullscreen. iOS Safari supports
 * neither, so the portrait overlay below is the real guarantee.
 */
function enterMobileFullscreen(): void {
  if (!touchMode) return;
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    if (!document.fullscreenElement) {
      const req = el.requestFullscreen?.bind(el) ?? el.webkitRequestFullscreen?.bind(el);
      const result = req?.() as Promise<void> | undefined;
      if (result) result.then(lockLandscape).catch(() => {});
      else lockLandscape();
    } else {
      lockLandscape();
    }
  } catch {
    /* fullscreen not available (e.g. iOS Safari) */
  }
}

/**
 * Landscape is mandatory on touch devices. In portrait a full-screen overlay
 * blocks the game and offline matches pause until the device is rotated back.
 */
function setupOrientationGuard(): void {
  if (!touchMode) return;
  const overlay = document.createElement('div');
  overlay.className = 'rotate-lock';
  overlay.innerHTML = `
    <div class="rotate-lock-inner">
      <div class="rotate-phone" aria-hidden="true"><i></i></div>
      <div class="rotate-title">Rotate your device</div>
      <div class="rotate-sub">CocoLand plays in landscape only</div>
    </div>`;
  // Swallow every touch so nothing underneath reacts while portrait
  for (const type of ['touchstart', 'touchmove', 'touchend', 'click']) {
    overlay.addEventListener(type, (e) => {
      e.preventDefault();
      e.stopPropagation();
    }, { passive: false });
  }
  document.body.appendChild(overlay);

  const portrait = window.matchMedia('(orientation: portrait)');
  const apply = () => {
    const isPortrait = portrait.matches;
    document.body.classList.toggle('is-portrait', isPortrait);
    localSession?.setPaused(isPortrait);
    if (isPortrait) touchControls?.releaseAll();
    else lockLandscape();
  };
  portrait.addEventListener('change', apply);
  window.addEventListener('resize', apply);
  apply();

  // First tap anywhere: fullscreen + landscape lock (where the browser allows it)
  window.addEventListener('touchend', () => enterMobileFullscreen(), { once: true, passive: true });
}

function hudUpdate(state: SimulationState, localId: string, scoreboardOpen: boolean): void {
  ui.updateHud(state, localId, scoreboardOpen, engine.cameraController.pointerLocked);
  if (touchControls) {
    const local = state.players.find((p) => p.id === localId);
    touchControls.updateStatus(
      local ? local.shoveCooldown / SHOVE_COOLDOWN : 0,
      state.mode !== 'coop',
      !local || local.status === 'eliminated' || local.status === 'finished'
    );
  }
}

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
  if (touchControls) {
    const inGame = ui.currentScreen === 'hud';
    if (inGame !== touchControls.isVisible) {
      if (inGame) touchControls.show();
      else touchControls.hide();
    }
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
    enterMobileFullscreen();
    stopActiveMatches();
    menuBackdropActive = false;
    lastOfflineOpts = opts;
    ui.showHud();

    localSession = new LocalSession(engine, opts, {
      onHudUpdate: hudUpdate,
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
    enterMobileFullscreen();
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
    enterMobileFullscreen();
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
        onHudUpdate: hudUpdate,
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

if (touchMode) {
  document.body.classList.add('touch-device');
  touchControls = new TouchControls(engine.cameraController, () => {
    ui.setCameraMode(engine.cameraController.toggleViewMode());
  });
  setupOrientationGuard();
}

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
      onHudUpdate: hudUpdate,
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
