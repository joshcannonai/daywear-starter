"""Export owner-authorized garment assets without source recordings or people."""

import hashlib
import json
import shutil
import sys
from pathlib import Path

source = Path(sys.argv[1]).resolve()
destination = Path(sys.argv[2]).resolve()
destination.mkdir(parents=True, exist_ok=True)
catalog = json.loads((source / "catalog.json").read_text())
ledger = json.loads((source / "reference-phase/generation-ledger.json").read_text())
ids = {piece["id"] for piece in catalog}
manifest = []
by_hash = {}


def save_image(path, relative, status):
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest in by_hash:
        return by_hash[digest]
    target = destination / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, target)
    manifest.append(
        {
            "path": relative,
            "sha256": digest,
            "bytes": path.stat().st_size,
            "status": status,
        }
    )
    by_hash[digest] = relative
    return relative


paths = {}
for folder in ["images", "display", "angles"]:
    for path in sorted((source / "generated" / folder).rglob("*")):
        relative = path.relative_to(source).as_posix()
        if (
            path.is_file()
            and path.suffix.lower() in {".png", ".webp", ".jpg", ".jpeg"}
            and any(identity in relative for identity in ids)
        ):
            paths[relative] = save_image(
                path, relative, "prepared-or-superseded; consult provenance"
            )

records = []
for status, key in [
    ("accepted", "accepted"),
    ("rejected-or-superseded", "rejectedCandidates"),
]:
    for entry in ledger.get(key, []):
        if entry.get("id") in ids:
            records.append({**entry, "exportStatus": status})
for path in sorted(
    (source / "reference-phase/owned-source-review-20261029").glob("*candidates.json")
):
    value = json.loads(path.read_text())
    if isinstance(value, list):
        records.extend(
            {**entry, "exportStatus": "candidate; not necessarily integrated"}
            for entry in value
            if isinstance(entry, dict) and entry.get("id") in ids
        )

for entry in records:
    path = Path(entry.get("source", ""))
    if (
        path.is_file()
        and "generated_images" in path.parts
        and path.suffix.lower() == ".png"
    ):
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        entry["exportedImage"] = save_image(
            path, f"archive/{digest}.png", entry["exportStatus"]
        )


def sanitize(value):
    if isinstance(value, str):
        value = value.replace(str(source) + "/", "local-evidence/")
        if value.startswith("/Users/") or value.startswith("/private/"):
            return "local-only/" + Path(value).name
        return value
    if isinstance(value, list):
        return [sanitize(item) for item in value]
    if isinstance(value, dict):
        return {key: sanitize(item) for key, item in value.items()}
    return value


exported = []
for piece in catalog:
    item = {
        key: piece[key]
        for key in [
            "id",
            "name",
            "category",
            "subtype",
            "color",
            "material",
            "source",
            "wardrobeStatus",
            "brand",
            "size",
            "videoEvidence",
        ]
        if key in piece
    }
    front = piece.get("preparedImage") or piece.get("inferredAngleImages", {}).get("0")
    if not front or front not in paths:
        raise ValueError(f"Missing prepared front: {piece['id']}")
    item["image"] = paths[front]
    item["sourceView"] = "AI-prepared front; original evidence retained locally"
    item["inferredAngleImages"] = {
        key: paths[path] for key, path in piece.get("inferredAngleImages", {}).items()
    }
    item["inferredAngleImages"]["0"] = paths[front]
    if piece.get("preparedBackImage"):
        item["inferredAngleImages"]["4"] = paths[piece["preparedBackImage"]]
    if piece.get("inferredRotation16Images"):
        item["inferredRotation16Images"] = {
            key: paths[path] for key, path in piece["inferredRotation16Images"].items()
        }
    exported.append(item)

payloads = {
    "catalog.json": exported,
    "asset-manifest.json": manifest,
    "provenance.json": sanitize(
        {
            "originalCatalogMetadata": catalog,
            "generationRecords": records,
            "qaFollowups": ledger.get("qaFollowups", []),
            "scopeOverride": ledger.get("scopeOverride"),
            "runSummary": ledger["runSummary"],
            "notice": "Source recordings and original photos remain local. The runnable catalog uses inferred garment images, never recorded-photo claims. Archive contains rejected, superseded and pending candidates; do not integrate automatically.",
        }
    ),
}
for name, value in payloads.items():
    (destination / name).write_text(json.dumps(value, indent=2) + "\n")
print(
    json.dumps(
        {
            "pieces": len(exported),
            "uniqueImages": len(manifest),
            "bytes": sum(item["bytes"] for item in manifest),
            "sixteenViewPieces": sum(
                bool(item.get("inferredRotation16Images")) for item in exported
            ),
        }
    )
)
