const path = require("node:path");

const formats = {
  "audio/webm": [".webm"],
  "audio/ogg": [".ogg", ".opus"],
  "audio/mp4": [".m4a", ".mp4"],
};
const maxVoiceBytes = 25 * 1024 * 1024;
const invalid = () => { throw new Error("The uploaded file is not valid audio for its declared format"); };

function* ebml(buffer, start, end) {
  let entries = 0;
  function read(offset, id) {
    let mask = 128, width = 1;
    while (mask && !(buffer[offset] & mask)) { mask >>= 1; width++; }
    if (!mask || width > (id ? 4 : 8) || offset + width > end) invalid();
    let value = id ? buffer[offset] : buffer[offset] & (mask - 1);
    for (let i = 1; i < width; i++) value = value * 256 + buffer[offset + i];
    return [value, width, !id && (buffer[offset] & (mask - 1)) === mask - 1 &&
      buffer.subarray(offset + 1, offset + width).every((byte) => byte === 255)];
  }
  while (start < end) {
    if (++entries > 100000) invalid();
    const [id, idWidth] = read(start, true);
    const [size, sizeWidth, unknown] = read(start + idWidth, false);
    const body = start + idWidth + sizeWidth;
    const next = unknown && id === 0x18538067 ? end : body + size;
    if ((!Number.isSafeInteger(size) && !unknown) || (unknown && id !== 0x18538067) || next > end) invalid();
    yield { id, body, end: next };
    start = next;
  }
}

function webm(buffer) {
  const child = (box) => ebml(buffer, box.body, box.end);
  const root = [...ebml(buffer, 0, buffer.length)];
  const header = root[0];
  const segment = root.find(({ id }) => id === 0x18538067);
  if (header?.id !== 0x1a45dfa3 || !segment ||
      ![...child(header)].some(({ id, body, end }) => id === 0x4282 && buffer.toString("ascii", body, end) === "webm")) return false;
  let audio = false, samples = false;
  for (const box of child(segment)) {
    if (box.id === 0x1654ae6b) {
      for (const track of child(box)) {
        if (track.id !== 0xae) continue;
        const entries = [...child(track)];
        const type = entries.find(({ id }) => id === 0x83);
        const codec = entries.find(({ id }) => id === 0x86);
        if (audio || !type || type.end - type.body !== 1 || buffer[type.body] !== 2 ||
            !codec || buffer.toString("ascii", codec.body, codec.end) !== "A_OPUS") return false;
        audio = true;
      }
    }
    if (box.id === 0x1f43b675) {
      for (const block of child(box)) {
        if (block.id === 0xa3 && block.end - block.body > 4) samples = true;
        if (block.id === 0xa0 && [...child(block)].some(({ id, body, end }) => id === 0xa1 && end - body > 4)) samples = true;
      }
    }
  }
  return audio && samples;
}

const oggCrc = Array.from({ length: 256 }, (_, byte) => {
  let crc = byte << 24;
  for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ ((crc >>> 31) ? 0x04c11db7 : 0);
  return crc;
});

function ogg(buffer) {
  let offset = 0, packetCount = 0, checksum, serial, sequence = 0, pending = false, eos = false;
  let packet = [];
  while (offset < buffer.length) {
    if (eos || offset + 27 > buffer.length || buffer.toString("ascii", offset, offset + 4) !== "OggS" || buffer[offset + 4] !== 0) return false;
    const flags = buffer[offset + 5];
    if (Boolean(flags & 1) !== pending || Boolean(flags & 2) !== (offset === 0)) return false;
    serial ??= buffer.readUInt32LE(offset + 14);
    if (serial !== buffer.readUInt32LE(offset + 14) || sequence++ !== buffer.readUInt32LE(offset + 18)) return false;
    eos = Boolean(flags & 4);
    const count = buffer[offset + 26];
    let data = offset + 27 + count;
    if (data > buffer.length) return false;
    for (const size of buffer.subarray(offset + 27, data)) {
      if (data + size > buffer.length) return false;
      if (packetCount < 2) packet.push(buffer.subarray(data, data + size));
      data += size;
      pending = size === 255;
      if (pending) continue;
      if (packetCount < 2) {
        const header = Buffer.concat(packet);
        if (packetCount === 0 && (header.length < 19 || header.toString("ascii", 0, 8) !== "OpusHead" ||
            header[8] !== 1 || !header[9])) return false;
        if (packetCount === 1 && (header.length < 16 || header.toString("ascii", 0, 8) !== "OpusTags")) return false;
      }
      packetCount++;
      packet = [];
    }
    checksum = 0;
    for (let i = offset; i < data; i++) {
      const byte = i >= offset + 22 && i < offset + 26 ? 0 : buffer[i];
      checksum = (checksum << 8) ^ oggCrc[(checksum >>> 24) ^ byte];
    }
    if ((checksum >>> 0) !== buffer.readUInt32LE(offset + 22)) return false;
    offset = data;
  }
  return packetCount > 2 && !pending && eos;
}

function* mp4Boxes(buffer, start, end) {
  let entries = 0;
  while (start < end) {
    if (++entries > 100000) invalid();
    if (end - start < 8) invalid();
    const tag = buffer.toString("ascii", start + 4, start + 8);
    let size = buffer.readUInt32BE(start), header = 8;
    if (size === 1) {
      if (end - start < 16) invalid();
      size = Number(buffer.readBigUInt64BE(start + 8));
      header = 16;
    } else if (size === 0) size = end - start;
    if (!Number.isSafeInteger(size) || size < header || size > end - start) invalid();
    yield { tag, body: start + header, end: start + size };
    start += size;
  }
}

function mp4(buffer) {
  const box = (parent, tag) => parent && [...mp4Boxes(buffer, parent.body, parent.end)].find((item) => item.tag === tag);
  const root = { body: 0, end: buffer.length };
  const fileType = box(root, "ftyp"), movie = box(root, "moov"), data = box(root, "mdat");
  if (!fileType || fileType.end - fileType.body < 8 || !movie || !data || data.end === data.body) return false;
  const tracks = [...mp4Boxes(buffer, movie.body, movie.end)].filter(({ tag }) => tag === "trak");
  if (tracks.length !== 1) return false;
  const media = box(tracks[0], "mdia");
  const handler = box(media, "hdlr");
  if (!handler || handler.end - handler.body < 12 || buffer.toString("ascii", handler.body + 8, handler.body + 12) !== "soun") return false;
  const descriptions = box(box(box(media, "minf"), "stbl"), "stsd");
  if (!descriptions || descriptions.end - descriptions.body < 8 || buffer.readUInt32BE(descriptions.body + 4) !== 1) return false;
  const entries = [...mp4Boxes(buffer, descriptions.body + 8, descriptions.end)];
  return entries.length === 1 && ["mp4a", "Opus"].includes(entries[0].tag) && entries[0].end - entries[0].body >= 28;
}

function voiceMime(extension) {
  return Object.keys(formats).find((type) => formats[type].includes(extension));
}

function validateVoice(file) {
  const extension = path.extname(file.originalname).toLowerCase();
  if (!Object.hasOwn(formats, file.mimetype) || voiceMime(extension) !== file.mimetype ||
      !file.buffer.length || file.buffer.length > maxVoiceBytes) invalid();
  const parser = { "audio/webm": webm, "audio/ogg": ogg, "audio/mp4": mp4 }[file.mimetype];
  if (!parser(file.buffer)) invalid();
  return extension;
}

module.exports = { isVoiceMime: (mime) => Object.hasOwn(formats, mime), maxVoiceBytes, validateVoice, voiceMime };
