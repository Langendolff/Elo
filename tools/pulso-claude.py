#!/usr/bin/env python3
"""Forwards Claude Code events and plan usage to the Pulso bridge on the phone.

Used from Claude Code settings:
  hooks (Stop, Notification):        pulso-claude.py hook
  hook PermissionRequest:            pulso-claude.py permission
  hook PreToolUse (AskUserQuestion): pulso-claude.py question
  statusLine:                        pulso-claude.py statusline

permission/question only wait for the band when "Responder pela pulseira" is
on in the band app; otherwise they return at once and Claude Code asks on the PC.

Reads the JSON Claude Code passes on stdin. Never fails loudly: if the phone
is unreachable the hook just exits 0 (and the status line still prints).

Config: ~/.config/pulso/config.json
  {"urls": ["http://<tailscale-ip>:8766", "http://<lan-ip>:8766"], "token": "...", "wait_seconds": 300}
  ("url" with a single address also works.) The first address that answers is used.
"""
import json
import os
import re
import sys
import time
import urllib.request

CONFIG = os.path.expanduser("~/.config/pulso/config.json")
STATE = os.path.expanduser("~/.cache/pulso/usage-sent.json")
URL_CACHE = os.path.expanduser("~/.cache/pulso/url.json")
USAGE_RESEND_SECONDS = 120


def load_config():
    try:
        with open(CONFIG) as f:
            cfg = json.load(f)
    except (OSError, ValueError):
        return None
    urls = cfg.get("urls") or ([cfg["url"]] if cfg.get("url") else [])
    if not urls or not cfg.get("token"):
        return None
    cfg["urls"] = [u.rstrip("/") for u in urls]
    return cfg


def request(cfg, url, path, payload=None, timeout=4):
    req = urllib.request.Request(
        url + path,
        data=None if payload is None else json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "X-Pulso-Token": cfg["token"]},
        method="GET" if payload is None else "POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


def base_url(cfg):
    """First address that answers /claude/ping (remembered for a minute)."""
    try:
        with open(URL_CACHE) as f:
            c = json.load(f)
        if c.get("url") in cfg["urls"] and time.time() - c.get("at", 0) < 60:
            return c["url"]
    except (OSError, ValueError):
        pass
    for url in cfg["urls"]:
        try:
            request(cfg, url, "/claude/ping", timeout=1.5)
        except Exception:
            continue
        os.makedirs(os.path.dirname(URL_CACHE), exist_ok=True)
        with open(URL_CACHE, "w") as f:
            json.dump({"url": url, "at": time.time()}, f)
        return url
    raise OSError("phone unreachable")


def post(cfg, path, payload, timeout):
    return request(cfg, base_url(cfg), path, payload, timeout)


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


# ---------------------------------------------------------------- answering from the band

def summarize(tool, inp):
    if tool == "Bash":
        return inp.get("command", "")
    if tool in ("Edit", "Write", "MultiEdit", "NotebookEdit", "Read"):
        return inp.get("file_path") or inp.get("notebook_path") or ""
    if tool == "WebFetch":
        return inp.get("url", "")
    if tool == "WebSearch":
        return inp.get("query", "")
    return json.dumps(inp, ensure_ascii=False)[:600]


def ask_band(cfg, payload):
    """Returns the band's answer string, or None to let Claude Code ask on the PC."""
    url = base_url(cfg)
    res = request(cfg, url, "/claude/ask", payload)
    if not res.get("wait"):
        return None
    ask_id = res["id"]
    deadline = time.time() + float(cfg.get("wait_seconds", 300))
    try:
        while time.time() < deadline:
            time.sleep(1)
            try:
                st = request(cfg, url, "/claude/answer?id=%d" % ask_id, timeout=4)
            except Exception:
                continue  # brief network hiccup: keep waiting
            if st.get("state") == "answered":
                return None if st.get("answer") == "pc" else st.get("answer")
            if st.get("state") != "pending":
                return None
        return None
    finally:
        try:
            request(cfg, url, "/claude/cancel?id=%d" % ask_id, {}, timeout=2)
        except Exception:
            pass


def emit(obj):
    print(json.dumps(obj))
    sys.stdout.flush()


def permission(data, cfg):
    tool = data.get("tool_name") or ""
    if tool in ("AskUserQuestion", "ExitPlanMode"):
        return  # handled by the question hook / need the PC
    inp = data.get("tool_input") or {}
    answer = ask_band(cfg, {
        "type": "permission", "tool": tool, "summary": summarize(tool, inp)[:1500],
        "project": os.path.basename(data.get("cwd") or ""),
    })
    if answer == "allow":
        emit({"hookSpecificOutput": {"hookEventName": "PermissionRequest",
                                     "decision": {"behavior": "allow"}}})
    elif answer == "deny":
        emit({"hookSpecificOutput": {"hookEventName": "PermissionRequest",
                                     "decision": {"behavior": "deny",
                                                  "message": "Negado pela pulseira."}}})


def question(data, cfg):
    inp = data.get("tool_input") or {}
    qs = inp.get("questions") or []
    if not qs:
        return
    answer = ask_band(cfg, {
        "type": "question", "project": os.path.basename(data.get("cwd") or ""),
        "questions": [{
            "question": q.get("question", ""), "header": q.get("header", ""),
            "multiSelect": bool(q.get("multiSelect")),
            "options": [o.get("label", "") for o in q.get("options") or []],
        } for q in qs],
    })
    if not answer:
        return
    try:
        answers = json.loads(answer)
    except ValueError:
        return
    emit({"hookSpecificOutput": {
        "hookEventName": "PreToolUse", "permissionDecision": "allow",
        "updatedInput": dict(inp, answers=answers),
    }})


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
        elif mode == "permission" and cfg:
            permission(data, cfg)
        elif mode == "question" and cfg:
            question(data, cfg)
        elif mode == "statusline":
            statusline(data, cfg)
    except Exception:
        pass  # never break Claude Code because the phone is unreachable
    return 0


if __name__ == "__main__":
    sys.exit(main())
