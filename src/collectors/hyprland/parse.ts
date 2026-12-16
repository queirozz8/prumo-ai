export type HyprEvent =
  | { type: "activewindow"; appClass: string; title: string }
  | { type: "activewindowv2"; address: string }
  | { type: "windowtitlev2"; address: string; title: string }
  | { type: "openwindow"; address: string; appClass: string; title: string }
  | { type: "closewindow"; address: string }
  | { type: "workspace"; name: string };

// O IPC manda endereços sem "0x"; o hyprctl manda com.
export const normalizeAddress = (address: string): string => address.replace(/^0x/, "");

// Só as primeiras vírgulas separam campos: o título, sempre o último, pode conter vírgulas.
function fields(payload: string, count: number): string[] {
  const out: string[] = [];
  let rest = payload;
  while (out.length < count - 1) {
    const comma = rest.indexOf(",");
    if (comma < 0) break;
    out.push(rest.slice(0, comma));
    rest = rest.slice(comma + 1);
  }
  out.push(rest);
  return out;
}

export function parseEvent(line: string): HyprEvent | null {
  const separator = line.indexOf(">>");
  if (separator < 0) return null;
  const name = line.slice(0, separator);
  const payload = line.slice(separator + 2);
  switch (name) {
    case "activewindow": {
      const [appClass = "", title = ""] = fields(payload, 2);
      return { type: "activewindow", appClass, title };
    }
    case "activewindowv2":
      return { type: "activewindowv2", address: normalizeAddress(payload.replace(/^,$/, "")) };
    case "windowtitlev2": {
      const [address = "", title = ""] = fields(payload, 2);
      return { type: "windowtitlev2", address: normalizeAddress(address), title };
    }
    case "openwindow": {
      const [address = "", , appClass = "", title = ""] = fields(payload, 4);
      return { type: "openwindow", address: normalizeAddress(address), appClass, title };
    }
    case "closewindow":
      return { type: "closewindow", address: normalizeAddress(payload) };
    case "workspacev2": {
      const [, workspace = ""] = fields(payload, 2);
      return { type: "workspace", name: workspace };
    }
    default:
      return null;
  }
}
