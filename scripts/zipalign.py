#!/usr/bin/env python3
"""Minimal pure-Python zipalign for the Termux/aarch64 APK build.

Google's zipalign binary is only published for x86(_64) hosts, so it cannot
run on an Android (aarch64) build machine. This implementation rewrites a
ZIP/APK byte-faithfully (compressed entry data is copied verbatim) while
padding each local header's extra field so every entry's data starts on a
4-byte boundary. Android requires that alignment for stored entries such
as resources.arsc; apksigner then signs the aligned APK.

Usage:
    zipalign.py <input.apk> <output.apk>
    zipalign.py --check <apk>    # verify every entry data offset % 4 == 0
"""

import struct
import sys

LOCAL_HEADER = struct.Struct("<IHHHHHIIIHH")  # 30 bytes
CENTRAL_HEADER = struct.Struct("<IHHHHHHIIIHHHHHII")  # 46 bytes
EOCD_HEADER = struct.Struct("<IHHHHIIH")  # 22 bytes

LOCAL_SIG = 0x04034B50
CENTRAL_SIG = 0x02014B50
EOCD_SIG = 0x06054B50
DD_SIG = 0x08074B50
PAD_TAG = 0xD935  # zipalign's own alignment extra-field tag
ALIGN = 4


def fail(message):
    print(f"zipalign: error: {message}", file=sys.stderr)
    sys.exit(1)


def find_eocd(data):
    """Return (offset, fields) of the End Of Central Directory record."""
    search_start = max(0, len(data) - (65535 + EOCD_HEADER.size))
    pos = data.rfind(b"PK\x05\x06", search_start)
    if pos < 0:
        fail("end of central directory not found (not a zip/APK?)")
    fields = EOCD_HEADER.unpack_from(data, pos)
    if fields[0] != EOCD_SIG:
        fail("bad end of central directory signature")
    return pos, fields


def parse_central_directory(data, cd_offset, cd_size, count):
    entries = []
    pos = cd_offset
    end = cd_offset + cd_size
    for _ in range(count):
        if pos + CENTRAL_HEADER.size > end:
            fail("central directory truncated")
        fields = CENTRAL_HEADER.unpack_from(data, pos)
        if fields[0] != CENTRAL_SIG:
            fail(f"bad central directory signature at offset {pos}")
        (
            _sig, _ver_made, _ver_need, flags, method, _time, _date, _crc,
            comp_size, _uncomp_size, name_len, extra_len, comment_len,
            _disk_start, _int_attr, _ext_attr, local_offset,
        ) = fields
        if comp_size == 0xFFFFFFFF or local_offset == 0xFFFFFFFF:
            fail("ZIP64 entries are not supported by this zipalign")
        name_start = pos + CENTRAL_HEADER.size
        name = data[name_start:name_start + name_len]
        record_len = CENTRAL_HEADER.size + name_len + extra_len + comment_len
        entries.append({
            "flags": flags,
            "method": method,
            "comp_size": comp_size,
            "name": name,
            "local_offset": local_offset,
            "central_record": data[pos:pos + record_len],
        })
        pos += record_len
    return entries


def parse_local_header(data, offset):
    if offset + LOCAL_HEADER.size > len(data):
        fail(f"local header out of bounds at offset {offset}")
    fields = LOCAL_HEADER.unpack_from(data, offset)
    if fields[0] != LOCAL_SIG:
        fail(f"bad local header signature at offset {offset}")
    (
        _sig, version, flags, method, mtime, mdate, crc, comp_size,
        uncomp_size, name_len, extra_len,
    ) = fields
    name_start = offset + LOCAL_HEADER.size
    name = data[name_start:name_start + name_len]
    extra_start = name_start + name_len
    extra = data[extra_start:extra_start + extra_len]
    data_start = extra_start + extra_len
    return {
        "version": version, "flags": flags, "method": method,
        "time": mtime, "date": mdate, "crc": crc, "comp_size": comp_size,
        "uncomp_size": uncomp_size,
        "name": name, "extra": extra, "data_start": data_start,
    }


def padded_extra(orig_extra, out_offset, name_len):
    """Original extra field plus a padding TLV so that the entry data,
    which follows the local header, starts on an ALIGN-byte boundary."""
    base = out_offset + LOCAL_HEADER.size + name_len + len(orig_extra)
    pad = (-base) % ALIGN
    if pad == 0:
        return orig_extra
    if pad < 4:  # a TLV needs at least its 4-byte header
        pad += ALIGN
    tlv = struct.pack("<HH", PAD_TAG, pad - 4) + b"\x00" * (pad - 4)
    return orig_extra + tlv


def align_apk(src_path, dst_path):
    data = open(src_path, "rb").read()
    eocd_pos, eocd = find_eocd(data)
    _sig, _disk, _cd_disk, _entries_disk, count, cd_size, cd_offset, _comment_len = eocd
    entries = parse_central_directory(data, cd_offset, cd_size, count)

    out = bytearray()
    new_central_records = []
    for entry in entries:
        local = parse_local_header(data, entry["local_offset"])
        if local["name"] != entry["name"]:
            fail(f"local/central name mismatch for entry at {entry['local_offset']}")
        comp_size = entry["comp_size"]
        data_start = local["data_start"]
        data_end = data_start + comp_size
        payload = data[data_start:data_end]
        if len(payload) != comp_size:
            fail(f"entry {entry['name']!r} data truncated")

        # Copy the data descriptor (if flag bit 3 is set) verbatim.
        descriptor = b""
        if entry["flags"] & 0x08:
            if data[data_end:data_end + 4] == struct.pack("<I", DD_SIG):
                descriptor = data[data_end:data_end + 16]
            else:
                descriptor = data[data_end:data_end + 12]

        new_extra = padded_extra(local["extra"], len(out), len(local["name"]))
        new_local_offset = len(out)
        out += LOCAL_HEADER.pack(
            LOCAL_SIG, local["version"], local["flags"], local["method"],
            local["time"], local["date"], local["crc"], local["comp_size"],
            local["uncomp_size"], len(local["name"]), len(new_extra),
        )
        out += local["name"]
        out += new_extra
        out += payload
        out += descriptor

        record = bytearray(entry["central_record"])
        struct.pack_into("<I", record, 42, new_local_offset)
        new_central_records.append(bytes(record))

    new_cd_offset = len(out)
    for record in new_central_records:
        out += record
    new_cd_size = len(out) - new_cd_offset

    eocd_bytes = bytearray(data[eocd_pos:eocd_pos + EOCD_HEADER.size + eocd[7]])
    struct.pack_into("<I", eocd_bytes, 12, new_cd_size)
    struct.pack_into("<I", eocd_bytes, 16, new_cd_offset)
    out += eocd_bytes

    with open(dst_path, "wb") as fh:
        fh.write(out)
    print(f"zipalign: aligned {count} entries -> {dst_path}")


def check_apk(path):
    data = open(path, "rb").read()
    _eocd_pos, eocd = find_eocd(data)
    _sig, _disk, _cd_disk, _entries_disk, count, cd_size, cd_offset, _clen = eocd
    entries = parse_central_directory(data, cd_offset, cd_size, count)
    bad = []
    for entry in entries:
        local = parse_local_header(data, entry["local_offset"])
        if local["data_start"] % ALIGN != 0:
            bad.append((entry["name"].decode("utf-8", "replace"), local["data_start"]))
    if bad:
        for name, offset in bad:
            print(f"zipalign --check: NOT aligned: {name} data at {offset}", file=sys.stderr)
        sys.exit(1)
    print(f"zipalign --check: {count} entries, all data offsets aligned to {ALIGN} bytes")


def main(argv):
    if len(argv) == 3 and argv[1] == "--check":
        check_apk(argv[2])
    elif len(argv) == 3:
        align_apk(argv[1], argv[2])
        check_apk(argv[2])
    else:
        print(__doc__, file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main(sys.argv)
