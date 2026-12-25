import type { Vec3 } from "./walkmesh";

/**
 * What people do with themselves while nobody bothers them: the CharacterUpdate, TemplateComplite and dialog functions
 * of PROGRAM/Loc_ai/types/LAi_<type>.c, over the stay, goto, animation and dialog templates they use. Location.dll asks
 * each of them twice a second (0x1002c8d0), and that is what every chance below is taken against.
 *
 * Enemies are not dealt with here: whoever fights or cowers is not updated, and `calmed` is told when it is over.
 */
export const TICK = 0.5;

export type Spot = Vec3 & { yaw: number };

/** Someone nearby, the nearest first (FindNearCharacters). */
export interface Near {
  type: string;
  pos: Vec3;
  distance: number;
  /** The player. */
  me: boolean;
  /** Has a weapon out (IsFightMode). */
  fighting: boolean;
  /** Theirs, to chat with. */
  habit: Habit | null;
}

/** The one the habit belongs to, and the place they are in. */
export interface Body {
  /** The scripts' rand: 0 to max, both included. */
  roll(max: number): number;
  woman: boolean;
  pos(): Vec3;
  /** Without `visible`, those behind a wall count too. */
  near(radius: number, visible: boolean): Near[];
  spot(group: string, locator: string): Spot | undefined;
  spots(group: string): string[];
  /** Sets off for a point, and false when there is no way there. */
  walk(to: Vec3): boolean;
  walking(): boolean;
  halt(): void;
  teleport(to: Vec3): void;
  /** One clip over the idle ones. Null ends it. */
  play(clip: string | null, loop: boolean): void;
  /** The clip played last has come to its end. */
  played(): boolean;
  say(sound: string): void;
  /** LAi_type_citizen_CanDialog and the others' own check of enemies within 5 m. */
  threatened(): boolean;
  /** The player's Sneak skill. */
  sneak(): number;
  /** Has the player listen. False when they are busy. */
  addressPlayer(): boolean;
  /** Back to walking about, for a citizen. */
  stroll(): void;
  /** chr_ai.type.<name>, which goes with a saved game. */
  get(name: string): number;
  set(name: string, value: number): void;
}

const MUTE_LAPSE = 1000000;
const ASK_CLIPS = ["dialog_stay2", "dialog_stay3", "dialog_stay4", "dialog_stay5"];

export class Habit {
  /** The template at work: standing, walking to a locator, playing a clip, or in talk. Citizens stroll. */
  tmpl: "stay" | "goto" | "ani" | "dialog" | "walk" = "stay";
  /** chr_ai.type.state or .task. */
  state = "";
  /** The way they are to face, once they stand. */
  facing: number | null = null;
  private clock: number;
  private time = 0;
  private asked = 0;
  private who: Vec3 | null = null;
  private wait = 5;
  private locator = "";
  private goal: { group: string; locator: string; left: number; retry: number; failed: boolean } | null = null;
  /** Seconds a clip still has, or -1 for one that plays to its end. */
  private clipLeft = -1;
  private notalk = 0;
  /** The other of a chat, who of the two began it, and what is left of it. */
  private chat: { with: Habit; left: number } | null = null;
  private phrase = 0;
  private readonly home: Spot;

  constructor(readonly type: string, private readonly body: Body, yaw: number) {
    this.clock = Math.random() * TICK; // the original asks a few of them each frame
    this.home = { ...body.pos(), yaw };
    this.state = type === "waitress" ? "wait" : "stay";
    if (type === "waitress") this.time = 0;
    if (type === "patrol") this.time = body.roll(5);
    if (type === "citizen") {
      this.tmpl = "walk";
      this.notalk = body.roll(10);
    }
  }

  static has(type: string): boolean {
    return type in UPDATES;
  }

  /** LAi_tmpl_goto_IsWait: someone stands on the spot, or in the way. */
  get stuck(): boolean {
    return this.tmpl === "goto" && !!this.goal && this.goal.retry > 0;
  }

  update(dt: number): void {
    if (this.tmpl === "goto") this.advanceGoto(dt);
    if (this.tmpl === "ani") {
      if (this.clipLeft >= 0 ? (this.clipLeft -= dt) < 0 : this.body.played()) {
        this.body.play(null, false);
        this.complete("ani");
      }
    }
    this.clock += dt;
    if (this.clock < TICK) return;
    const passed = this.clock;
    this.clock = 0;
    if (this.tmpl === "dialog") this.speak(passed);
    UPDATES[this.type].call(this, passed);
  }

  /** The player begins to talk with them: LAi_type_<type>_StartDialog. */
  startTalk(): void {
    this.endChat();
    if (this.tmpl === "ani") this.stay();
    this.body.halt();
    this.body.play(null, false);
    this.tmpl = "dialog";
  }

  /** LAi_type_<type>_EndDialog: each takes up what was at hand. */
  endTalk(): void {
    if (this.tmpl !== "dialog") return;
    this.stay();
    if (this.type === "citizen") {
      this.tmpl = "walk";
      this.notalk = 10 + this.body.roll(20);
      this.body.stroll();
    } else if (this.type === "barman") {
      if (this.state === "goto") this.goto("barmen", this.locator, 600);
    } else if (this.type === "patrol") {
      if (this.state === "goto" && this.locator) this.goto("goto", this.locator);
      else this.patrolStay();
    } else if (this.type === "waitress") this.waitressResume();
  }

  /** LAi_tmpl_dialog_StopNPC: the player has a word with one of two who chat. */
  endChat(): void {
    const other = this.chat?.with;
    if (!other) return;
    this.chat = other.chat = null;
    for (const one of [this, other]) {
      one.body.play(null, false);
      one.endTalk();
    }
  }

  /** The enemy is gone. */
  calmed(): void {
    this.body.play(null, false);
    this.stay();
    if (this.type === "barman") this.barmanGoto();
    else if (this.type === "waitress") {
      this.state = "wait";
      this.time = 1 + this.body.roll(2);
    } else if (this.type === "patrol") this.patrolStay();
    else if (this.type === "citizen") {
      this.tmpl = "walk";
      this.body.stroll();
    }
  }

  /** An enemy, an order or a death puts an end to a chat, and to what they were at. */
  interrupt(): void {
    this.endChat();
    if (this.tmpl === "goto") this.body.halt();
    if (this.tmpl === "ani") this.body.play(null, false);
    if (this.tmpl !== "walk") this.stay();
  }

  private stay(): void {
    this.tmpl = "stay";
    this.goal = null;
  }

  private ani(clip: string, seconds: number): void {
    this.goal = null;
    this.tmpl = "ani";
    this.clipLeft = seconds;
    this.body.play(clip, seconds >= 0);
  }

  private goto(group: string, locator: string, seconds = -1): void {
    this.tmpl = "goto";
    this.goal = { group, locator, left: seconds, retry: 0, failed: false };
    this.setOff();
  }

  private setOff(): void {
    const { goal, body } = this;
    if (!goal) return;
    const spot = body.spot(goal.group, goal.locator);
    if (spot && body.walk(spot)) return;
    // LAi_tmpl_goto_Restart: with no way there and no time set, they stay as they are for good ("falure").
    if (goal.left >= 0 && spot) {
      body.teleport(spot);
      this.complete("goto");
    } else goal.failed = true;
  }

  private advanceGoto(dt: number): void {
    const { goal, body } = this;
    if (!goal || goal.failed) return;
    if (goal.left >= 0 && (goal.left -= dt) < 0) {
      goal.left = 0;
      const spot = body.spot(goal.group, goal.locator);
      if (spot) body.teleport(spot);
      this.complete("goto");
    } else if (goal.retry > 0) {
      if ((goal.retry -= dt) <= 0) this.setOff();
    } else if (!body.walking()) {
      const spot = body.spot(goal.group, goal.locator);
      const at = body.pos();
      if (spot && Math.hypot(spot.x - at.x, spot.z - at.z) < 1) this.complete("goto");
      else goal.retry = 2;
    }
  }

  private complete(what: "goto" | "ani"): void {
    const { body } = this;
    this.goal = null;
    this.stay();
    if (this.type === "barman") {
      if (this.state === "goto") this.barmanArrived();
      else if (this.state === "work") this.barmanGoto();
      else this.state = "stay";
    } else if (this.type === "patrol") {
      if (what !== "goto") return;
      const at = this.locator;
      this.patrolStay();
      this.turnTo("goto", at);
      this.locator = "";
    } else if (this.type === "waitress") {
      if (what === "ani") {
        if (this.state === "tidy out") this.waitressWait("wait", body.roll(2));
      } else if (this.state === "goto table") {
        if (body.roll(100) < 70) {
          this.state = "tidy out";
          this.turnTo("tables", this.locator);
          this.ani("taverngirl", 2 + body.roll(6));
        } else this.waitressWait("wait table", 3 + body.roll(3));
        if (body.roll(100) < 50) body.say("waitress");
      } else {
        this.turnTo("waitress", this.locator);
        if (this.state === "goto barm") {
          this.waitressWait("wait barm", 2 + body.roll(3));
          body.say("waitress_brm");
        } else {
          this.waitressWait("wait", 5 + body.roll(5));
          if (body.roll(100) < 50) body.say("waitress");
        }
      }
    }
  }

  private turnTo(group: string, locator: string): void {
    const spot = this.body.spot(group, locator);
    if (spot) this.facing = spot.yaw;
  }

  private look(at: Vec3): void {
    const { x, z } = this.body.pos();
    this.facing = Math.atan2(at.x - x, at.z - z);
  }

  // --- LAi_merchant.c and LAi_barman.c

  /** Whoever stands about is asked what they want, for a minute; after three and more they are asked again. */
  private attend(near: Near, dt: number, clips: string[], sound: string, bored: () => void): void {
    const { body } = this;
    this.time += dt;
    if (this.who !== near.pos) {
      this.time = 0;
      this.who = near.pos;
    }
    this.asked += dt;
    if (this.time < 60) {
      if (this.asked <= 6 || body.roll(100) >= 30) return;
      this.ani(clips[body.roll(clips.length - 1)], -1);
      body.say(sound);
      this.asked = 0;
      this.look(near.pos);
    } else {
      bored();
      if (this.time > 200) this.time = 0;
    }
  }

  private alone(asked: number): void {
    this.time = 0;
    this.who = null;
    this.asked = asked;
  }

  merchantUpdate(dt: number): void {
    if (this.tmpl === "dialog") return this.alone(3);
    if (this.tmpl !== "stay") return;
    const [near] = this.body.near(4.5, false);
    const back = () => (this.facing = this.home.yaw);
    if (near) return this.attend(near, dt, ASK_CLIPS.slice(1), "merchant", back);
    this.alone(1);
    back();
  }

  barmanUpdate(dt: number): void {
    const { body } = this;
    this.wait -= dt;
    if (this.tmpl === "dialog") return this.alone(1);
    if (this.tmpl === "goto") return this.alone(3);
    if (this.tmpl !== "stay") return;
    const [near] = body.near(3, false);
    const back = () => this.turnTo("barmen", this.locator || "stay");
    if (!near) {
      this.alone(1);
      back();
      this.barmanLookAround();
      if (body.roll(100) > 90) this.barmanGoto();
    } else if (near.fighting || near.type === "waitress") {
      if (near.type === "waitress" && body.roll(100) === 55) body.say("barman_wtrs");
      if (body.roll(100) < 10) this.barmanLookAround();
    } else {
      this.attend(near, dt, ASK_CLIPS, "barman", () => {
        back();
        this.barmanLookAround();
      });
    }
  }

  private barmanLookAround(): void {
    const { body } = this;
    if (this.state !== "stay" || body.roll(100) > 20 || this.wait > 0) return;
    this.state = "waiting";
    const seconds = 5 + body.roll(10);
    this.ani("Barman_look_around", seconds);
    this.wait = seconds + 5 + body.roll(10);
  }

  private barmanGoto(): void {
    this.locator = (this.locator || "stay") !== "stay" ? "stay" : this.body.roll(100) < 50 ? "bar1" : "bar2";
    this.state = "goto";
    this.goto("barmen", this.locator, 600);
  }

  private barmanArrived(): void {
    const { body } = this;
    this.turnTo("barmen", this.locator);
    if (this.locator === "stay") {
      this.state = "stay";
      return;
    }
    this.state = "work";
    this.ani("Barman_idle", 3 + body.roll(3));
    if (body.roll(100) < 30) body.say(this.locator === "bar1" ? "barman_do" : "barman_wtrs");
  }

  // --- LAi_waitress.c: from the bar to a table to tidy it, and back

  waitressUpdate(dt: number): void {
    if (this.tmpl !== "stay") return;
    const { body } = this;
    this.time -= dt;
    if (this.time > 0) return;
    if (this.state === "wait") body.roll(100) < 70 ? this.waitressBar() : this.waitressTable();
    else if (this.state === "wait barm") body.roll(100) < 30 ? this.waitressAside() : this.waitressTable();
    else if (this.state === "wait table") this.waitressBar();
    else this.waitressWait("wait", 20);
  }

  private waitressWait(state: string, seconds: number): void {
    this.stay();
    this.state = state;
    this.time = seconds;
  }

  private waitressBar(): void {
    this.state = "goto barm";
    this.locator = "barmen";
    this.goto("waitress", "barmen");
  }

  private waitressTable(): void {
    const tables = this.body.spots("tables");
    if (!tables.length) return this.waitressWait("wait", 20);
    this.state = "goto table";
    this.locator = tables[this.body.roll(tables.length - 1)];
    this.goto("tables", this.locator);
  }

  /**
   * stay1 and stay2 are among the "waitress" locators, and the script asks for them among the "tables", where no tavern
   * has them. So she stays at the bar, until someone talks to her: what she does after that names the right group.
   */
  private waitressAside(): void {
    this.state = "goto stay";
    this.locator = this.body.roll(100) < 70 ? "stay1" : "stay2";
    this.goto("tables", this.locator);
  }

  private waitressResume(): void {
    switch (this.state) {
      case "wait":
      case "wait barm":
        if (this.locator) this.turnTo("waitress", this.locator);
        return;
      case "wait table":
        return this.turnTo("tables", this.locator);
      case "tidy out":
        this.turnTo("tables", this.locator);
        return this.ani("taverngirl", 2 + this.body.roll(6));
      case "goto table":
        return this.goto("tables", this.locator);
      case "goto barm":
        return this.goto("waitress", "barmen");
      case "goto stay":
        return this.goto("waitress", this.locator);
      default:
        this.waitressWait("wait", 20);
    }
  }

  // --- LAi_patrol.c, LAi_guardian.c

  patrolUpdate(dt: number): void {
    const { body } = this;
    if (this.tmpl === "dialog") return;
    let near: Near | undefined;
    const left = body.get("player") - dt;
    body.set("player", left);
    if (left <= 0) {
      const around = body.near(3, true);
      if (around.some((n) => n.me)) {
        body.set("player", 3 + body.roll(10));
        // LAi_type_patrol_TestControl: one time in five the player is stopped for a word, less often the better they
        // sneak, and never again by this one.
        if (body.roll(100) > 80 + Math.min(1, Math.max(0, body.sneak() * 0.1)) * 20 && body.addressPlayer()) {
          this.state = "dialog";
          body.set("player", MUTE_LAPSE);
        }
        return;
      }
      near = around[0];
    }
    if (this.tmpl === "goto") {
      if (this.stuck && body.roll(100) < 20) this.patrolGoto();
      return;
    }
    if (body.roll(1000) === 125) body.say("patrol");
    this.time -= dt;
    if (this.time <= 0) this.patrolGoto();
    else if (near) this.look(near.pos);
  }

  private patrolGoto(): void {
    const spots = this.body.spots("goto");
    if (!spots.length) return;
    this.state = "goto";
    this.locator = spots[this.body.roll(spots.length - 1)];
    this.goto("goto", this.locator);
  }

  private patrolStay(): void {
    this.stay();
    this.state = "stay";
    this.time = 2 + this.body.roll(20);
  }

  guardianUpdate(): void {
    if (this.tmpl !== "stay") return;
    if (this.body.roll(1000) === 125) this.body.say("guardian");
    this.keepPost();
  }

  /** At their locator, and turned as it is. Whoever was pushed off it goes back. */
  private keepPost(): void {
    const at = this.body.pos();
    if (this.body.walking()) return;
    if (Math.hypot(at.x - this.home.x, at.z - this.home.z) > 1) this.body.walk(this.home);
    else this.facing = this.home.yaw;
  }

  // --- LAi_huber.c, LAi_huberstay.c, LAi_poor.c, LAi_sit.c: they stay where they are, and are heard now and then

  huberUpdate(): void {
    if (this.tmpl !== "dialog" && this.body.roll(1000) === 313) this.body.say("governor");
  }

  /** No script gives any of them the map or the window LAi_huberstay.c would have them walk to. */
  huberstayUpdate(): void {
    if (this.tmpl !== "stay") return;
    if (this.body.roll(1000) === 525) this.body.say("governor");
    this.keepPost();
  }

  poorUpdate(): void {
    if (!this.body.near(5, false).length && this.tmpl !== "dialog" && this.body.roll(500) === 123) this.body.say("poorman");
  }

  sitUpdate(): void {
    const { body } = this;
    const sound = body.woman ? "female-citizen" : "male-citizen";
    if (body.roll(300) === 123) body.say(sound);
    else if (body.near(2.5, false).length && body.roll(100) === 10) body.say(sound);
  }

  // --- LAi_citizen.c and LAi_dialog.c: a chat with whoever stands near

  citizenUpdate(dt: number): void {
    const { body } = this;
    if (this.tmpl !== "walk") return;
    this.notalk -= dt;
    if (this.notalk > 0 || body.roll(100) >= 10) return;
    const [near] = body.near(5, false);
    if (!near || near.distance > 2.5 || !["citizen", "guardian", "patrol"].includes(near.type)) return;
    this.notalk = 10 + body.roll(20);
    const other = near.habit;
    if (!other?.canChat()) return;
    const seconds = 3 + body.roll(10);
    for (const one of [this, other]) {
      one.body.halt();
      one.goal = null;
      one.body.play(null, false);
      one.tmpl = "dialog";
      one.phrase = body.roll(5);
    }
    this.look(near.pos);
    other.look(body.pos());
    this.chat = { with: other, left: seconds };
    other.chat = { with: this, left: Infinity };
  }

  /** LAi_type_<type>_CanDialog, asked by another than the player. */
  private canChat(): boolean {
    if (this.body.threatened()) return false;
    if (this.type === "citizen") return this.tmpl === "walk" && this.notalk <= 0;
    return this.tmpl === "stay" || (this.type === "patrol" && this.tmpl === "goto");
  }

  /** LAi_tmpl_dialog_CharacterUpdate, between two of them: with the player the original has time stand still. */
  private speak(dt: number): void {
    const { chat, body } = this;
    if (!chat) return;
    chat.left -= dt;
    if (chat.left < 0) return this.endChat();
    this.phrase -= dt;
    if (this.phrase >= 0) return;
    if (body.roll(100) < 80) body.play(ASK_CLIPS[body.roll(3)], false);
    if (chat.left < Infinity) body.say(body.woman ? "female-citizen" : "male-citizen");
    this.phrase = 5 + body.roll(5);
  }
}

const UPDATES: Record<string, (this: Habit, dt: number) => void> = {
  merchant: Habit.prototype.merchantUpdate,
  barman: Habit.prototype.barmanUpdate,
  waitress: Habit.prototype.waitressUpdate,
  patrol: Habit.prototype.patrolUpdate,
  guardian: Habit.prototype.guardianUpdate,
  huber: Habit.prototype.huberUpdate,
  huberstay: Habit.prototype.huberstayUpdate,
  poor: Habit.prototype.poorUpdate,
  sit: Habit.prototype.sitUpdate,
  citizen: Habit.prototype.citizenUpdate,
};

/** What a frightened one can do, and what they see of the one they fear. */
export interface FrightBody {
  roll(max: number): number;
  woman: boolean;
  /** Metres to the one feared. */
  distance(): number;
  /** Sets off for one of the place's goto points. False when it has none, or no way there. */
  run(fast: boolean, again: boolean): boolean;
  moving(): boolean;
  halt(): void;
}

/**
 * LAi_afraid.c, for a citizen without a blade: off to somewhere at a walk, at a run when the enemy is close, straight
 * away from them when closer still, and when a wall is in the way of that, now and then down to cower.
 */
export class Fright {
  state: "wait" | "goto" | "runto" | "escape" | "afraid" = "wait";
  private panic = 0;
  private cowering = 0;
  private clock = TICK;

  constructor(private readonly body: FrightBody) {}

  /** LAi_tmpl_afraid_IsNoActive: arrived, or far enough off. The type looks again whether anyone is near. */
  over = false;

  /** `slid`: they were running straight away, and something stood in the way. */
  update(dt: number, slid: boolean): void {
    const { body } = this;
    if (this.state === "escape" && slid) {
      const nerve = body.woman ? 4 : 1;
      body.halt();
      if (body.roll(10) > nerve) {
        this.panic = 0;
        this.go("runto");
      } else {
        this.state = "afraid";
        this.cowering = nerve + body.roll(10);
      }
    } else if ((this.state === "goto" || this.state === "runto") && !body.moving()) this.rest();
    this.clock += dt;
    if (this.clock < TICK) return;
    const passed = this.clock;
    this.clock = 0;
    const distance = body.distance();
    switch (this.state) {
      case "wait":
        if (this.over || distance >= 10) return this.rest();
        this.panic = body.roll(10) * 0.4;
        this.go("goto", false);
        break;
      case "goto":
        if (distance < 5) this.go("runto");
        else if (distance > 15) this.rest();
        break;
      case "runto":
        if (distance > 15) this.rest();
        else if (distance > 6) this.go("goto");
        else if (distance < this.panic) {
          this.state = "escape";
          body.halt();
        }
        break;
      case "escape":
        if (distance > 20) this.rest();
        break;
      case "afraid":
        if (distance > 3.5) {
          if (body.roll(2) !== 1) return this.rest();
          this.panic /= 2;
          this.go("runto");
        } else if ((this.cowering -= passed) <= 0) {
          this.panic = 0;
          this.go("runto");
        }
    }
  }

  private go(state: "goto" | "runto", again = true): void {
    if (this.body.run(state === "runto", again)) this.state = state;
    else this.rest();
  }

  /** "stay" falls through to "wait" in LAi_tmpl_afraid_updatetemplate. */
  private rest(): void {
    this.state = "wait";
    this.over = true;
    this.body.halt();
  }
}
