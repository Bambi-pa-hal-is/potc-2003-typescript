/** RESOURCE/INI/TEXTS/<language>/common.ini: the table behind XI_ConvertString. */
export function parseStrings(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*string\s*=\s*([^,]+),\s*"(.*)"/i.exec(line);
    if (m) out.set(m[1].trim().toLowerCase(), m[2]);
  }
  return out;
}

/** The model to FaceId switch in characters_init.c. */
export function parseFaces(script: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of script.matchAll(/case\s+"([^"]+)"\s*:\s*rCharacter\.FaceId\s*=\s*(\d+)/gi)) {
    out.set(m[1].toLowerCase(), Number(m[2]));
  }
  return out;
}
