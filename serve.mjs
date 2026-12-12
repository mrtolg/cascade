// Tiny static server for local preview and for sharing on the venue LAN: node serve.mjs [port]
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { networkInterfaces } from "node:os";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = +(process.argv[2] || 8080);
const ROOT_FILES = new Set(["index.html", "devices.html", "manifest.webmanifest", "sw.js"]);
const APP_DIRS = new Set(["css", "js", "comms", "icons"]);
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

http.createServer(async (req, res) => {
  let path;
  try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); }
  catch { res.writeHead(400); return res.end("bad request"); }
  if (path.endsWith("/")) path += "index.html";
  const file = normalize(join(root, path));
  if (!file.startsWith(normalize(root))) { res.writeHead(403); return res.end(); }
  // Allow list, checked on the resolved file path (so "\\", "%5C" and upper/lower case can't
  // get round it): only the app's own pages and folders, and never a dot-file or dot-folder.
  const parts = relative(root, file).split(sep).map(p => p.toLowerCase());
  const allowed = parts.length === 1 ? ROOT_FILES.has(parts[0]) : APP_DIRS.has(parts[0]);
  if (!allowed || parts.some(p => p.startsWith(".") || p === "")) { res.writeHead(404); return res.end("not found"); }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(port, () => {
  console.log(`CASCADE on http://localhost:${port}`);
  // Addresses other devices on the same Wi-Fi can open.
  for (const list of Object.values(networkInterfaces()))
    for (const a of list || []) if (a.family === "IPv4" && !a.internal) console.log(`  on this network: http://${a.address}:${port}`);
});
