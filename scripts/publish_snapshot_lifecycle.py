"""Carry existing public schedule cards into the persisted version feed."""

import datetime as dt
import json
import re

from advance_versions import ROOT, timestamp, valid_version

TAIPEI = dt.timezone(dt.timedelta(hours=8))
FEED_IDS = {"starrail": "hsr"}
PRELAUNCH = {"公測前", "未開服", "待官方公布"}


def taipei_time(value):
    instant = timestamp(value)
    if instant:
        return instant.astimezone(TAIPEI).isoformat()
    if isinstance(value, str) and re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?", value):
        return dt.datetime.fromisoformat(value).replace(tzinfo=TAIPEI).isoformat()
    return None


def public_phases(phases, source, artwork):
    result = []
    for phase in phases:
        characters = phase.get("characters") or phase.get("five_star")
        if not characters:
            continue
        if isinstance(characters, list):
            characters = "、".join(characters)
        row = {**phase, **artwork.get(characters, {}), "characters": characters,
               "source": phase.get("source") or source}
        for field in ("start", "end"):
            raw = row.get(field)
            row[field] = taipei_time(raw)
            if raw and not row[field]:
                row[field + "_note"] = raw
        result.append(row)
    return result


def phase_identity(phase):
    start = phase.get("start") or phase.get("start_note") or ""
    return (phase.get("characters") or phase.get("five_star"), start[:10])


def archive_legacy(old, row, end, artwork):
    display_start = row.get("current_version_start") or old.get("version_start") or ""
    date = re.match(r"\d{4}-\d\d-\d\d", display_start)
    version = row.get("current") or row["for_version"]
    if not date or version in PRELAUNCH:
        return None
    start = taipei_time(display_start) or date[0] + "T00:00:00+08:00"
    if timestamp(start) >= timestamp(end):
        return None
    source = row.get("source") or old.get("source")
    prior = [] if row.get("replace_phases") else old.get("phases", [])
    phases = {phase_identity(p): p for p in public_phases(
        [*prior, *row.get("phases", []), *row.get("special_banners", old.get("special_banners", []))],
        source, {},
    )}
    for phase in phases.values():
        name = phase["characters"]
        fallback = artwork.get(name) if isinstance(name, str) else None
        if fallback and not phase.get("banner_image"):
            phase["banner_image"] = fallback
    return {"version": version, "start": start, "start_display": display_start,
            "end": end, "verified": True, "source": source, "phases": list(phases.values())}


def bridge_snapshot(doc, snapshot, seed, now, artwork=None):
    artwork = artwork or {}
    games = {game["id"]: dict(game) for game in doc["games"]}
    history = {(entry["game"], entry["version"]): entry for entry in doc.get("history", [])}
    for game_id, row in snapshot["games"].items():
        old = seed.get(game_id, {})
        feed_id = FEED_IDS.get(game_id, game_id)
        game = games.get(feed_id, {"id": feed_id})
        current = game.get("current_version") or {}
        base_version = row.get("for_version")
        if base_version not in (old.get("current"), current.get("version")):
            continue
        is_legacy = old.get("current") == base_version
        upcoming = game.get("next_version") or {}
        next_name = row.get("next")
        exact = timestamp(row.get("next_version_start"))
        observed = timestamp(row.get("next_version_confirmed_open_at"))
        evidence = row.get("next_version_source") if exact else row.get("next_version_open_source")
        start = exact or (observed if observed and observed <= now else None)
        if (start and next_name and next_name not in PRELAUNCH
                and next_name != current.get("version") and (feed_id, next_name) not in history
                and (not valid_version(current) or start > timestamp(current["start"]))
                and not valid_version(upcoming)):
            candidate = {"version": next_name, "start": start.isoformat(),
                         "end": row.get("next_version_end"), "verified": True, "source": evidence,
                         "phases": public_phases(row.get("next_phases", []), evidence, row.get("phase_art", {}))}
            if not exact:
                candidate["start_display"] = start.astimezone(TAIPEI).strftime("%Y-%m-%d（官方確認已開放）")
            if valid_version(candidate):
                game["next_version"] = upcoming = candidate
        old_version = row.get("current") or row["for_version"]
        if is_legacy and (not valid_version(current) or current.get("version") != old_version):
            end = taipei_time(row.get("current_version_end"))
            if not end and valid_version(upcoming) and timestamp(upcoming["start"]) <= now:
                end = upcoming["start"]
            key = (feed_id, old_version)
            if end and timestamp(end) <= now and key not in history:
                archived = archive_legacy(old, row, end, artwork.get(game_id, {}))
                if valid_version(archived):
                    history[key] = {"game": feed_id, **archived}
                    if not valid_version(current):
                        game["current_version"] = None
        if len(game) > 1:
            games[feed_id] = game
    return {**doc, "games": list(games.values()), "history": list(history.values())}


def import_public_snapshot(doc, now):
    snapshot = json.loads((ROOT / "data/site-snapshot.json").read_text(encoding="utf-8"))
    page = (ROOT / "index.html").read_text(encoding="utf-8")
    seed, _ = json.JSONDecoder().raw_decode(page.split("const seed=", 1)[1].lstrip())
    artwork = json.loads((ROOT / "data/character-art.json").read_text(encoding="utf-8"))
    return bridge_snapshot(doc, snapshot, {game["id"]: game for game in seed}, now, artwork)
