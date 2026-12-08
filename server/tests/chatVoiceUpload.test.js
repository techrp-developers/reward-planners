const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { Readable } = require("node:stream");
const { once } = require("node:events");
const { test } = require("node:test");
const express = require("express");
const jwt = require("jsonwebtoken");
const { maxVoiceBytes, validateVoice } = require("../app/chat/middlewares/voiceFormat");

function fixture(format, codec) {
  return execFileSync(require("ffmpeg-static"), [
    "-v", "error", "-f", "lavfi", "-i", "sine=frequency=350:sample_rate=48000",
    "-t", "0.15", "-c:a", codec, ...(format === "mp4" ? ["-movflags", "empty_moov+frag_keyframe"] : []),
    "-f", format, "pipe:1",
  ], { timeout: 10000 });
}

const webm = fixture("webm", "libopus");
const ogg = fixture("ogg", "libopus");
const mp4 = fixture("mp4", "aac");
const audioFixtures = [
  [webm, "audio/webm", "voice.webm"],
  [ogg, "audio/ogg", "voice.ogg"],
  [mp4, "audio/mp4", "voice.m4a"],
];

test("accepts WebM/Opus, Ogg/Opus and audio-only MP4", () => {
  for (const [buffer, mimetype, originalname] of audioFixtures) {
    assert.equal(validateVoice({ buffer, mimetype, originalname }), originalname.slice(originalname.lastIndexOf(".")));
    assert.throws(() => validateVoice({ buffer: buffer.subarray(0, 25), mimetype, originalname }), /not valid audio/);
    assert.throws(() => validateVoice({ buffer, mimetype, originalname: "voice.pdf" }), /not valid audio/);
  }
  assert.throws(() => validateVoice({ buffer: mp4, mimetype: "audio/webm", originalname: "voice.webm" }), /not valid audio/);
  assert.throws(() => validateVoice({ buffer: fixture("ogg", "libvorbis"), mimetype: "audio/ogg", originalname: "voice.ogg" }), /not valid audio/);
});

test("chat HTTP upload and playback enforce authentication, membership, and private storage", async (context) => {
  process.env.ACCESS_TOKEN_SECRET = "fixture-secret-chat-voice";
  process.env.R2_BUCKET_NAME = "fixture-public-bucket";
  process.env.R2_CHAT_AUDIO_BUCKET_NAME = "fixture-private-audio";
  const objects = new Map();
  const messages = new Map();
  const documentUploads = [];
  const stub = (name, exports) => {
    const key = require.resolve(name);
    require.cache[key] = { id: key, filename: key, loaded: true, exports };
  };
  stub("../app/common/models/authModel", {
    findById: async (userId) => ({ user_id: Number(userId) }),
    isCustomerActive: () => true,
  });
  stub("../app/chat/models/chatModel", {
    assertMember: async (userId, id) => ([7, 8].includes(userId) && id === 42 ? { company_id: 3 } : null),
    identity: async () => ({ company_id: 3 }),
    hasVoiceAttachment: async (id, url) => messages.get(url) === id,
    sendMessage: async (_user, id, data) => {
      messages.set(data.attachmentUrl, id);
      return { message_id: 1, attachment_url: data.attachmentUrl };
    },
  });
  stub("../utils/r2upload", { uploadToR2: async (bytes, key, mime) => documentUploads.push({ bytes, key, mime }) });
  stub("../config/r2", { send: async (command) => {
    const { Bucket, Key, Body, ContentType } = command.input;
    assert.equal(Bucket, "fixture-private-audio");
    const method = command.constructor.name;
    if (method === "PutObjectCommand") {
      objects.set(Key, { body: Buffer.from(Body), mime: ContentType });
      return {};
    }
    const object = objects.get(Key);
    if (!object) throw Object.assign(new Error("Missing"), { name: "NoSuchKey" });
    return { ContentLength: object.body.length, ContentType: object.mime, Body: Readable.from([object.body]) };
  } });
  stub("../app/chat/services/messageNotification", { notifyMessageRecipients() {} });

  const app = express();
  app.use(express.json());
  app.use("/v1/chat", require("../app/chat/routes/indexRoute"));
  const server = app.listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const token = (user) => jwt.sign({ user_id: user }, process.env.ACCESS_TOKEN_SECRET, { expiresIn: "5m" });
  const request = (url, user, options = {}) => fetch(origin + url, {
    ...options, headers: { ...(user ? { Authorization: `Bearer ${typeof user === "number" ? token(user) : user}` } : {}), ...options.headers },
  });
  const upload = (user, fixture, id) => {
    const [bytes, mime, name] = fixture;
    const body = new FormData();
    body.append("document", new Blob([bytes], { type: mime }), name);
    return request("/v1/chat/uploads/documents" + (id ? `?conversation_id=${id}` : ""), user, { method: "POST", body });
  };
  const unsupported = await upload(7, [Buffer.from("invalid"), "audio/mpeg", "voice.mp3"], 42);
  assert.equal(unsupported.status, 422);
  assert.deepEqual(await unsupported.json(), { success: false, message: "Unsupported document type" });
  assert.equal((await upload(null, audioFixtures[0], 42)).status, 401);
  const forged = jwt.sign({ user_id: 7 }, "wrong-secret");
  assert.equal((await upload(forged, audioFixtures[0], 42)).status, 401);
  assert.equal((await upload(9, audioFixtures[0], 42)).status, 404);
  assert.equal((await upload(7, audioFixtures[0])).status, 422);
  process.env.R2_CHAT_AUDIO_BUCKET_NAME = process.env.R2_BUCKET_NAME;
  assert.equal((await upload(7, audioFixtures[0], 42)).status, 503);
  process.env.R2_CHAT_AUDIO_BUCKET_NAME = "fixture-private-audio";
  assert.equal((await upload(7, [Buffer.alloc(maxVoiceBytes + 1), "audio/webm", "big.webm"], 42)).status, 422);
  const corrupted = Buffer.from(ogg);
  corrupted[corrupted.length - 1] ^= 1;
  assert.equal((await upload(7, [corrupted, "audio/ogg", "voice.ogg"], 42)).status, 422);

  const sent = async (user, data, id = 42) => request(`/v1/chat/conversations/${id}/messages`, user, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message_type: "file", ...data }),
  });
  for (const [bytes, mime, name] of audioFixtures) {
    const response = await upload(7, [bytes, mime, name], 42);
    assert.equal(response.status, 201, await response.clone().text());
    const { data } = await response.json();
    assert.equal(data.attachment_name, name);
    assert.equal(data.attachment_mime_type, mime);
    assert.equal(data.size, bytes.length);
    assert.equal((await request(data.attachment_url, 8)).status, 404, "draft is not shared");
    assert.equal((await sent(8, data)).status, 422, "another member cannot claim an upload");
    assert.equal((await sent(7, data, 43)).status, 422, "a different conversation cannot claim the upload");
    assert.equal((await sent(7, data)).status, 201);
    assert.equal((await request(data.attachment_url)).status, 401);
    assert.equal((await request(data.attachment_url, forged)).status, 401);
    assert.equal((await request(data.attachment_url, 9)).status, 404);
    for (const participant of [7, 8]) {
      const playback = await request(data.attachment_url, participant);
      assert.equal(playback.status, 200);
      assert.equal(playback.headers.get("content-type"), mime);
      assert.equal(playback.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(Buffer.from(await playback.arrayBuffer()), bytes);
    }
  }
  const pdf = Buffer.from("%PDF-1.4\n");
  const document = await upload(7, [pdf, "application/pdf", "fixture.pdf"]);
  assert.equal(document.status, 201);
  assert.deepEqual(documentUploads[0].bytes, pdf);
  assert.equal(documentUploads[0].mime, "application/pdf");
  const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const documentBytes = Buffer.from("existing document upload fixture");
  assert.equal((await upload(7, [documentBytes, docxMime, "fixture.docx"])).status, 201);
  assert.deepEqual(documentUploads[1].bytes, documentBytes);
  assert.equal(documentUploads[1].mime, docxMime);
  const png = await require("sharp")({ create: { width: 8, height: 8, channels: 3, background: "#000000" } }).png().toBuffer();
  const image = new FormData();
  image.append("image", new Blob([png], { type: "image/png" }), "fixture.png");
  const imageResponse = await request("/v1/chat/uploads/images", 7, { method: "POST", body: image });
  assert.equal(imageResponse.status, 201);
  assert.equal(documentUploads[2].mime, "image/webp");
});
