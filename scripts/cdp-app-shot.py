"""连到正在运行的 Electron 实例（--remote-debugging-port=9222）截图。

用法: python scripts/cdp-app-shot.py --js-file scripts/scene-p3r-settings.js --out shots/x.png
"""
import argparse
import base64
import json
import os
import sys
import time
import urllib.request
from importlib import util

from PIL import Image
import io

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = util.spec_from_file_location("cdpmod", os.path.join(ROOT, "scripts", "cdp-shot.py"))
cdpmod = util.module_from_spec(spec)
spec.loader.exec_module(cdpmod)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--js-file", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--port", type=int, default=9222)
    ap.add_argument("--wait", type=float, default=1.5)
    ap.add_argument("--size", default="", help="如 1920x1080：覆盖页面视口尺寸后再截图，便于和参考图 1:1 叠")
    args = ap.parse_args()

    tabs = None
    for _ in range(40):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{args.port}/json/list", timeout=2) as r:
                tabs = json.load(r)
            if any(t.get("type") == "page" for t in tabs):
                break
        except Exception:
            pass
        time.sleep(0.5)
    if not tabs:
        raise SystemExit("连不上调试端口，确认实例带 --remote-debugging-port=9222 启动")
    # 桌面歌词也是一个 page target，优先选开发主窗口，避免截到歌词浮窗
    pages = [t for t in tabs if t.get("type") == "page"]
    page = next((t for t in pages if "localhost:5273" in (t.get("url") or "")), pages[0])
    ws = cdpmod.WS(page["webSocketDebuggerUrl"])
    ws.call("Page.enable")
    ws.call("Runtime.enable")
    if args.size:
        w, h = [int(v) for v in args.size.lower().split("x")]
        ws.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": False})
        time.sleep(0.8)
    else:
        # 之前用过 --size 的话覆盖会留着，这里清掉，回到窗口真实尺寸
        try:
            ws.call("Emulation.clearDeviceMetricsOverride")
        except Exception:
            pass

    script = open(args.js_file, encoding="utf-8").read()
    res = ws.call("Runtime.evaluate", {"expression": script, "awaitPromise": True, "returnByValue": True, "userGesture": True})
    if res.get("exceptionDetails"):
        print("JS EXCEPTION:", json.dumps(res["exceptionDetails"], ensure_ascii=False)[:1500])
    elif "result" in res:
        print("JS RESULT:", str(res["result"].get("value"))[:2500])
    time.sleep(args.wait)
    shot = ws.call("Page.captureScreenshot", {"format": "png"})
    data = base64.b64decode(shot["data"])
    with open(args.out, "wb") as f:
        f.write(data)
    img = Image.open(io.BytesIO(data))
    print("saved", args.out, img.size, len(data), "bytes")


if __name__ == "__main__":
    main()
