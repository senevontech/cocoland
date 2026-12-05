import { getMapDefinition } from '@shared/maps';
import { createInitialSimulation } from '@shared/simulation';
import type { BotDifficulty, GameMode, MapId } from '@shared/types';
import { SoundEngine } from './audio/SoundEngine';
import { MonsterAssets } from './engine/MonsterAssets';
import { SerpentAssets } from './engine/SerpentAssets';
import { TallManAssets } from './engine/TallManAssets';
import { PlayerAssets } from './engine/PlayerAssets';
import { TALLMEN_RULES } from '@shared/simulation';
import { GameEngine } from './game/GameEngine';
import { LocalSession, type LocalMatchOptions } from './game/LocalSession';
import { OnlineSession } from './game/OnlineSession';
import { isTouchDevice, TouchControls } from './game/TouchControls';
import { UIManager } from './ui/UIManager';
import { HudContrast } from './engine/HudContrast';
import { account, initAccount } from './net/account';
import { progress } from './progress/profile';
import { matchTracker } from './progress/match';
import { fetchDailyBoard, initCloudSync, submitDaily } from './progress/cloud';
import type { PlayerState, SimulationState } from '@shared/types';
import { SHOVE_COOLDOWN } from '@shared/simulation';
import { MAG_SIZE, RELOAD_TIME, unlockedWeapons, weaponOf } from '@shared/weapons';

const viewport = document.getElementById('viewport')!;
const uiRoot = document.getElementById('ui-root')!;

const engine = new GameEngine(viewport);
// Start fetching the monster model right away so it is ready before the first match
if (TALLMEN_RULES) {
  void TallManAssets.load();
} else {
  void MonsterAssets.load();
  void SerpentAssets.load();
}
void PlayerAssets.load();
// Audio: the first gesture anywhere unlocks playback (mobile / autoplay rules) and warms the SFX cache
const unlockAudio = () => {
  SoundEngine.unlock();
  SoundEngine.preload();
};
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });
if (import.meta.env.DEV) (window as unknown as { __coco: unknown }).__coco = { engine };
let localSession: LocalSession | null = null;
let onlineSession: OnlineSession | null = null;
let lastOfflineOpts: LocalMatchOptions | null = null;
let menuBackdropActive = true;
const touchMode = isTouchDevice();
let highQuality = !touchMode;
engine.applyQuality(highQuality);
let touchControls: TouchControls | null = null;

// HUD text flips light/dark to match the scene behind each panel (sampled ~2x per second)
const hudContrast = new HudContrast(touchMode ? 600 : 450);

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
 * Phone-sized screens play in landscape only. A touch device in portrait, or any
 * portrait viewport up to 900px wide (phones, device emulation), gets a full-screen
 * overlay that blocks the menu and the game. Offline matches pause until rotated back.
 */
const PHONE_PORTRAIT = '(orientation: portrait) and (max-width: 900px)';

export function isOrientationBlocked(): boolean {
  const portrait = window.matchMedia('(orientation: portrait)').matches;
  return portrait && (touchMode || window.matchMedia(PHONE_PORTRAIT).matches);
}

function setupOrientationGuard(): void {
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
    const blocked = isOrientationBlocked();
    document.body.classList.toggle('is-portrait', blocked);
    localSession?.setPaused(blocked);
    if (blocked) touchControls?.releaseAll();
    else if (touchMode) lockLandscape();
  };
  portrait.addEventListener('change', apply);
  window.addEventListener('resize', apply);
  apply();

  // First tap anywhere: fullscreen + landscape lock (where the browser allows it)
  if (touchMode) window.addEventListener('touchend', () => enterMobileFullscreen(), { once: true, passive: true });
}

/** The local player's latest state (its final one is needed when the match ends) */
let lastLocal: PlayerState | undefined;
let lastLocalId: string | null = null;

function hudUpdate(state: SimulationState, localId: string, scoreboardOpen: boolean): void {
  lastLocalId = localId;
  lastLocal = state.players.find((p) => p.id === localId);
  ui.updateHud(state, localId, scoreboardOpen, engine.cameraController.pointerLocked);
  ui.setAiming(engine.cameraController.aiming && lastLocal?.status === 'alive');
  if (touchControls) {
    const local = state.players.find((p) => p.id === localId);
    touchControls.updateStatus(
      local ? local.shoveCooldown / SHOVE_COOLDOWN : 0,
      state.mode !== 'coop',
      !local || local.status === 'eliminated' || local.status === 'finished',
      // the button's ring empties as the magazine does, and fills back up while reloading
      local ? (local.reloadTimer > 0 ? local.reloadTimer / RELOAD_TIME : 1 - local.ammo / MAG_SIZE) : 0,
      local ? weaponOf(local.weapon).name : undefined
    );
  }
}

function loadMenuBackdrop(): void {
  const previewMap = getMapDefinition('coco_atoll');
  const previewSim = createInitialSimulation(previewMap, 'race_survival', [], true);
  engine.loadMatchScene(previewMap, 'race_survival', [], previewSim.monsters, null);
  menuBackdropActive = true;
}

let lastBackdropTime = performance.now();
function backdropLoop(now: number): void {
  requestAnimationFrame(backdropLoop);
  const dt = Math.min(0.05, (now - lastBackdropTime) / 1000);
  lastBackdropTime = now;
  if (menuBackdropActive && !localSession && !ui.coversViewport) {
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
  onlineSession?.stopMatch();
}

function startOffline(opts: LocalMatchOptions): void {
  // you carry every weapon you've unlocked; the loadout picks the one in hand at the start
  opts = { ...opts, arsenal: unlockedWeapons(progress.level) };
  // Grab the mouse first, while the Start click still counts as a user gesture: building the match scene
  // below can take long enough on slow machines that the browser would refuse the lock afterwards.
  engine.requestPointerLock();
  stopActiveMatches();
  menuBackdropActive = false;
  lastOfflineOpts = opts;
  ui.showHud();
  matchTracker.start({ mapId: opts.mapId, mode: opts.mode, daily: opts.daily });
  localSession = new LocalSession(engine, opts, {
    onHudUpdate: hudUpdate,
    onBanner: (text, tone, ms) => ui.showBanner(text, tone, ms),
    onEvents: (events, localId) => matchTracker.onEvents(events, localId),
    onMatchEnd: (winnerId, coopSuccess, reason, rankings) => {
      const summary = matchTracker.finish(rankings, lastLocal, lastLocalId);
      ui.showResults(winnerId, coopSuccess, reason, rankings, null, summary);
      if (opts.daily) {
        const day = opts.daily;
        void submitDaily(day, rankings, lastLocalId)
          .then(() => fetchDailyBoard(day))
          .then((rows) => ui.showDailyBoard(rows));
      }
    },
  });
  localSession.start();
  engine.requestPointerLock();
}

/** Leave any room / queue and go back to the menu (optionally with a message). */
function backToMenu(error?: string): void {
  stopActiveMatches();
  onlineSession?.leaveRoom();
  loadMenuBackdrop();
  ui.showMenu();
  if (error) ui.setError(error);
}

let lastQuickPlay: { name: string; color: string } | null = null;

const ui = new UIManager(uiRoot, {
  onStartOffline: (opts) => {
    if (isOrientationBlocked()) return;
    SoundEngine.unlock();
    enterMobileFullscreen();
    startOffline(opts);
  },

  onQuickPlay: (name, color) => {
    SoundEngine.unlock();
    lastQuickPlay = { name, color };
    online().weapon = progress.weapon;
    online().level = progress.level;
    online().quickPlay(account.state.userId, name, color);
  },

  onCancelQueue: () => backToMenu(),

  onCreateRoom: (opts) => {
    SoundEngine.unlock();
    online().weapon = progress.weapon;
    online().level = progress.level;
    online().createRoom({ ...opts, userId: account.state.userId });
  },

  onJoinRoom: (code, name, color) => {
    SoundEngine.unlock();
    online().weapon = progress.weapon;
    online().level = progress.level;
    online().joinRoom(code, account.state.userId, name, color);
  },

  onUpdateLobby: (settings) => {
    onlineSession?.updateLobby(settings);
  },

  onStartOnlineMatch: () => {
    SoundEngine.unlock();
    enterMobileFullscreen();
    onlineSession?.startMatch();
  },

  onLeaveLobby: () => backToMenu(),

  onExitMatch: () => backToMenu(),

  onPlayAgain: () => {
    enterMobileFullscreen();
    const session = onlineSession;
    if (session?.isQueue && lastQuickPlay) {
      // public match: back into the queue for a fresh one
      session.leaveRoom();
      loadMenuBackdrop();
      session.quickPlay(account.state.userId, lastQuickPlay.name, lastQuickPlay.color);
      return;
    }
    const lobby = session?.getLobby();
    if (session && lobby) {
      session.stopMatch();
      loadMenuBackdrop();
      ui.showLobby(lobby, session.localPlayerId ?? '');
      return;
    }
    if (lastOfflineOpts) startOffline(lastOfflineOpts);
    else backToMenu();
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

engine.onLocalShot = (hit) => ui.flashHit(hit);
// Pulling the trigger while the weapon reloads: say so, instead of doing nothing
const triedToFire = () => {
  if (ui.currentScreen === 'hud' && lastLocal?.status === 'alive' && lastLocal.reloadTimer > 0.05) ui.flashReload();
};
window.addEventListener('keydown', (e) => {
  if ((e.code === 'KeyQ' || e.code === 'KeyF') && !e.repeat) triedToFire();
});
engine.renderer.domElement.addEventListener('mousedown', (e) => {
  // left click fires while aiming (right button held)
  if (e.button === 0 && engine.cameraController.aiming) triedToFire();
});

engine.onAfterRender = (renderer) => {
  if (ui.currentScreen !== 'hud') return;
  const luma = hudContrast.sample(renderer, performance.now());
  if (luma) ui.setHudContrast(luma);
};

engine.attachCameraControls((mode) => {
  ui.setCameraMode(mode);
});

// During a match any click on the game view grabs the mouse, not only the small lock prompt. Covers matches
// that start without a click of ours (online / host start), a lock lost to Alt-Tab, and a rematch clicked
// within the second after Esc when the browser refuses to re-lock.
document.addEventListener('mousedown', (e) => {
  if (touchMode || e.button !== 0 || ui.currentScreen !== 'hud' || engine.cameraController.pointerLocked) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest('button, a, input, select, textarea, label')) return;
  SoundEngine.unlock();
  engine.requestPointerLock();
});

if (touchMode) {
  document.body.classList.add('touch-device');
  touchControls = new TouchControls(engine.cameraController, () => {
    ui.setCameraMode(engine.cameraController.toggleViewMode());
  });
}
setupOrientationGuard();

function online(): OnlineSession {
  onlineSession ??= new OnlineSession(engine, {
    onDisconnected: (reason) => backToMenu(reason),
    onError: (msg) => ui.setError(msg),
    onLobbyUpdate: (lobby, localId) => {
      if (ui.currentScreen === 'hud' || ui.currentScreen === 'results') return;
      menuBackdropActive = true;
      ui.showLobby(lobby, localId);
    },
    onQueueUpdate: (queue) => {
      menuBackdropActive = true;
      ui.setLocalPlayerId(onlineSession?.localPlayerId ?? null);
      ui.showQueue(queue);
    },
    onMatchStart: (map, mode) => {
      matchTracker.start({ mapId: map.id, mode });
      if (localSession) {
        localSession.stop();
        localSession = null;
      }
      menuBackdropActive = false;
      ui.showHud();
      engine.requestPointerLock();
    },
    onHudUpdate: hudUpdate,
    onBanner: (text, tone, ms) => ui.showBanner(text, tone, ms),
    onEvents: (events, localId) => matchTracker.onEvents(events, localId),
    onMatchEnd: (winnerId, coopSuccess, reason, rankings) => {
      const summary = matchTracker.finish(rankings, lastLocal, lastLocalId);
      ui.showResults(winnerId, coopSuccess, reason, rankings, onlineSession?.isQueue ? 'mm' : 'room', summary);
    },
  });
  return onlineSession;
}

// R: instant retry of an offline match (mid-run or from the results), same course and settings
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyR' || e.repeat || !lastOfflineOpts) return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.isContentEditable)) return;
  const offlineMatch = !!localSession && (ui.currentScreen === 'hud' || ui.currentScreen === 'results');
  const offlineResults = ui.currentScreen === 'results' && !onlineSession?.getLobby() && !onlineSession?.isQueue;
  if (!offlineMatch && !offlineResults) return;
  SoundEngine.unlock();
  startOffline(lastOfflineOpts);
});

// Sign-in: swap a #senevon_code from games.senevon.in for a session, or restore a stored one
void initAccount();
initCloudSync();

loadMenuBackdrop();
