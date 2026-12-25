import type * as THREE from "three";
import type { Game } from "../engine/game";
import { SHIRT_COLOURS } from "../engine/shirt";
import type { MapInstance, MapWake } from "../engine/mapscene";
import { MapShip, trackStrip, updateTrack, type WarSmoke } from "../engine/worldmap";
import type { Link } from "./link";
import type { PlayerInfo } from "./protocol";

const CATCH_UP = 4;
/** From this near, on the map, a friend's battle or waters can be joined. */
const JOIN_DISTANCE = 14;

interface Mate {
  ship: MapShip;
  view: MapInstance;
  wake?: MapWake;
  smoke?: { sim: WarSmoke; sprites: THREE.Sprite[] };
}

/** The other players' ships on the world map, their sails in their own colours, and the smoke of guns over their battles. */
export class ChartMates {
  private readonly mates = new Map<number, Mate>();
  private own: MapInstance | null = null;

  constructor(private readonly game: Game, private readonly link: Link) {}

  private onChart(): PlayerInfo[] {
    return this.link.others.filter((p) => p.chart);
  }

  update(dt: number): void {
    const { game, link } = this;
    if (!game.mapView) return;
    if (this.own !== game.mapView) {
      this.mates.clear(); // the last map took them with it
      this.own = game.mapView;
      if (link.me) this.own.setSails(SHIRT_COLOURS[link.me.colour]);
    }
    const there = this.onChart();
    for (const [id, mate] of this.mates) if (!there.some((p) => p.id === id)) this.drop(id, mate);
    for (const p of there) {
      const at = p.chart!;
      let mate = this.mates.get(p.id);
      if (!mate) {
        const view = game.mapInstance();
        if (!view) return;
        view.setSails(SHIRT_COLOURS[p.colour]);
        const ship = new MapShip(at.x, at.z, at.yaw);
        this.mates.set(p.id, (mate = { ship, view, wake: game.newWake(ship) }));
      }
      const { ship, view } = mate;
      const k = Math.min(1, dt * CATCH_UP);
      const dx = (at.x - ship.x) * k;
      const dz = (at.z - ship.z) * k;
      ship.x += dx;
      ship.z += dz;
      ship.yaw += Math.atan2(Math.sin(at.yaw - ship.yaw), Math.cos(at.yaw - ship.yaw)) * k;
      ship.speed = dt > 0 ? Math.hypot(dx, dz) / dt : 0;
      view.place(ship);
      updateTrack(ship, dt);
      mate.wake?.set(trackStrip(ship, 1));
      if (p.battle) mate.smoke ??= game.newSmoke();
      if (mate.smoke) game.updateSmoke(mate.smoke, ship, p.battle ? 1 : 0, dt);
    }
  }

  private drop(id: number, { view, wake, smoke }: Mate): void {
    const { level } = this.game;
    this.mates.delete(id);
    view.removeFrom(level);
    if (wake) {
      level.remove(wake.mesh);
      wake.dispose();
    }
    for (const sprite of smoke?.sprites ?? []) {
      level.remove(sprite);
      sprite.material.dispose();
    }
  }

  /** What is written over each: the name, and what they are in. */
  labels(): { text: string; x: number; y: number; z: number }[] {
    return this.onChart().flatMap((p) => {
      const ship = this.mates.get(p.id)?.ship;
      const doing = p.battle ? " - in battle!" : p.place === "map" ? "" : " - hove to";
      return ship ? [{ text: `${p.name}${doing}`, x: ship.x, y: 24, z: ship.z }] : [];
    });
  }

  /** The nearest friend who is down in the waters here, and not on the map as well. */
  near(x: number, z: number): PlayerInfo | null {
    let best: PlayerInfo | null = null;
    let reach = JOIN_DISTANCE;
    for (const p of this.onChart()) {
      if (!/^(sea|deck):/.test(p.place)) continue;
      const away = Math.hypot(p.chart!.x - x, p.chart!.z - z);
      if (away < reach) [best, reach] = [p, away];
    }
    return best;
  }
}
