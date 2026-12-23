#!/usr/bin/env python3
"""Forwards Claude Code events and plan usage to the Pulso bridge on the phone.

Used from Claude Code settings:
  hooks (Stop, Notification):  pulso-claude.py hook
  statusLine:                   pulso-claude.py statusline

Reads the JSON Claude Code passes on stdin. Never fails loudly: if the phone
is unreachable the hook just exits 0 (and the status line still prints).

Config: ~/.config/pulso/config.json  {"url": "http://<phone-ip>:8766", "token": "..."}
"""
import json
import os
import re
import sys
import time
import urllib.request

CONFIG = os.path.expanduser("~/.config/pulso/config.json")
STATE = os.path.expanduser("~/.cache/pulso/usage-sent.json")
USAGE_RESEND_SECONDS = 120


def load_config():
    try:
        with open(CONFIG) as f:
            cfg = json.load(f)
        return cfg if cfg.get("url") and cfg.get("token") else None
    except (OSError, ValueError):
        return None


def post(cfg, path, payload, timeout):
    req = urllib.request.Request(
        cfg["url"].rstrip("/") + path,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "X-Pulso-Token": cfg["token"]},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status


def plain(text):
    """Markdown -> short plain text that reads well on a 194 px screen."""
    text = re.sub(r"```.*?```", " [código] ", text, flags=re.S)
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = re.sub(r"\*\*|__|^#+\s*|^\s*[-*]\s+", "", text, flags=re.M)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


# ---------------------------------------------------------------- hooks

NOTIFICATION_KINDS = {"permission_prompt": "permission", "idle_prompt": "idle"}


def hook(data, cfg):
    event = data.get("hook_event_name")
    project = os.path.basename(data.get("cwd") or "") or ""
    if event == "Stop":
        payload = {"kind": "stop", "project": project,
                   "text": plain(data.get("last_assistant_message") or "")[:4000]}
    elif event == "Notification":
        ntype = data.get("notification_type") or ""
        payload = {"kind": NOTIFICATION_KINDS.get(ntype, "notification"), "project": project,
                   "title": data.get("title") or "", "text": data.get("message") or ""}
    else:
        return
    post(cfg, "/claude/event", payload, timeout=4)


# ---------------------------------------------------------------- statusline

def fmt_reset(epoch):
    if not epoch:
        return ""
    t = time.localtime(epoch)
    same_day = time.strftime("%Y%m%d", t) == time.strftime("%Y%m%d")
    return time.strftime("%H:%M" if same_day else "%d/%m %H:%M", t)


def maybe_send_usage(cfg, limits, model):
    """Send rate limits when they changed or every couple of minutes."""
    payload = {"five_hour": limits.get("five_hour"), "seven_day": limits.get("seven_day"), "model": model}
    key = json.dumps(payload, sort_keys=True)
    try:
        with open(STATE) as f:
            last = json.load(f)
    except (OSError, ValueError):
        last = {}
    if last.get("key") == key and time.time() - last.get("at", 0) < USAGE_RESEND_SECONDS:
        return
    try:
        post(cfg, "/claude/usage", payload, timeout=1.5)
        os.makedirs(os.path.dirname(STATE), exist_ok=True)
        with open(STATE, "w") as f:
            json.dump({"key": key, "at": time.time()}, f)
    except Exception:
        pass  # phone away from home Wi-Fi, bridge stopped...


def statusline(data, cfg):
    model = (data.get("model") or {}).get("display_name") or ""
    project = os.path.basename((data.get("workspace") or {}).get("current_dir") or data.get("cwd") or "")
    limits = data.get("rate_limits") or {}
    parts = [p for p in (model, project) if p]
    five, week = limits.get("five_hour"), limits.get("seven_day")
    if five:
        parts.append("5h %d%% (até %s)" % (round(five.get("used_percentage", 0)), fmt_reset(five.get("resets_at"))))
    if week:
        parts.append("semana %d%%" % round(week.get("used_percentage", 0)))
    print(" · ".join(parts))
    sys.stdout.flush()
    if cfg and (five or week):
        maybe_send_usage(cfg, limits, model)


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        data = json.load(sys.stdin)
    except ValueError:
        data = {}
    cfg = load_config()
    try:
        if mode == "hook" and cfg:
            hook(data, cfg)
        elif mode == "statusline":
            statusline(data, cfg)
    except Exception:
        pass  # never break Claude Code because the phone is unreachable
    return 0


if __name__ == "__main__":
    sys.exit(main())
