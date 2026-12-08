const { GetObjectCommand, HeadObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const r2 = require("../../../config/r2");
const { voiceMime } = require("../middlewares/voiceFormat");

const assetPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:webm|ogg|opus|m4a|mp4)$/;
const urlPrefix = "/v1/chat/conversations/";
const positiveId = (value) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

function voiceReference(conversationId, ownerId, asset) {
  if (!positiveId(conversationId) || !positiveId(ownerId) || !assetPattern.test(asset)) return null;
  return {
    conversationId: Number(conversationId), ownerId: Number(ownerId), asset,
    url: `${urlPrefix}${conversationId}/audio/${ownerId}/${asset}`,
    mime: voiceMime(asset.slice(asset.lastIndexOf("."))),
  };
}

function parseVoiceReference(url) {
  const match = typeof url === "string" && url.match(/^\/v1\/chat\/conversations\/(\d+)\/audio\/(\d+)\/([^/]+)$/);
  return match ? voiceReference(...match.slice(1)) : null;
}

function objectParams(companyId, reference) {
  const bucket = process.env.R2_CHAT_AUDIO_BUCKET_NAME;
  if (!bucket || bucket === process.env.R2_BUCKET_NAME) {
    throw Object.assign(new Error("Private chat audio storage is unavailable"), { status: 503 });
  }
  return {
    Bucket: bucket,
    Key: `chat-audio/${companyId}/${reference.conversationId}/${reference.ownerId}/${reference.asset}`,
  };
}

async function storageRequest(command) {
  try {
    return await r2.send(command);
  } catch (error) {
    if (error.$metadata?.httpStatusCode === 404 || error.name === "NoSuchKey") {
      throw Object.assign(new Error("Voice recording not found"), { status: 404 });
    }
    throw error;
  }
}

async function uploadVoice(companyId, reference, bytes) {
  await storageRequest(new PutObjectCommand({
    ...objectParams(companyId, reference), Body: bytes, ContentType: reference.mime,
  }));
}

const findVoice = (companyId, reference) => storageRequest(new HeadObjectCommand(objectParams(companyId, reference)));
const readVoice = (companyId, reference) => storageRequest(new GetObjectCommand(objectParams(companyId, reference)));

module.exports = { findVoice, parseVoiceReference, positiveId, readVoice, uploadVoice, voiceReference };
