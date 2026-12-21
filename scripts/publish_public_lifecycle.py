"""Persist public banner expiry and version handoffs without inventing opening times."""

from datetime import datetime
import json
import re
import unicodedata

from advance_versions import timestamp, valid_version
from publish_snapshot_lifecycle import FEED_IDS, PRELAUNCH, TAIPEI


ACTIVE_FROM = datetime.fromisoformat("2026-12-03T11:18:33+08:00")
PENDING = "待官方公布"
DATE = re.compile(r"20\d\d-\d\d-\d\d")
LOCAL = re.compile(r"(20\d\d-\d\d-\d\d)[ T](\d\d:\d\d)(?::(\d\d))?")
MAINTENANCE = re.compile(
    r"(?<!\d)(\d{1,2})[/-](\d{1,2})\s+(\d{1,2}:\d{2})\s*[–—～~至-]\s*(\d{1,2}:\d{2})"
)
POOL_KINDS = (
    ("step-up", r"step\s*up"),
    ("free", r"免費|登入領取|贈送"),
    ("costume", r"時裝抽取|服裝抽取|造型幸運|尊爵不凡"),
    ("selection", r"自選|篩選|集錄"),
    ("equipment", r"武器活動|武器池|音擎池|音擎頻道|裝備池|軍備提升|靈子池|羈點觀測"),
)
NEXT_FIELDS = (
    "next", "date", "status", "next_phases", "next_version_start", "next_version_source",
    "next_version_end", "next_version_confirmed_open_at", "next_version_confirmed_open_date", "next_version_open_source",
    "next_version_maintenance_start", "next_version_maintenance_end",
    "next_version_maintenance_source", "preview_date", "preview_url", "preview_source",
)
CURRENT_FIELDS = ("current", "version_start", "version_end", "source", "source_status",
                  "phases", "special_banners")


def day(value):
    match = DATE.search(str(value or ""))
    return match[0] if match else ""


def local_time(value, *, cutoff=False):
    """Match public countdowns: an undated clock is never an opening."""
    exact = timestamp(value)
    if exact:
        return exact.astimezone(TAIPEI)
    match = LOCAL.search(str(value or ""))
    if match:
        date, clock, seconds = match.groups()
        parsed = timestamp(f"{date}T{clock}:{seconds or ('59' if cutoff else '00')}+08:00")
        return parsed.astimezone(TAIPEI) if parsed else None
    if cutoff and DATE.fullmatch(str(value or "")):
        parsed = timestamp(f"{value}T23:59:59+08:00")
        return parsed.astimezone(TAIPEI) if parsed else None
    return None


def normalize(name):
    return re.sub(r"[\s·・•･‧]", "", unicodedata.normalize("NFKC", name).casefold())


def phase_name(phase):
    names = phase.get("characters") or phase.get("five_star") or ""
    return "、".join(names) if isinstance(names, list) else names


def phase_key(phase):
    names = phase_name(phase)
    label = phase.get("label") or phase.get("phase") or ""
    kind = phase.get("pool_type") or next(
        (name for name, pattern in POOL_KINDS if re.search(pattern, label, re.I)), "recruitment")
    kind = kind.replace("_", "-")
    start = phase.get("start") or phase.get("start_date") or phase.get("start_note")
    exact = local_time(start)
    when = exact.astimezone(TAIPEI).date().isoformat() if exact else day(start)
    region = normalize(str(phase.get("server") or phase.get("region") or ""))
    return tuple(sorted(map(normalize, names.split("、")))), kind, when, region


def same_pool(left, right):
    a, b = phase_key(left), phase_key(right)
    if a[:3] != b[:3] or (a[3] and b[3] and a[3] != b[3]):
        return False
    if not a[2]:
        # A preview can carry an undated pool through promotion and replay.
        # Match only when its published phase and announcement agree.
        left_label = left.get("label") or left.get("phase")
        right_label = right.get("label") or right.get("phase")
        return bool(left_label and right_label and normalize(left_label) == normalize(right_label)
                    and left.get("source") and left.get("source") == right.get("source")
                    and left.get("origin_version") == right.get("origin_version"))
    left_start = local_time(left.get("start") or left.get("start_date"))
    right_start = local_time(right.get("start") or right.get("start_date"))
    return not (left_start and right_start
                and left_start.replace(second=0, microsecond=0) != right_start.replace(second=0, microsecond=0))


def is_banner_entry(pool):
    label = pool.get("label") or pool.get("phase") or pool.get("banner_name") or ""
    return not re.search(r"免費信件|信件補償|修復補償|維護補償|登入獎勵|簽到獎勵|免費特別造型|自選(?:角色|服裝|搭檔|動機|武器|道具)(?:券|箱|道具)|抽卡資源|抽卡券(?:贈送|發放)", label)


def combine_phases(*groups):
    result = []
    for group in groups:
        for raw in group or ():
            if not is_banner_entry(raw) or not phase_name(raw):
                continue
            new = {**raw, "characters": phase_name(raw)}
            pos = next((i for i, p in enumerate(result) if same_pool(p, new)), None)
            if pos is None:
                result.append(new)
            else:
                previous = result[pos]
                if previous.get("time_unverified") is False and new.get("time_unverified") is True:
                    # A verified regional announcement supersedes its earlier placeholder.
                    for key in ("label", "start", "start_note", "end", "end_note", "source", "status", "time_unverified"):
                        new.pop(key, None)
                fields = {k: v for k, v in new.items() if v not in (None, "")}
                for key in ("start", "end"):
                    if local_time(previous.get(key)) and not local_time(new.get(key)):
                        fields.pop(key, None)
                previous.update(fields)
    return result


def maintenance_window(row):
    start = local_time(row.get("next_version_maintenance_start"))
    end = local_time(row.get("next_version_maintenance_end"))
    if start:
        return start, end if end and end > start else None
    date = day(row.get("date"))
    status = str(row.get("status") or "")
    window = MAINTENANCE.search(status)
    if not date or "維護" not in status or "時間待" in status or not window:
        return None, None
    if tuple(map(int, window.groups()[:2])) != tuple(map(int, date.split("-")[1:])):
        return None, None
    start, end = (local_time(f"{date} {clock.zfill(5)}") for clock in window.groups()[2:])
    return (start, end) if start and end and start < end else (None, None)


def next_gate(view):
    status = str(view.get("status") or "")
    start, _ = maintenance_window(view)
    if re.search(r"版本.{0,8}取消|^已取消|延期.{0,8}(?:待|另行)|延後.{0,8}(?:待|另行)", status):
        return None, None
    if re.search(r"維護.{0,8}取消|取消.{0,8}維護", status):
        start = None
    elif re.search(r"延期|延後", status) and not local_time(view.get("next_version_maintenance_start")):
        return None, None
    if start:
        return start, "改版維護開始"
    exact = local_time(view.get("next_version_start"))
    if exact:
        return exact, "官方版本時程"
    confirmation = timestamp(view.get("next_version_confirmed_open_at"))
    if confirmation:
        return confirmation, "官方確認已開放"
    candidates = []
    pools = [p for p in view.get("next_phases", [])
             if not p.get("time_unverified") and phase_key(p)[1] != "free"]
    first_day = day(view.get("date"))
    starts = [p.get("start") or p.get("start_note") or "" for p in pools]
    scheduled_days = [day(raw) or (first_day if re.search(r"維護(?:結束|完成)?後", raw) else "")
                      for raw in starts]
    if not any(scheduled_days):
        return None, None
    first = min(d for d in scheduled_days if d)
    for raw, date in zip(starts, scheduled_days):
        if date != first:
            continue
        when = local_time(raw)
        if when:
            candidates.append((when, "依首批卡池時程切換"))
    return min(candidates) if candidates else (None, None)


def overlay(view, row):
    """Merge editorial fields using the same version boundary as the public page."""
    row = row or {}
    if view.get("current") not in (row.get("for_version"), row.get("current")):
        return
    patch = {key: row[key] for key in (*CURRENT_FIELDS, *NEXT_FIELDS) if key in row}
    for key in ("phases", "special_banners"):
        if key in patch:
            if key == "special_banners" or row.get("replace_phases") or not patch[key]:
                patch[key] = combine_phases(patch[key])
            else:
                patch[key] = combine_phases(view.get(key), patch[key])
    view.update(patch)
    if row.get("current_version_end"):
        view["version_end"] = row["current_version_end"]


def formatted_phase(p, row, artwork, fallback_source):
    name = phase_name(p)
    art = row.get("phase_art", {}).get(name, {})
    result = {**p, **{k: v for k, v in art.items() if v}}
    result["label"] = result.get("label") or result.get("phase") or "限定卡池"
    for time_field in ("start", "end"):
        result[time_field] = result.get(time_field) or result.get(time_field + "_note") or result.get(time_field + "_date")
    if isinstance(result.get("weapons"), list):
        result["weapons"] = "、".join(result["weapons"])
    result["source"] = result.get("source") or fallback_source
    if not result.get("banner_image"):
        fallback = artwork.get(name)
        if isinstance(fallback, str):
            result["banner_image"] = fallback
    return result


def structured_next(view, upcoming):
    preview = upcoming.get("preview") or {}
    same_version = view.get("next") == upcoming["version"]
    status = view.get("status") if same_version else "官方已公布"
    if not same_version:
        for field in NEXT_FIELDS:
            if field != "next_phases":
                view.pop(field, None)
    view.update(next=upcoming["version"], date=day(upcoming["start"]), status=status,
                next_version_start=upcoming["start"], next_version_end=upcoming.get("end"),
                next_version_source=upcoming["source"],
                next_phases=combine_phases(view.get("next_phases"), upcoming.get("phases")))
    if "官方確認已開放" in (upcoming.get("start_display") or ""):
        view.update(next_version_start=None, next_version_confirmed_open_at=upcoming["start"],
                    next_version_open_source=upcoming["source"])
    if preview:
        view.update(preview_date=preview.get("start"), preview_url=preview.get("url"),
                    preview_source=preview.get("source"))


def archive_phase(history, game_id, view, phase, end):
    version = phase.get("origin_version") or view["current"]
    key = game_id, version
    start = phase.get("start") or phase.get("start_note")
    version_start = phase.get("origin_version_start") or view.get("version_start") or (view.get("version_handoff") or {}).get("start") or start
    source = phase.get("origin_version_source") or phase.get("source") or view.get("source")
    previous = history.get(key, {})
    row = {**phase, "start": start, "end": end.astimezone(TAIPEI).isoformat()}
    phases = combine_phases(previous.get("phases"), [row])
    history[key] = {
        **previous, "game": game_id, "version": version,
        "date": previous.get("date") or day(version_start) or day(start) or day(row["end"]),
        "start_display": previous.get("start_display") or version_start,
        "source": previous.get("source") or source, "phases": phases,
        "partial_lifecycle": True,
    }


def remove_covered_group(pool, all_pools):
    names, kind, _, _ = phase_key(pool)
    if len(names) < 2 or pool.get("weapons") or pool.get("banner_image") or kind != "recruitment":
        return False
    end = cutoff_minute(pool)
    if not end:
        return False
    for name in names:
        if not any(same_pool({**pool, "characters": name}, other)
                   and end == cutoff_minute(other)
                   and other.get("weapons") and other.get("banner_image")
                   for other in all_pools):
            return False
    return True


def cutoff_minute(pool):
    raw = pool.get("end") or pool.get("end_note")
    when = local_time(raw, cutoff=True)
    return when.replace(second=0, microsecond=0) if when else None


def process_pools(view, row, game_id, history, now, artwork):
    all_pools = [*view.get("phases", []), *view.get("special_banners", [])]
    for lane in ("phases", "special_banners"):
        retained = []
        for raw in view.get(lane) or []:
            if remove_covered_group(raw, all_pools):
                continue
            p = formatted_phase(raw, row, artwork, view.get("source"))
            end = local_time(p.get("end") or p.get("end_note"), cutoff=True)
            origin = p.get("origin_version") or view.get("current")
            archived = history.get((game_id, origin), {})
            if archived.get("partial_lifecycle") and (not end or end <= now):
                previous = next((record for record in archived["phases"] if same_pool(record, p)), None)
                end = end or (local_time(previous.get("end"), cutoff=True) if previous else None)
            if not p.get("time_unverified") and end and end <= now:
                archive_phase(history, game_id, view, p, end)
            else:
                retained.append(p)
        view[lane] = retained


def apply_maintenance_handoff(view, row, now):
    start, end = maintenance_window(row)
    if not start or now < start:
        return
    confirmed = timestamp(row.get("next_version_confirmed_open_at"))
    observed_date = row.get("next_version_confirmed_open_date") or ""
    open_source = row.get("next_version_open_source")
    # An official notice may be edited in place without a publication clock.
    # A verified calendar date updates the label but supplies no opening instant.
    confirmation_date = None
    if confirmed and confirmed <= now:
        confirmation_date = confirmed.astimezone(TAIPEI).date().isoformat()
    elif (open_source and open_source.startswith("https://") and DATE.fullmatch(observed_date)
          and start.date().isoformat() <= observed_date <= now.astimezone(TAIPEI).date().isoformat()):
        confirmation_date = observed_date
    opening = local_time(row.get("next_version_start"))
    view["version_handoff"] = {
        "start": start.isoformat(),
        "maintenance_end": end.isoformat() if end else None,
        "source": row.get("next_version_maintenance_source") or row.get("next_version_source") or view.get("source"),
        "status": ("官方確認已開放" if confirmation_date else
                   "維護中，卡池預定維護後開放" if (not end or now < end) and (not opening or now < opening)
                   else "卡池依公告時程開放" if opening and now >= opening
                   else "預定維護時段已過，實際開服待官方確認"),
    }
    if confirmation_date and open_source:
        view["version_handoff"]["open_source"] = open_source
    view["version_start"] = (opening.isoformat() if opening else
                             f"{confirmation_date}（官方確認已開放）" if confirmation_date else None)


def promote(view, row, when, reason):
    previous = combine_phases(view["phases"], view["special_banners"])
    carried = [dict(p, origin_version=p.get("origin_version") or view["current"],
                    origin_version_start=p.get("origin_version_start") or view.get("version_start"),
                    origin_version_source=p.get("origin_version_source") or view.get("source"))
               for p in previous]
    phases = [formatted_phase(p, row, {}, view.get("next_version_source"))
              for p in view.get("next_phases", [])]
    version = view["next"]
    source = (view.get("next_version_source") or view.get("next_version_open_source")
              or row.get("next_version_source") or view.get("source"))
    local = when.astimezone(TAIPEI)
    # A planned handoff may show its scheduled clock. A confirmation post
    # supplies a date only, since its timestamp is not the opening time.
    if reason == "官方版本時程":
        version_start = local.isoformat()
    elif reason == "官方確認已開放":
        version_start = f"{local:%Y-%m-%d}（{reason}）"
    else:
        version_start = f"{local:%Y-%m-%d %H:%M}（{reason}）"
    end = view.get("next_version_end")
    view.update({field: None for field in NEXT_FIELDS})
    view.pop("version_handoff", None)
    view.update(current=version, version_start=version_start, version_end=end,
                source=source, source_status=reason, phases=phases, special_banners=carried,
                next=PENDING, status=PENDING, next_phases=[])


def advance_public_schedule(doc, snapshot, seed, now, artwork=None):
    if now < ACTIVE_FROM:
        return doc
    artwork = artwork or {}
    games = {g["id"]: dict(g) for g in doc["games"]}
    history = {(h["game"], h["version"]): h for h in doc.get("history", [])}
    for public_id, initial in seed.items():
        game_id = FEED_IDS.get(public_id, public_id)
        game = games.setdefault(game_id, {"id": game_id})
        row = snapshot.get("games", {}).get(public_id, {})
        prior = game.get("public_lifecycle") or {}
        view = {k: initial[k] for k in (*CURRENT_FIELDS, *NEXT_FIELDS) if k in initial}
        overlay(view, row)
        # A previous handoff is durable. Refresh its pools from the editorial
        # next fields until a snapshot for the promoted version replaces them.
        if prior and prior.get("current") != view.get("current"):
            view = dict(prior)
            if row.get("next") == view["current"]:
                view["phases"] = combine_phases(view.get("phases"), row.get("next_phases"))
            else:
                overlay(view, row)
        prior_crossovers = [p for p in prior.get("special_banners", []) if p.get("origin_version")]
        if prior_crossovers:
            view["special_banners"] = combine_phases(view.get("special_banners"), prior_crossovers)
        current = game.get("current_version") or {}
        upcoming = game.get("next_version") or {}
        if valid_version(current):
            if current["version"] == view.get("current"):
                view.update(version_start=current.get("start_display") or local_time(current["start"]).isoformat(),
                            version_end=current.get("end") or view.get("version_end"),
                            source=current["source"])
                view["phases"] = combine_phases(view.get("phases"), current.get("phases"))
            elif (not prior or day(current.get("start")) >= day(prior.get("version_start") or (prior.get("version_handoff") or {}).get("start"))):
                if row.get("next") != current["version"] and view.get("next") != current["version"]:
                    view["next_phases"] = []
                structured_next(view, current)
        projected_current = current.get("version")
        if (valid_version(upcoming) and upcoming["version"] != view.get("current")
                and (not projected_current or view.get("next") != projected_current)):
            if view.get("next") != upcoming["version"]:
                view["next_phases"] = []
            structured_next(view, upcoming)
        elif view.get("next") == view.get("current"):
            view.update({field: None for field in NEXT_FIELDS})
            view.update(next=PENDING, status=PENDING, next_phases=[])
        preview = game.get("upcoming_preview") or {}
        if timestamp(preview.get("start")) and timestamp(preview["start"]) >= now:
            view.update(preview_date=preview["start"], preview_url=preview.get("url"),
                        preview_source=preview.get("source"))
        for lane in ("phases", "special_banners", "next_phases"):
            view[lane] = [pool for pool in view.get(lane, []) if is_banner_entry(pool)]
        matching = row if view.get("current") in (row.get("for_version"), row.get("current"), row.get("next")) else {}
        process_pools(view, matching, game_id, history, now, artwork.get(public_id, {}))
        when, reason = next_gate(view)
        if when and when <= now and view.get("next") not in (None, "待公布", *PRELAUNCH):
            promoted_record = next((record for record in (current, upcoming)
                                    if valid_version(record) and record["version"] == view["next"]
                                    and reason == "官方版本時程"), None)
            if promoted_record:
                game.update(current_version=promoted_record)
                if upcoming.get("version") == promoted_record["version"]:
                    game["next_version"] = None
            maintenance = dict(view) if reason == "改版維護開始" else None
            promote(view, row, when, reason)
            if maintenance:
                apply_maintenance_handoff(view, maintenance, now)
            matching = row if view["current"] in (row.get("for_version"), row.get("current")) else {}
            if matching:
                carried = view["special_banners"]
                released = view["phases"]
                overlay(view, matching)
                view["special_banners"] = combine_phases(carried, view["special_banners"])
                view["phases"] = combine_phases(released, view["phases"])
            if valid_version(upcoming) and upcoming["version"] != view["current"]:
                if view.get("next") != upcoming["version"]:
                    view["next_phases"] = []
                structured_next(view, upcoming)
            process_pools(view, matching, game_id, history, now, artwork.get(public_id, {}))
        if row.get("next") == view.get("current") and next_gate(row)[1] == "改版維護開始":
            official_open = current if valid_version(current) and current["version"] == view["current"] else {}
            timing = dict(row)
            if official_open and not timing.get("next_version_start") and "官方確認已開放" not in (official_open.get("start_display") or ""):
                timing["next_version_start"] = official_open["start"]
            apply_maintenance_handoff(view, timing, now)
        # Keep unresolved intervals visible and make them recoverable in the feed.
        view["pending_pool_ends"] = [phase_name(p) for p in [*view["phases"], *view["special_banners"]]
                                     if not p.get("time_unverified")
                                     and not local_time(p.get("end") or p.get("end_note"), cutoff=True)
                                     and not re.search(r"常駐|永久", str(p.get("end_note") or ""))]
        artwork_for_game = artwork.get(public_id, {})
        view["next_phases"] = [formatted_phase(p, matching, artwork_for_game, view.get("next_version_source"))
                               for p in view.get("next_phases", [])]
        for index, special in enumerate(view["special_banners"]):
            matched = next((p for p in view["phases"] if same_pool(p, special)), None)
            if matched:
                view["special_banners"][index] = combine_phases([matched], [special])[0]
                view["phases"].remove(matched)
        game["public_lifecycle"] = view
    return {**doc, "games": list(games.values()), "history": list(history.values())}


def load_public_schedule(root, doc, now):
    snapshot = json.loads((root / "data/site-snapshot.json").read_text(encoding="utf-8"))
    page = (root / "index.html").read_text(encoding="utf-8")
    seed, _ = json.JSONDecoder().raw_decode(page.split("const seed=", 1)[1].lstrip())
    artwork = json.loads((root / "data/character-art.json").read_text(encoding="utf-8"))
    return advance_public_schedule(doc, snapshot, {game["id"]: game for game in seed}, now, artwork)
