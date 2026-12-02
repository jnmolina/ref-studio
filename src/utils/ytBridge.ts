import { isStaticHost } from './clientSearch';

const CANDIDATE_BRIDGE_BASES = [
  'http://127.0.0.1:8787',
  'http://127.0.0.1:3456',
  'http://127.0.0.1:3001',
  'http://127.0.0.1:3002',
];

export interface BridgeStatus {
  online: boolean;
  baseUrl: string;
  version?: string | null;
}

/**
 * Checks whether the local YouTube download bridge is available
 * (either same-origin server/desktop app, or localhost refstudio_bridge.py from GitHub Pages).
 */
export async function detectYtBridge(): Promise<BridgeStatus> {
  if (!isStaticHost()) {
    try {
      const res = await fetch('/api/yt-status');
      if (res.ok) {
        const data = await res.json();
        if (data?.ok) {
          return { online: true, baseUrl: '', version: data.version || null };
        }
      }
    } catch {
      // fall through
    }
  }

  for (const base of CANDIDATE_BRIDGE_BASES) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const res = await fetch(`${base}/api/yt-status`, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data?.ok) {
          return { online: true, baseUrl: base, version: data.version || null };
        }
      }
    } catch {
      // try next port
    }
  }

  return { online: false, baseUrl: '' };
}

export async function downloadYoutubeViaBridge(
  baseUrl: string,
  payload: { url: string; start?: string; end?: string }
): Promise<{ fileUrl: string; filename: string; sectionApplied?: boolean }> {
  const res = await fetch(`${baseUrl}/api/yt-download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'YouTube download failed.');
  }
  const fileUrl = data.fileUrl.startsWith('http') ? data.fileUrl : `${baseUrl}${data.fileUrl}`;
  return {
    fileUrl,
    filename: data.filename || 'youtube_clip.mp4',
    sectionApplied: Boolean(data.sectionApplied),
  };
}

/**
 * Downloads the standalone local Python bridge script (`refstudio_bridge.py`)
 * so GitHub Pages (https://jnmolina.github.io/ref-studio/) can download YouTube MP4s locally.
 */
export function downloadRefStudioBridgeScript() {
  const py = `#!/usr/bin/env python3
import glob, http.server, json, os, socketserver, subprocess, sys, time

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CLIPS_DIR = os.path.join(BASE_DIR, "refstudio_clips")
os.makedirs(CLIPS_DIR, exist_ok=True)
PORT = 8787

def ensure_yt_dlp():
    try:
        res = subprocess.run(
            [sys.executable, "-m", "yt_dlp", "--version"],
            capture_output=True, text=True, check=True
        )
        return res.stdout.strip()
    except Exception:
        print("Installing yt-dlp...", flush=True)
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-U", "yt-dlp"])
        res = subprocess.run([sys.executable, "-m", "yt_dlp", "--version"], capture_output=True, text=True)
        return res.stdout.strip()

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=BASE_DIR, **kw)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        if self.path == "/api/yt-status" or self.path == "/api/status":
            ver = ensure_yt_dlp()
            self._json(200, {"ok": True, "version": ver})
            return
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/yt-download":
            try:
                length = int(self.headers.get("Content-Length", 0))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                url = str(body.get("url", "")).strip()
                start = str(body.get("start", "")).strip()
                end = str(body.get("end", "")).strip()
                if not url:
                    self._json(400, {"ok": False, "error": "Missing URL"})
                    return

                ensure_yt_dlp()
                import shutil
                has_ffmpeg = shutil.which("ffmpeg") is not None
                stamp = int(time.time())
                out = os.path.join(CLIPS_DIR, f"clip_{stamp}.%(ext)s")
                fmt = "bestvideo[ext=mp4][vcodec^=avc1][height<=720]/bestvideo[ext=mp4][height<=1080]/best[ext=mp4]/bestvideo/best"
                cmd = [
                    sys.executable, "-m", "yt_dlp",
                    "--no-playlist",
                    "-f", fmt,
                    "-o", out,
                ]
                section_applied = False
                if has_ffmpeg and (start or end):
                    cmd += ["--download-sections", f"*{start or '00:00'}-{end or 'inf'}"]
                    section_applied = True
                cmd.append(url)

                print("Downloading:", url, flush=True)
                res = subprocess.run(cmd, capture_output=True, text=True)
                if res.returncode != 0:
                    self._json(500, {"ok": False, "error": (res.stderr or res.stdout)[-600:]})
                    return

                matches = glob.glob(os.path.join(CLIPS_DIR, f"clip_{stamp}.*"))
                if not matches:
                    self._json(500, {"ok": False, "error": "Downloaded file not found"})
                    return
                fn = os.path.basename(matches[0])
                print("Saved locally:", os.path.join(CLIPS_DIR, fn), flush=True)
                self._json(200, {"ok": True, "fileUrl": "/refstudio_clips/" + fn, "filename": fn, "sectionApplied": section_applied})
            except Exception as e:
                self._json(500, {"ok": False, "error": str(e)})
            return
        self.send_response(404)
        self.end_headers()

    def _json(self, code, data):
        payload = json.dumps(data).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

class ReusableServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True

if __name__ == "__main__":
    print(f"RefStudio Local YouTube Bridge running on http://127.0.0.1:{PORT}", flush=True)
    print(f"Downloaded clips are saved to: {CLIPS_DIR}", flush=True)
    print("Keep this window open while using https://jnmolina.github.io/ref-studio/", flush=True)
    with ReusableServer(("127.0.0.1", PORT), Handler) as s:
        s.serve_forever()
`;
  const blob = new Blob([py], { type: 'text/x-python' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'refstudio_bridge.py';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
