"""Prepare unsigned APKs for the signed release channel."""

import argparse
from hashlib import file_digest
from mmap import ACCESS_READ, mmap
from pathlib import Path
from struct import pack, pack_into, unpack_from
import sys
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile
import zlib

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent / 'lab1'))
from build_android_test import chunks, pack_pool, signed_metadata, string_pool

BASE_HASH = 'c4904e3fe595d7b0f344b57bf811feaff73a08ae765e29d7583888ab66afda6b'
UI11_HASH = 'e63ba2b08c757c43e78f06307aaca348525155b76152ab771453f0d53b341b98'
UI12_HASH = '47d86d69a3fe2036523472a73f2c5644cef4a896203f12522c3dc2858e8f0b5e'
BRAND = '记一下'
COVER = 'brand/startup-cover.png'
NATIVE_COVER = 'res/drawable-nodpi/splash_cover.png'


def update_manifest(raw, previous_version, previous_code, version, code):
    data = bytearray(raw)
    parts = list(chunks(data, 8))
    _, _, pool_offset, pool_length = parts[0]
    strings = string_pool(data, pool_offset)
    assert strings.count(previous_version) == 1 and strings.count(BRAND) == 1
    names = strings.copy()
    names[names.index(previous_version)] = version
    updated = set()
    for kind, _, offset, _ in parts:
        if kind != 0x0102:
            continue
        node = strings[unpack_from('<I', data, offset + 20)[0]]
        start, width, count = unpack_from('<HHH', data, offset + 24)
        for index in range(count):
            attribute = offset + 16 + start + index * width
            name = strings[unpack_from('<I', data, attribute + 4)[0]]
            if (node, name) == ('manifest', 'versionCode'):
                assert unpack_from('<I', data, attribute + 16)[0] == previous_code
                pack_into('<I', data, attribute + 16, code)
                updated.add(name)
            if (node, name) == ('application', 'label'):
                assert unpack_from('<I', data, attribute + 16)[0] == strings.index(BRAND)
                updated.add(name)
    assert updated == {'versionCode', 'label'}
    result = data[:pool_offset] + pack_pool(names) + data[pool_offset + pool_length:]
    pack_into('<I', result, 4, len(result))
    return result


def build(base, output, correction_preview=False, cover_only=False, correction_release=False):
    if correction_release:
        expected_hash = UI12_HASH
        versions = ('1.0.68-ui12', 73, '1.0.68-ui13', 78)
        new_assets = set()
        web_assets = {COVER, 'js/app.js'}
    elif correction_preview or cover_only:
        expected_hash = UI11_HASH
        version = '1.0.68-ui11-cover' if cover_only else '1.0.68-ui12-correction'
        versions = ('1.0.68-ui11', 71, version, 72)
        new_assets = {COVER}
        web_assets = new_assets | {'index.html'}
        if correction_preview:
            web_assets.add('js/app.js')
    else:
        expected_hash = BASE_HASH
        versions = ('1.0.68-ui10', 70, '1.0.68-ui11', 71)
        new_assets = {COVER, 'brand/app-icon-192.png', 'brand/app-icon-32.png', 'todo-workflow.css', 'todo-workflow-bright.css'}
        web_assets = new_assets | {'index.html', 'js/app.js', 'js/guide-v2.js', 'guide/01.png', 'guide/07.png'}
    with base.open('rb') as handle:
        if file_digest(handle, 'sha256').hexdigest() != expected_hash:
            raise ValueError('The base release has an unexpected SHA-256')
    replacements = {'assets/' + name: (ROOT / 'assets' / name).read_bytes()
                    for name in web_assets}
    replacements[NATIVE_COVER] = replacements['assets/' + COVER]

    with ZipFile(base) as archive:
        if cover_only:
            original = archive.read('assets/index.html').decode()
            old_cover = ('src="assets/封面.png"\n'
                         '               onerror="this.onerror=null;this.src=\'封面.png\'"')
            new_cover = (f'src="{COVER}"\n'
                         '               width="1080" height="1920"')
            assert original.count(old_cover) == 1
            replacements['assets/index.html'] = original.replace(old_cover, new_cover).encode()
        replacements['AndroidManifest.xml'] = update_manifest(archive.read('AndroidManifest.xml'), *versions)
    rewrite_apk(base, output, replacements, {'assets/' + name for name in new_assets})


def rewrite_apk(base, output, replacements, additions):
    """Copy unchanged compressed entries byte-for-byte and drop old signatures."""
    replacements = replacements.copy()
    with ZipFile(base) as archive, base.open('rb') as handle, mmap(handle.fileno(), 0, access=ACCESS_READ) as source:
        if set(replacements) - set(archive.namelist()) != additions:
            raise ValueError('Replacement APK entries do not match the expected additions')
        with output.open('wb') as target:
            central = []
            central_offset = archive.start_dir
            for info in archive.infolist():
                offset = info.header_offset
                assert source[offset:offset + 4] == b'PK\x03\x04'
                assert source[central_offset:central_offset + 4] == b'PK\x01\x02'
                end = central_offset + 46 + sum(unpack_from('<HHH', source, central_offset + 28))
                record = bytearray(source[central_offset:end])
                central_offset = end
                if signed_metadata(info.filename):
                    continue
                assert not info.flag_bits & 8
                start = offset + 30 + sum(unpack_from('<HH', source, offset + 26))
                header = bytearray(source[offset:start])
                pack_into('<I', record, 42, target.tell())
                raw = replacements.pop(info.filename, None)
                if raw is None:
                    payload = memoryview(source)[start:start + info.compress_size]
                else:
                    assert info.compress_type in (ZIP_STORED, ZIP_DEFLATED)
                    compressor = zlib.compressobj(wbits=-15) if info.compress_type == ZIP_DEFLATED else None
                    payload = compressor.compress(raw) + compressor.flush() if compressor else raw
                    sizes = (zlib.crc32(raw), len(payload), len(raw))
                    pack_into('<III', header, 14, *sizes)
                    pack_into('<III', record, 16, *sizes)
                target.write(header)
                target.write(payload)
                del payload
                central.append(record)
            assert set(replacements) == additions
            for name, data in sorted(replacements.items()):
                filename = name.encode('ascii')
                crc = zlib.crc32(data)
                offset = target.tell()
                target.write(pack('<4s5H3I2H', b'PK\x03\x04', 20, 0, 0, 0, 33, crc, len(data), len(data), len(filename), 0))
                target.write(filename)
                target.write(data)
                central.append(pack('<4s6H3I5H2I', b'PK\x01\x02', 20, 20, 0, 0, 0, 33, crc, len(data), len(data), len(filename), 0, 0, 0, 0, 0, offset) + filename)
            start = target.tell()
            target.writelines(central)
            target.write(pack('<4s4H2IH', b'PK\x05\x06', 0, 0, len(central), len(central), target.tell() - start, start, 0))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', type=Path)
    parser.add_argument('output', type=Path)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--correction-preview', action='store_true')
    modes.add_argument('--cover-only', action='store_true')
    modes.add_argument('--correction-release', action='store_true')
    args = parser.parse_args()
    build(args.base, args.output, correction_preview=args.correction_preview, cover_only=args.cover_only,
          correction_release=args.correction_release)
