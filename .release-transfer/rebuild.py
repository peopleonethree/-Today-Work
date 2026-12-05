from pathlib import Path
from hashlib import file_digest,sha256
import json,mmap,sys,zlib
folder=Path(__file__).resolve().parent
base,target=map(Path,sys.argv[1:])
expected_base='47d86d69a3fe2036523472a73f2c5644cef4a896203f12522c3dc2858e8f0b5e'
expected_target='fbd16ff8d75f8971a7fe38012ac2818080378f1a81634ed1c7a6491f5c99fe37'
ranges=json.loads((folder/'ranges.json').read_text())
literals=memoryview(zlib.decompress((folder/'literals.zlib').read_bytes()))
with base.open('rb') as old,mmap.mmap(old.fileno(),0,access=mmap.ACCESS_READ) as source:
    if sha256(source).hexdigest()!=expected_base:raise ValueError('Unexpected formal APK baseline')
    with target.open('wb') as output:
        position=0
        for gap,offset,length in ranges:
            output.write(literals[position:position+gap])
            output.write(memoryview(source)[offset:offset+length])
            position+=gap
        output.write(literals[position:])
with target.open('rb') as output:
    if file_digest(output,'sha256').hexdigest()!=expected_target:raise ValueError('Signed APK hash mismatch')
