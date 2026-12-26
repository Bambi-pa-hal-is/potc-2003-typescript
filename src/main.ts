import { DialogHead } from "./engine/dialogHead";
import { Game } from "./engine/game";
import { MouseLock } from "./engine/mouseLock";
import { TogetherPanel } from "./net/panel";
import { gameFile, gameText } from "./engine/vfs";
import { LandMapView } from "./ui/landmap";
import type { UiNode } from "./ui/xinterface";
import { GlBackend, parseFonts, parsePictures, UiRenderer } from "./ui/renderer";

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const overlay = document.querySelector<HTMLElement>("#overlay")!;
const overlayText = document.querySelector<HTMLElement>("#overlay-text")!;
const crosshair = document.querySelector<HTMLElement>("#crosshair")!;
const uiCanvas = document.querySelector<HTMLCanvasElement>("#ui")!;

function showError(error: unknown): void {
  overlay.hidden = false;
  overlay.classList.add("error");
  overlayText.textContent = error instanceof Error ? error.message : String(error);
  console.error(error);
}

const SCREEN_KEYS: Record<string, string> = {
  ArrowLeft: "leftstep",
  ArrowRight: "rightstep",
  ArrowUp: "upstep",
  ArrowDown: "downstep",
  Enter: "activate",
  Space: "activate",
  Escape: "deactivate",
};

async function main(): Promise<void> {
  const game = new Game(canvas);
  game.onError = showError;
  (window as unknown as { potc: Game }).potc = game;
  overlayText.textContent = "Loading Oxbay";
  await game.start("Oxbay_port", "reload", "reload2_back");

  // The original's own screens, drawn from its .ini files, textures and fonts.
  const [pictures, fonts] = await Promise.all([gameText("RESOURCE/INI/INTERFACES/pictures.ini"), gameText("RESOURCE/INI/fonts.ini")]);
  if (!pictures || !fonts) throw new Error("The interface files were not found.");
  const renderer = new UiRenderer(new GlBackend(uiCanvas), parseFonts(fonts), parsePictures(pictures), gameFile, (key) => game.convertString(key));
  const screen = game.shops?.ui ?? null;
  const head = new DialogHead(document.querySelector<HTMLCanvasElement>("#head")!, game.sceneLighting);
  const locked = () => document.pointerLockElement === canvas;
  const grab = () => void Promise.resolve(canvas.requestPointerLock()).catch(() => {});
  // Taking the mouse while the Esc that closed a screen is still down lets that same press release it,
  // which then reads as a request for the main menu. So the mouse waits for the key to come up.
  let escDown = false;
  let grabAfterEsc = false;
  let ignoreUnlockUntil = 0;
  /** The page let go of the mouse itself, which must not read as the player pressing Esc. */
  let releasing = false;
  const mouse = new MouseLock(grab, () => performance.now());
  const lock = () => {
    if (escDown) grabAfterEsc = true;
    else mouse.ask();
  };
  const release = () => {
    mouse.cancel();
    grabAfterEsc = false;
    releasing = locked();
    document.exitPointerLock();
  };

  // Which answer the mouse or keys have picked, as the patch's dialog hover does.
  let picked = 0;
  let shownLine: unknown = null;
  /** The main menu is up, rather than a shop. */
  let inMenu = false;
  /** The menu's Save or Load screen is up. */
  let savesOpen = false;
  let started = false;
  let screenShown = false;
  let mouseCommands = false;
  const finishMouseCommands = () => {
    if (!mouseCommands || game.commands.open) return;
    mouseCommands = false;
    if (!busy()) lock();
  };
  const commandAt = (e: MouseEvent) => {
    const rect = uiCanvas.getBoundingClientRect();
    return renderer.commandAt(game.commands, (e.clientX - rect.left) * 640 / rect.width, (e.clientY - rect.top) * 480 / rect.height);
  };

  const map = new LandMapView(
    { state: () => game.landMap(), name: (id) => game.placeName(id), doors: (id) => game.mapDoors(id), route: (id) => game.mapRoute(id), parent: (id) => game.mapParent(id), here: (id) => game.mapHere(id), friends: (id) => game.coop?.friendsOn(id) ?? [] },
    () => closeMap(),
  );
  const closeMap = () => {
    map.close();
    if (!busy()) lock();
  };

  const together = new TogetherPanel(game, {
    release: () => release(),
    resume: () => {
      if (!busy()) lock();
    },
    playing: () => started,
    begun: () => {
      started = true;
      inMenu = false;
      savesOpen = false;
      if (screen?.open) screen.close();
      screenShown = false;
      overlay.hidden = true;
      game.restoreMusic();
    },
    alone: () => {
      void game.newGame().catch(showError);
      started = true;
      game.restoreMusic();
      if (!busy()) lock();
    },
    menu: () => openMenu(),
  });
  (window as unknown as { potcTogether: TogetherPanel }).potcTogether = together;
  addEventListener("keydown", (e) => {
    if (e.code !== "F3") return;
    e.preventDefault();
    if (!e.repeat && !together.open) void together.show().catch(showError);
  });

  const openMenu = () => {
    if (!game.shops || inMenu || screen?.open || together.open) return;
    inMenu = true;
    if (started) game.takePicture();
    void game.shops.openMenu(started, started && game.canSave).catch(showError);
  };

  // A movie plays over everything. Any key or click skips it, and one that cannot play is skipped by itself.
  const movie = document.querySelector<HTMLVideoElement>("#movie")!;
  let endMovie: (() => void) | null = null;
  game.onVideo = (name, done) => {
    const finish = () => {
      if (endMovie !== finish) return;
      endMovie = null;
      movie.pause();
      movie.removeAttribute("src");
      movie.load();
      movie.hidden = true;
      game.restoreMusic();
      done();
      if (!busy()) lock();
    };
    endMovie = finish;
    movie.onended = movie.onerror = finish;
    movie.src = `/video/${encodeURIComponent(name)}.mp4`;
    movie.hidden = false;
    game.sound.setMusic(null);
    document.exitPointerLock();
    void movie.play().catch(finish);
  };
  addEventListener("keydown", (e) => {
    if (!endMovie || e.repeat) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    endMovie();
  }, true);
  movie.addEventListener("click", () => endMovie?.());

  game.onGameOver = () => {
    started = false;
    openMenu();
  };

  const answer = () => {
    const line = game.status.dialog;
    if (!line) return;
    if (line.links.length) game.chooseAnswer(Math.min(picked, line.links.length - 1));
    else game.closeDialog(); // nodes that wait on an unported quest or camera offer nothing
  };

  addEventListener("keydown", (e) => {
    const line = game.status.dialog;
    if (e.code === "Escape" && (screen?.open || line || game.commands.open)) {
      escDown = true;
      ignoreUnlockUntil = performance.now() + 500;
    }
    if (map.open) {
      held(e.code, true); // walking goes on with the map up
      if (e.code !== "Escape" && e.code !== "KeyM") return;
      e.preventDefault();
      e.stopImmediatePropagation(); // or the same M would open it again
      if (e.code === "Escape") {
        escDown = true;
        ignoreUnlockUntil = performance.now() + 500;
      }
      if (!e.repeat) closeMap();
      return;
    }
    if (mouseCommands && !line && !screen?.open) {
      const key = e.code === "Escape" || e.code === "KeyQ" ? "cancel"
        : e.code === "ArrowLeft" ? "left"
        : e.code === "ArrowRight" ? "right"
        : e.code === "Enter" || e.code === "NumpadEnter" ? "confirm" : null;
      if (key) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) game.commandKey(key);
        finishMouseCommands();
      }
      return;
    }
    // E backs out of what E opened. Esc does too, but browsers do not count it as the player doing anything, so
    // they will not give the mouse back after it. E counts. Repeats are ignored, or holding it would shut the shop.
    if (e.code === "KeyE" && !e.repeat && !inMenu && (screen?.open || line)) {
      e.preventDefault();
      if (screen?.boxOpen) game.shopAction(() => screen.boxUse());
      else if (screen?.open) game.shopCommand(screen.current, "deactivate");
      else game.closeDialog();
      return;
    }
    if (screen?.open) {
      const command = SCREEN_KEYS[e.code];
      if (!command) return;
      e.preventDefault();
      if (!e.repeat) game.sound.unlock();
      game.shopCommand(screen.current, command);
      return;
    }
    if (!line) return;
    const count = Math.max(1, line.links.length);
    const n = Number(e.key);
    if (e.code === "Escape") game.closeDialog();
    else if (e.code === "ArrowDown") picked = (picked + 1) % count;
    else if (e.code === "ArrowUp") picked = (picked + count - 1) % count;
    else if (e.code === "Enter" || e.code === "Space") answer();
    else if (n >= 1 && n <= line.links.length) game.chooseAnswer(n - 1);
  });

  uiCanvas.addEventListener("pointerdown", () => game.sound.unlock());
  // A scroller's roller follows the mouse while the button is held on it.
  let rolling: UiNode | null = null;
  const roll = (node: UiNode, e: MouseEvent) => screen && game.shopAction(() => screen.clickScroller(node.name, renderer.scrollerAt(node, e.clientX, e.clientY)));
  uiCanvas.addEventListener("mousedown", (e) => {
    const node = screen?.open && e.button === 0 ? renderer.hit(screen, e.clientX, e.clientY) : null;
    rolling = node?.kind === "SCROLLER" ? node : null;
    if (rolling) roll(rolling, e);
  });
  uiCanvas.addEventListener("mousemove", (e) => {
    if (rolling && e.buttons & 1 && screen?.open) return roll(rolling, e);
    const over = screen?.open ? renderer.hit(screen, e.clientX, e.clientY) : null;
    if (screen && over && screen.textList(over.name)) return game.shopAction(() => screen.hoverTextList(over.name, renderer.textRowAt(over, e.clientY, e.clientX)));
    if (game.status.dialog) {
      const row = renderer.dialogAnswerAt(e.clientY);
      if (row >= 0) picked = row;
    } else if (mouseCommands && game.commands.open && !screen?.open) {
      const hit = commandAt(e);
      if (typeof hit === "number") game.commands.index = hit;
    } else if (inMenu && screen?.open) {
      const node = renderer.hit(screen, e.clientX, e.clientY);
      if (node) screen.select(node.name);
    } else if (screen?.boxOpen) {
      const node = renderer.hit(screen, e.clientX, e.clientY);
      const index = node && screen.grid(node.name) ? renderer.gridCellAt(node, screen, e.clientX, e.clientY) : -1;
      screen.gridHover = index >= 0 ? screen.gridItemName(node!.name.toLowerCase().startsWith("one"), index) : "";
    }
  });
  let wheeled = 0;
  // The wheel turns a list, changes a quantity or moves between answers.
  uiCanvas.addEventListener(
    "wheel",
    (e) => {
      if (!e.deltaY) return;
      e.preventDefault();
      const line = game.status.dialog;
      if (line) {
        const count = Math.max(1, line.links.length);
        picked = (picked + (e.deltaY > 0 ? 1 : count - 1)) % count;
        return;
      }
      if (!screen?.open) return;
      const list = screen.nodes.find((n) => n.use && screen.textList(n.name) && screen.reachable(n));
      if (list) {
        // A trackpad sends many small steps: a row for every 100 pixels.
        wheeled = Math.sign(wheeled) === Math.sign(e.deltaY) ? wheeled + e.deltaY : e.deltaY;
        if (e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) wheeled = 100 * Math.sign(e.deltaY);
        const rows = Math.trunc(wheeled / 100);
        wheeled -= rows * 100;
        if (rows) game.shopAction(() => screen.wheelTextList(list.name, rows));
        return;
      }
      const over = renderer.hit(screen, e.clientX, e.clientY);
      if (over && (over.kind === "QUESTTITLE" || over.kind === "QUESTTEXT")) return game.shopCommand(over.name, e.deltaY > 0 ? "downstep" : "upstep");
      const current = screen.node(screen.current);
      const target =
        current?.kind === "SCROLLBAR" || current?.kind === "LRCHANGER" ? current : screen.nodes.find((n) => n.kind === "SCROLLIMAGE" && n.use);
      if (target && screen.grid(target.name)) return game.shopAction(() => screen.gridWheel(target.name, e.deltaY > 0 ? 1 : -1));
      if (target) game.shopCommand(target.name, e.deltaY > 0 ? "rightstep" : "leftstep");
    },
    { passive: false },
  );
  // Walking about, it moves the camera, and all the way in is first person.
  addEventListener(
    "wheel",
    (e) => {
      if (!locked() || busy()) return;
      e.preventDefault();
      game.zoomCamera(e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1));
    },
    { passive: false },
  );
  uiCanvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (screen?.boxOpen) {
      const node = renderer.hit(screen, e.clientX, e.clientY);
      const index = node && screen.grid(node.name) ? renderer.gridCellAt(node, screen, e.clientX, e.clientY) : -1;
      const side = node?.name.toLowerCase().startsWith("one") ? "one" : "two";
      return game.shopAction(() => screen.boxInfo(side, index));
    }
    if (screen?.open) game.shopCommand(screen.current, "deactivate");
    else if (mouseCommands) {
      game.commandKey("cancel");
      finishMouseCommands();
    }
  });
  uiCanvas.addEventListener("click", (e) => {
    if (game.status.dialog) {
      const row = renderer.dialogAnswerAt(e.clientY);
      if (row >= 0) picked = row;
      if (row >= 0 || !game.status.dialog.links.length) answer();
      return;
    }
    if (mouseCommands && game.commands.open && !screen?.open) {
      const hit = commandAt(e);
      if (typeof hit === "number") {
        game.commands.index = hit;
        game.commandKey("confirm");
      } else if (hit) game.commandKey(hit);
      finishMouseCommands();
      return;
    }
    if (!screen?.open) return;
    if (rolling) return void (rolling = null); // let go of the roller, wherever the mouse is by now
    const node = renderer.hit(screen, e.clientX, e.clientY);
    if (!node) return;
    if (node.kind === "FOURIMAGES") return game.shopAction(() => screen.clickFour(node.name, renderer.fourSlotAt(node, e.clientX, e.clientY)));
    if (node.kind === "FORMATEDTEXT" && screen.textList(node.name)) return game.shopAction(() => screen.clickTextList(node.name, renderer.textRowAt(node, e.clientY, e.clientX)));
    if (node.kind === "SCROLLER") return; // mousedown moved it
    // Text to read, with nothing to do for a click: it must not take the selection from the button beside it.
    if (node.kind === "FORMATEDTEXT" && !node.values("command").some((c) => /^\s*(click|activate)\b/i.test(c))) return;
    if (node.kind === "QUESTTITLE") return game.shopAction(() => screen.clickQuest(node.name, renderer.questRowAt(node, e.clientY, e.clientX)));
    if (node.kind === "CHANGER") return game.shopAction(() => screen.clickChanger(node.name, renderer.changerPlaceAt(node, e.clientX, e.clientY)));
    if (node.kind === "SCROLLIMAGE" && screen.grid(node.name)) {
      return game.shopAction(() => screen.gridClick(node.name, renderer.gridCellAt(node, screen, e.clientX, e.clientY), e.shiftKey));
    }
    if (node.kind === "SCROLLIMAGE") return game.shopAction(() => screen.clickScroll(node.name, renderer.scrollSlotAt(node, e.clientX, e.clientY)));
    if (node.kind !== "SCROLLBAR" && node.kind !== "LRCHANGER") return game.shopCommand(node.name, "click");
    const [x] = renderer.toArea(e.clientX, e.clientY);
    const [left, , right] = (node.value("position") ?? "").split(",").map(Number);
    game.shopCommand(node.name, x < (left + right) / 2 ? "leftstep" : "rightstep");
  });

  const held = (code: string, down: boolean) => {
    const input = game.input;
    switch (code) {
      case "KeyW":
        input.forward = down;
        break;
      case "KeyS":
        input.backward = down;
        break;
      case "KeyA":
        input.left = down;
        break;
      case "KeyD":
        input.right = down;
        break;
      case "KeyE":
        game.actionHeld = down;
        break;
      case "ShiftLeft":
      case "ShiftRight":
        input.sprint = down;
        break;
      case "Space":
        if (down && !input.jumpHeld) input.jumpPressed = true;
        input.jumpHeld = down;
        break;
    }
  };

  addEventListener("keydown", (e) => {
    if (!locked()) return;
    e.preventDefault();
    held(e.code, true);
    if (e.repeat) return;
    switch (e.code) {
      case "KeyY":
        game.coop?.join();
        break;
      case "KeyE":
        void game.interact().catch(showError);
        break;
      case "KeyR":
        game.toggleFight();
        break;
      case "F6":
        game.nextShirt();
        break;
      case "Digit1":
        game.selectWeapon(1);
        break;
      case "Digit2":
        game.selectWeapon(2);
        break;
      case "Digit3":
        game.selectWeapon(3);
        break;
      case "Digit4":
        game.selectWeapon(4);
        break;
      case "KeyQ":
        if (!game.atSea) game.recoil();
        else if (game.commands.open || game.commandKey("activate")) {
          mouseCommands = true;
          release();
        }
        break;
      case "KeyF":
        game.fire();
        break;
      case "Tab":
        game.toggleCamera();
        break;
      case "KeyJ":
        game.showObjective();
        break;
      case "KeyM":
        if (!game.onFoot) void game.openWorldMap().catch(showError);
        else if (!game.loading) {
          void game.readyLandMap().catch(showError);
          map.show();
          release();
        }
        break;
      case "KeyZ":
        game.toggleSpyglass();
        break;
      // BICommandsActivate and the command menu's own keys at sea.
      case "Enter":
      case "NumpadEnter":
        game.commandKey(game.commands.open ? "confirm" : "activate");
        break;
      case "ArrowLeft":
        game.commandKey("left");
        break;
      case "ArrowRight":
        game.commandKey("right");
        break;
      case "Escape":
        game.commandKey("cancel");
        break;
      case "F2":
        game.openSelectMenu();
        break;
    }
  });
  addEventListener("keyup", (e) => {
    held(e.code, false);
    if (e.code !== "Escape") return;
    escDown = false;
    ignoreUnlockUntil = performance.now() + 300;
    mouse.escUp();
    if (grabAfterEsc) {
      grabAfterEsc = false;
      if (!busy()) mouse.ask();
    }
  });
  addEventListener("blur", () => {
    escDown = false;
    grabAfterEsc = false;
  });

  // F9: maximum gold, F8: invulnerable. Only when served from this machine, so they can never reach a published build.
  if (location.hostname === "localhost" || location.hostname === "127.0.0.1" || location.hostname === "[::1]") {
    addEventListener("keydown", (e) => {
      if (e.repeat) return;
      if (e.code === "F9") game.maxGold();
      else if (e.code === "F8") game.toggleGodMode();
      else return;
      e.preventDefault();
    });
    // ?tour: a guided look round for a person to judge what the tests cannot (src/dev/tour.ts).
    if (new URLSearchParams(location.search).has("tour")) void import("./dev/tour").then((m) => m.startTour(game));
    // ?walk: the main quest step by step, with teleports and a line on what to do (src/dev/walkthrough.ts).
    if (new URLSearchParams(location.search).has("walk")) void import("./dev/walkthrough").then((m) => m.startWalk(game));
    // ?sbs: the side-by-side test with the original game (tools/sidebyside.ts drives it through window.sbs).
    if (new URLSearchParams(location.search).has("sbs")) void import("./dev/sidebyside").then((m) => m.installSbs(game));
  }

  canvas.addEventListener("mousemove", (e) => {
    if (!locked()) return;
    game.input.lookX += e.movementX;
    game.input.lookY += e.movementY;
  });
  canvas.addEventListener("mousedown", (e) => {
    if (!locked()) return lock();
    if (e.button === 0) game.attack();
    else if (e.button === 2) game.block();
    game.mouseButton(e.button, true);
  });
  // On the window: the button can come up after the mouse has been released.
  addEventListener("mouseup", (e) => {
    if (e.button === 2) game.block(false);
    game.mouseButton(e.button, false);
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  /** In a lobby, Esc or going to another window only frees the mouse. The game goes on in sight, and a second Esc is the menu. */
  let freedAt = 0;
  const freeMouse = () => {
    freedAt = performance.now();
    overlayText.textContent = "Click to play, Esc for the menu";
    overlay.classList.add("free");
    overlay.hidden = false;
  };
  addEventListener("keydown", (e) => {
    if (e.code !== "Escape" || e.repeat || overlay.hidden || !overlay.classList.contains("free") || busy()) return;
    if (performance.now() - freedAt < 300) return; // still the press that freed it
    e.stopImmediatePropagation();
    openMenu();
  }, true);

  const busy = () => !!game.status.dialog || !!screen?.open || game.shopLaunching || !!endMovie || mouseCommands || map.open || together.open;
  document.addEventListener("pointerlockchange", () => {
    if (locked()) {
      overlay.hidden = true;
      return;
    }
    const ours = releasing;
    releasing = false;
    if (!ours) mouse.refused(); // Esc, or the browser: either way it will not give the mouse back for a moment
    game.block(false);
    for (const code of ["KeyW", "KeyS", "KeyA", "KeyD", "KeyE", "ShiftLeft", "Space"]) held(code, false);
    if (busy() || !overlay.hidden) return;
    if (game.coop) return freeMouse(); // the others play on, so there is nothing to pause
    if (performance.now() > ignoreUnlockUntil) openMenu(); // Esc: the browser takes the mouse back and the menu comes up
    else mouse.ask(); // only the end of closing a screen. If the browser refuses, pointerlockerror asks for a click
  });
  // Browsers refuse the mouse without a click, and Esc does not count as one. Ask for a click.
  document.addEventListener("pointerlockerror", () => {
    if (busy()) return;
    if (game.coop) return freeMouse();
    overlay.classList.remove("free");
    overlayText.textContent = "Click to play";
    overlay.hidden = false;
  });
  overlay.addEventListener("click", () => {
    if (overlay.classList.contains("error")) return;
    overlay.hidden = true;
    game.sound.unlock();
    lock();
  });
  overlay.hidden = true;
  overlay.classList.add("ready");
  if (new URLSearchParams(location.search).has("together")) void together.show().catch(showError);
  if (game.shops && !together.open) openMenu();
  else if (!game.shops) {
    // Without the scripts there is no menu, but the game still plays.
    started = true;
    overlay.hidden = false;
    overlayText.textContent = "Click to play";
  }

  const screenChanged = (open: boolean) => {
    screenShown = open;
    if (open) {
      release();
      return;
    }
    if (inMenu && savesOpen) {
      savesOpen = false;
      inMenu = false;
      if (!game.shops?.saveRequest) return openMenu(); // Cancel goes back to the menu, as ReturnToMainMenu
      started = true;
      void game.applySaveRequest().catch(showError);
      game.restoreMusic();
    } else if (inMenu) {
      const result = game.shops?.menuResult;
      if (result === "save" || result === "load") {
        savesOpen = true;
        void game.shops!.openSaves(result === "save").catch(showError);
        return;
      }
      inMenu = false;
      if (result !== "new" && game.over) return openMenu(); // ProcessBreakExit: with no game to go back to, the menu stays
      if (result === "new") return together.choose(); // alone, or with others?
      started = true;
      game.restoreMusic();
    }
    if (!game.status.dialog && !game.shopLaunching) lock();
  };

  const dialogChanged = (line: unknown) => {
    shownLine = line;
    picked = 0;
    void head.show(game.status.dialog?.head ?? "").catch(showError);
    if (line) release();
    else if (!game.shopLaunching && !screen?.open) lock(); // pointerlockerror covers a close with no click
  };

  let last = performance.now();
  const tick = (now: number) => {
    // Clamped so a stalled tab cannot throw the character through the walk mesh.
    // And never below nothing: the first frame's timestamp can come before the performance.now() taken here.
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    game.frame(dt);
    if (game.status.dialog !== shownLine) dialogChanged(game.status.dialog);
    const open = !!screen?.open;
    if (open !== screenShown) screenChanged(open);
    finishMouseCommands();
    if (!overlay.hidden && overlay.classList.contains("free") && busy()) overlay.hidden = true; // or it would take the clicks meant for the screen
    if (map.open) {
      // Anything that needs the screen comes first, and at sea M is the world map.
      if (open || game.status.dialog || endMovie) map.close();
      else if (!game.loading && !game.onFoot) closeMap();
      else map.update(now);
    }
    uiCanvas.classList.toggle("active", open || !!game.status.dialog || mouseCommands);
    crosshair.hidden = open || !!game.status.dialog || mouseCommands || map.open;
    const w = uiCanvas.clientWidth;
    const h = uiCanvas.clientHeight;
    if (open && screen) renderer.draw(screen, dt, w, h);
    else renderer.drawOverlay(game.overlayView(picked), dt, w, h);
    if (game.status.dialog) {
      head.act(game.status.speaking);
      head.update(dt, w, h);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

main().catch(showError);
