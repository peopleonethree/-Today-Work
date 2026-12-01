"""Prepare the signed-channel UI10 payload from the verified UI9 release."""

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

BASE_HASH = '231531ba01b4207a3efb1eda79aab6338c7bfd55305c8037911590cfc26a800a'
BRAND = '记一下'
VERSION = '1.0.68-ui10'
VERSION_CODE = 70


def update_manifest(raw):
    data = bytearray(raw)
    parts = list(chunks(data, 8))
    _, _, pool_offset, pool_length = parts[0]
    strings = string_pool(data, pool_offset)
    assert strings.count('1.0.68-ui9') == 1
    names = strings.copy()
    names[names.index('1.0.68-ui9')] = VERSION
    names.append(BRAND)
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
                assert unpack_from('<I', data, attribute + 16)[0] == 69
                pack_into('<I', data, attribute + 16, VERSION_CODE)
                updated.add(name)
            if (node, name) == ('application', 'label'):
                pack_into('<IHBBI', data, attribute + 8, len(strings), 8, 0, 3, len(strings))
                updated.add(name)
    assert updated == {'versionCode', 'label'}
    result = data[:pool_offset] + pack_pool(names) + data[pool_offset + pool_length:]
    pack_into('<I', result, 4, len(result))
    return result


def update_colors(raw):
    data = bytearray(raw)
    updated = 0
    for kind, header, offset, length in chunks(data, 12):
        if kind != 0x0200:
            continue
        for subtype, subheader, relative, _ in chunks(data[offset:offset + length], header):
            position = offset + relative
            if subtype != 0x0201 or data[position + 8] != 1:
                continue
            count, first = unpack_from('<II', data, position + 12)
            assert not data[position + 9] and count > 3
            for key in (2, 3):
                entry_offset = unpack_from('<I', data, position + subheader + 4 * key)[0]
                if entry_offset == 0xFFFFFFFF:
                    continue
                entry = position + first + entry_offset
                value = entry + unpack_from('<H', data, entry)[0]
                assert data[value + 3] == 0x1c and unpack_from('<I', data, value + 4)[0] == 0xfff55b23
                pack_into('<I', data, value + 4, 0xff5745b8)
                updated += 1
    assert updated == 2
    return data


def build(base, output):
    with base.open('rb') as handle:
        if file_digest(handle, 'sha256').hexdigest() != BASE_HASH:
            raise ValueError('The original UI9 release has an unexpected SHA-256')
    replacements = {'assets/' + name: (ROOT / 'assets' / name).read_bytes()
                    for name in ('index.html', 'js/app.js', 'brand/app-icon.png')}
    replacements.update({file.relative_to(ROOT / 'brand').as_posix(): file.read_bytes()
                         for file in (ROOT / 'brand' / 'res').rglob('*.png')})
    assert len([name for name in replacements if name.startswith('res/')]) == 10

    # Copy unchanged compressed entries byte-for-byte. This also keeps the
    # release delta small when replacing just web assets, icons and metadata.
    with ZipFile(base) as archive, base.open('rb') as handle, mmap(handle.fileno(), 0, access=ACCESS_READ) as source:
        replacements['AndroidManifest.xml'] = update_manifest(archive.read('AndroidManifest.xml'))
        replacements['resources.arsc'] = update_colors(archive.read('resources.arsc'))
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
            assert set(replacements) == {'assets/brand/app-icon.png'}
            for name, data in replacements.items():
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
    args = parser.parse_args()
    build(args.base, args.output)
