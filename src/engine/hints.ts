/**
 * Quest guidance of the patch (tools/gen_hints.py and quest_hints.c): the newest logbook entry in a line, and the place
 * it speaks of. The patch wrote a table of it all beforehand; here it is read from the game's own text as it is needed.
 */

/** Places by the names the logbook has for them, the first winning when several match, and the id their buildings begin with. */
const PLACES: [string, string][] = [
  ["Falaise de Fleur", "Falaise_de_fleur"], ["Quebradas Costillas", "Pirate_Fort"], ["Isla Muelle", "Muelle"], ["Muelle", "Muelle"],
  ["Khael Roa", "KhaelRoa"], ["Conceicao", "Conceicao"], ["Douwesen", "Douwesen"], ["Greenford", "Greenford"], ["Oxbay", "Oxbay"], ["Redmond", "Redmond"],
];
const TOWN: Record<string, string> = { Falaise_de_fleur: "Falaise_de_fleur_port_01", Pirate_Fort: "Pirate_Fort" };
const BUILDINGS: [string, RegExp][] = [
  ["tavern", /\btavern/i], ["shipyard", /\bshipyard/i], ["store", /\b(store|shop)\b/i], ["townhall", /\b(governor|residence|townhall)/i],
  ["church", /\b(church|priest|padre)/i], ["UsurerHouse", /\b(usurer|moneylender)/i],
];

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** The last sentence that is neither a scrap nor a story: what is to be done stands at the end of an entry. */
export function nextStep(text: string): string {
  const parts = tidy(text).split(/(?<=[.!?])\s+/).filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  return [...parts].reverse().find((p) => p.length >= 15 && p.length <= 150) ?? (last.length > 150 ? `${last.slice(0, 147)}...` : last);
}

/**
 * The location an entry sends the player to, or "*tavern" for the nearest one of its kind where no town is named.
 * `known` gives a location's id as the scripts spell it, and nothing for one there is not.
 */
export function destination(title: string, text: string, known: (id: string) => string | undefined): string {
  const step = nextStep(text);
  for (const said of [step, title, text]) {
    let place = "";
    let at = -1;
    for (const [name, id] of PLACES) {
      const i = said.lastIndexOf(name);
      if (i > at) [place, at] = [id, i];
    }
    if (!place) continue;
    for (const [building, word] of BUILDINGS) {
      const id = word.test(said) && known(`${place}_${building}`);
      if (id) return id;
    }
    const town = known(TOWN[place] ?? `${place}_port`);
    if (town) return town;
  }
  for (const said of [step, title]) {
    const building = BUILDINGS.find(([, word]) => word.test(said));
    if (building) return `*${building[0]}`;
  }
  return "";
}

/** QH_IsDest. */
export function isDestination(to: string, id: string): boolean {
  return to.startsWith("*") ? id.toLowerCase().includes(to.slice(1).toLowerCase()) : id.toLowerCase() === to.toLowerCase();
}

/** QH_Bearing: where a point lies for someone looking along `yaw`. */
export function bearing(dx: number, dz: number, yaw: number): string {
  const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
  const a = Math.atan2(dx * cos - dz * sin, dx * sin + dz * cos);
  const side = a < 0 ? "left" : "right";
  const off = Math.abs(a);
  return off < 0.4 ? "ahead" : off < 1.2 ? `ahead ${side}` : off < 2 ? side : off < 2.75 ? `behind ${side}` : "behind";
}
