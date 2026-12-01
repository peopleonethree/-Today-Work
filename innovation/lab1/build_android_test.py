"""Create a side-by-side Android test build from the frozen ui9 APK."""
import argparse
from pathlib import Path
import shutil
import struct
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile
from prepare_assets import prepare


OLD_PACKAGE = "com.todaytodo.app"
TEST_PACKAGE = "com.todaytodo.lab"
TEST_LABEL = "今日待办 · 功能测试"
TEST_VERSION = "1.0.68-lab1"
COMPONENTS = (
    ".MainActivity", ".ScanActivity", ".ReminderReceiver", ".BootReceiver",
    ".AlarmRingtoneService", ".ContactsActivity", ".MessageAudioProvider",
)
CHANGED_ASSETS = (
    "index.html", "js/app.js", "todo-workflow.css", "todo-workflow-bright.css",
)


def chunks(data, start):
    while start < len(data):
        kind, header, length = struct.unpack_from("<HHI", data, start)
        if not 8 <= header <= length <= len(data) - start:
            raise ValueError(f"Invalid chunk at offset {start}")
        yield kind, header, start, length
        start += length


def string_pool(data, offset):
    kind, header, length, count, styles, flags, start, style_start = struct.unpack_from(
        "<HHIIIIII", data, offset
    )
    if (kind, header, styles, flags, style_start) != (1, 28, 0, 0, 0):
        raise ValueError("Expected an unstyled UTF-16 manifest string pool")
    strings = []
    for entry in range(count):
        relative = struct.unpack_from("<I", data, offset + header + 4 * entry)[0]
        position = offset + start + relative
        size = struct.unpack_from("<H", data, position)[0]
        if size & 0x8000:
            raise ValueError("Unexpected long manifest string")
        strings.append(data[position + 2:position + 2 + 2 * size].decode("utf-16le"))
    return strings


def pack_pool(strings):
    entries = bytearray()
    offsets = bytearray()
    for value in strings:
        raw = value.encode("utf-16le")
        offsets.extend(struct.pack("<I", len(entries)))
        entries.extend(struct.pack("<H", len(raw) // 2) + raw + b"\0\0")
    entries.extend(b"\0" * (-len(entries) % 4))
    start = 28 + len(offsets)
    return struct.pack("<HHIIIIII", 1, 28, start + len(entries), len(strings), 0, 0, start, 0) + offsets + entries


def update_manifest(raw):
    labels = 0
    data = bytearray(raw)
    parts = list(chunks(data, 8))
    _, _, pool_offset, pool_length = parts[0]
    strings = string_pool(data, pool_offset)
    names = [*strings, TEST_LABEL]
    base_versions = [value for value in strings if value in {"1.0.68-ui3", "1.0.68-ui9"}]
    if len(base_versions) != 1:
        raise ValueError("Expected one known ui9 base manifest version name")
    replacements = {
        OLD_PACKAGE: TEST_PACKAGE,
        OLD_PACKAGE + ".messageaudio": TEST_PACKAGE + ".messageaudio",
        base_versions[0]: TEST_VERSION,
        **{name: OLD_PACKAGE + name for name in COMPONENTS},
    }
    for old, new in replacements.items():
        if strings.count(old) != 1:
            raise ValueError(f"Expected one manifest string for {old}")
        names[strings.index(old)] = new

    for kind, _, offset, _ in parts:
        if kind != 0x0102:
            continue
        name = strings[struct.unpack_from("<I", data, offset + 20)[0]]
        if name != "application":
            continue
        start, width, count = struct.unpack_from("<HHH", data, offset + 24)
        for entry in range(count):
            attr = offset + 16 + start + width * entry
            attr_name = strings[struct.unpack_from("<I", data, attr + 4)[0]]
            if attr_name == "label":
                struct.pack_into("<IHBBI", data, attr + 8, len(strings), 8, 0, 3, len(strings))
                labels += 1
    if labels != 1:
        raise ValueError("Could not set the unique launcher label")

    result = bytearray(data[:pool_offset] + pack_pool(names) + data[pool_offset + pool_length:])
    struct.pack_into("<I", result, 4, len(result))
    return result


def update_resources(raw):
    data = bytearray(raw)
    rewritten = 0
    for kind, header, offset, _ in chunks(data, 12):
        if kind != 0x0200 or header < 284:
            continue
        name = data[offset + 12:offset + 268].decode("utf-16le").split("\0", 1)[0]
        if name == OLD_PACKAGE:
            data[offset + 12:offset + 268] = TEST_PACKAGE.encode("utf-16le").ljust(256, b"\0")
            rewritten += 1
    if rewritten != 1:
        raise ValueError("Could not update the single app package in resources.arsc")
    return data


def signed_metadata(name):
    name = name.upper()
    return name.startswith("META-INF/") and name.endswith(("MANIFEST.MF", ".RSA", ".DSA", ".EC", ".SF"))


def rebuild(source, output, assets):
    replacements = {f"assets/{name}": (assets / name).read_bytes() for name in CHANGED_ASSETS}
    with ZipFile(source) as original:
        names = set(original.namelist())
        replacements["AndroidManifest.xml"] = update_manifest(original.read("AndroidManifest.xml"))
        replacements["resources.arsc"] = update_resources(original.read("resources.arsc"))
        with ZipFile(output, "w", compresslevel=3) as result:
            for entry in original.infolist():
                if signed_metadata(entry.filename):
                    continue
                if entry.filename in replacements:
                    result.writestr(entry, replacements[entry.filename])
                else:
                    with original.open(entry) as content, result.open(entry, "w") as target:
                        shutil.copyfileobj(content, target)
            for name in replacements.keys() - names:
                result.writestr(name, replacements[name], compress_type=ZIP_DEFLATED)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with TemporaryDirectory(prefix="todaytodo-lab1-apk-") as path:
        assets = Path(path)
        prepare(args.base, assets)
        rebuild(args.base, args.output, assets)
