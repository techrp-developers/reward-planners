const Chat = require("../models/chatModel");
const crypto = require("crypto");
const path = require("path");
const { pipeline } = require("node:stream/promises");
const jwt = require("jsonwebtoken");
const sharp = require("sharp");
const { uploadToR2 } = require("../../../utils/r2upload");
const { deleteFromR2 } = require("../../../utils/r2delete");
const { getPublicUrl } = require("../../../utils/publicUrl");
const { notifyMessageRecipients } = require("../services/messageNotification");
const { isVoiceMime, validateVoice } = require("../middlewares/voiceFormat");
const { findVoice, parseVoiceReference, positiveId, readVoice, uploadVoice, voiceReference } = require("../services/voiceStorage");

const ids = (value) =>
  Array.isArray(value)
    ? [
        ...new Set(
          value
            .map(Number)
            .filter(Number.isSafeInteger)
            .filter((id) => id > 0),
        ),
      ]
    : [];
const fail = (res, error) =>
  res.status(error.status || 500).json({
    success: false,
    message: error.status ? error.message : "Internal server error",
  });

async function requireVoiceMember(userId, conversationId) {
  const member = await Chat.assertMember(userId, conversationId);
  const identity = await Chat.identity(userId);
  if (!member || !identity || Number(member.company_id) !== Number(identity.company_id)) {
    throw Object.assign(new Error("Conversation not found"), { status: 404 });
  }
  return member;
}

function requireVerifiedVoiceUser(req) {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    const claims = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
    if (Number(claims.user_id) === Number(req.user.user_id)) return;
  } catch {
    // Voice operations require a verified token even if shared local auth decoded it.
  }
  throw Object.assign(new Error("Invalid or expired token"), { status: 401 });
}

exports.users = async (req, res) => {
  try {
    res.json({
      success: true,
      data: await Chat.companyUsers(
        req.user.user_id,
        String(req.query.search || "")
          .trim()
          .slice(0, 100),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
};

exports.sendBirthdayWish = async (req, res) => {
  try {
    const { employee_id: employeeId, body, client_message_id: clientMessageId } = req.body || {};
    if (!((typeof employeeId === "number" || (typeof employeeId === "string" && /^\d+$/.test(employeeId)))
      && Number.isSafeInteger(Number(employeeId)) && Number(employeeId) > 0)) {
      return res.status(422).json({ success: false, message: "A valid employee_id is required" });
    }
    if (body !== undefined && (typeof body !== "string" || !body.trim() || body.trim().length > 5000)) {
      return res.status(422).json({ success: false, message: "Birthday wishes must contain 1-5000 characters" });
    }
    if (clientMessageId !== undefined && (typeof clientMessageId !== "string" || !clientMessageId.trim() || clientMessageId.length > 64)) {
      return res.status(422).json({ success: false, message: "client_message_id must contain 1-64 characters" });
    }
    const recipient = await Chat.birthdayRecipient(req.user.user_id, Number(employeeId));
    const conversationId = await Chat.createConversation(req.user.user_id, {
      type: "direct", memberIds: [Number(recipient.user_id)],
    });
    // Namespace retry keys by recipient so a reused mobile key cannot resolve to another chat.
    const retryKey = clientMessageId === undefined ? null : crypto.createHash("sha256")
      .update(JSON.stringify(["birthday-wish", Number(recipient.user_id), clientMessageId])).digest("hex");
    const message = await Chat.sendMessage(req.user.user_id, conversationId, {
      messageType: "text", body: body === undefined ? "Happy birthday! Wishing you a wonderful day and a fantastic year ahead!" : body.trim(),
      clientMessageId: retryKey,
    });
    req.app.locals.chatSocket?.addUsersToConversation([req.user.user_id, recipient.user_id], conversationId);
    req.app.locals.chatSocket?.broadcastConversation(conversationId, { type: "message:new", data: message });
    res.status(201).json({ success: true, data: message });
  } catch (error) {
    fail(res, error);
  }
};

exports.presence = async (req, res) => {
  try {
    const userIds = ids(String(req.query.user_ids || "").split(","));
    if (!userIds.length || userIds.length > 100)
      return res
        .status(422)
        .json({ success: false, message: "Provide 1-100 user_ids" });
    const rows = await Chat.presence(req.user.user_id, userIds);
    const online = req.app.locals.chatSocket?.onlineUserIds() || new Set();
    res.json({
      success: true,
      data: rows.map((row) => ({
        user_id: row.user_id,
        online: online.has(Number(row.user_id)),
        last_seen_at: row.last_seen_at,
      })),
    });
  } catch (error) {
    fail(res, error);
  }
};

exports.uploadImage = async (req, res) => {
  try {
    if (!req.file)
      return res
        .status(422)
        .json({ success: false, message: "An image field is required" });
    const me = await Chat.identity(req.user.user_id);
    if (!me)
      return res.status(403).json({
        success: false,
        message: "An active company membership is required",
      });
    let output;
    try {
      output = await sharp(req.file.buffer, {
        animated: false,
        limitInputPixels: 40_000_000,
      })
        .rotate()
        .resize({
          width: 2400,
          height: 2400,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 85 })
        .toBuffer();
    } catch {
      return res.status(422).json({
        success: false,
        message: "The uploaded file is not a valid image",
      });
    }
    const key = `chat/${me.company_id}/${req.user.user_id}/${crypto.randomUUID()}.webp`;
    await uploadToR2(output, key, "image/webp");
    res.status(201).json({
      success: true,
      data: {
        attachment_url: getPublicUrl(key),
        attachment_name: req.file.originalname,
        attachment_mime_type: "image/webp",
        size: output.length,
      },
    });
  } catch (error) {
    fail(res, error);
  }
};

exports.uploadDocument = async (req, res) => {
  try {
    if (!req.file)
      return res
        .status(422)
        .json({ success: false, message: "A document field is required" });
    if (isVoiceMime(req.file.mimetype)) {
      requireVerifiedVoiceUser(req);
      const conversationId = req.query.conversation_id;
      if (typeof conversationId !== "string" || !positiveId(conversationId)) {
        return res.status(422).json({ success: false, message: "A valid conversation_id is required for audio uploads" });
      }
      const member = await requireVoiceMember(req.user.user_id, Number(conversationId));
      let extension;
      try { extension = validateVoice(req.file); }
      catch (error) { return res.status(422).json({ success: false, message: error.message }); }
      const reference = voiceReference(conversationId, req.user.user_id, crypto.randomUUID() + extension);
      await uploadVoice(member.company_id, reference, req.file.buffer);
      return res.status(201).json({ success: true, data: {
        attachment_url: reference.url, attachment_name: path.basename(req.file.originalname).slice(0, 255),
        attachment_mime_type: reference.mime, size: req.file.size,
      } });
    }
    const me = await Chat.identity(req.user.user_id);
    if (!me)
      return res.status(403).json({
        success: false,
        message: "An active company membership is required",
      });
    const extension = path
      .extname(req.file.originalname)
      .toLowerCase()
      .replace(/[^.a-z0-9]/g, "")
      .slice(0, 12);
    const key = `chat/${me.company_id}/${req.user.user_id}/documents/${crypto.randomUUID()}${extension}`;
    await uploadToR2(req.file.buffer, key, req.file.mimetype);
    res.status(201).json({
      success: true,
      data: {
        attachment_url: getPublicUrl(key),
        attachment_name: path.basename(req.file.originalname).slice(0, 255),
        attachment_mime_type: req.file.mimetype,
        size: req.file.size,
      },
    });
  } catch (error) {
    fail(res, error);
  }
};

exports.playVoice = async (req, res) => {
  try {
    requireVerifiedVoiceUser(req);
    const reference = voiceReference(req.params.id, req.params.owner, req.params.asset);
    if (!reference) return res.status(404).json({ success: false, message: "Voice recording not found" });
    const member = await requireVoiceMember(req.user.user_id, reference.conversationId);
    if (!await Chat.hasVoiceAttachment(reference.conversationId, reference.url)) {
      return res.status(404).json({ success: false, message: "Voice recording not found" });
    }
    const object = await readVoice(member.company_id, reference);
    res.set({
      "Content-Type": reference.mime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    if (Number.isSafeInteger(object.ContentLength)) res.set("Content-Length", String(object.ContentLength));
    await pipeline(object.Body, res);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) fail(res, error);
    else res.destroy();
  }
};

exports.createPoll = async (req, res) => {
  try {
    const question =
      typeof req.body.question === "string" ? req.body.question.trim() : "";
    const options = Array.isArray(req.body.options)
      ? [
          ...new Set(
            req.body.options
              .map((option) => String(option).trim())
              .filter(Boolean),
          ),
        ]
      : [];
    if (!question || question.length > 500)
      return res.status(422).json({
        success: false,
        message: "Poll question must contain 1-500 characters",
      });
    if (
      options.length < 2 ||
      options.length > 10 ||
      options.some((option) => option.length > 250)
    ) {
      return res.status(422).json({
        success: false,
        message: "Provide 2-10 unique options of up to 250 characters",
      });
    }
    let closesAt = null;
    if (req.body.closes_at) {
      closesAt = new Date(req.body.closes_at);
      if (
        !Number.isFinite(closesAt.getTime()) ||
        closesAt.getTime() <= Date.now()
      )
        return res
          .status(422)
          .json({ success: false, message: "closes_at must be a future date" });
    }
    const conversationId = Number(req.params.id);
    const message = await Chat.createPoll(req.user.user_id, conversationId, {
      question,
      options,
      allowMultiple: req.body.allow_multiple === true,
      closesAt,
      clientMessageId: req.body.client_message_id
        ? String(req.body.client_message_id).slice(0, 64)
        : null,
    });
    req.app.locals.chatSocket?.broadcastConversation(conversationId, {
      type: "message:new",
      data: message,
    });
    res.status(201).json({ success: true, data: message });
  } catch (error) {
    fail(res, error);
  }
};

exports.votePoll = async (req, res) => {
  try {
    const optionIds = ids(req.body.option_ids);
    if (!optionIds.length || optionIds.length > 10)
      return res
        .status(422)
        .json({ success: false, message: "Select at least one valid option" });
    const result = await Chat.votePoll(
      req.user.user_id,
      Number(req.params.pollId),
      optionIds,
    );
    const publicPoll = {
      ...result.message.poll,
      options: result.message.poll.options.map(
        ({ selected_by_me, ...option }) => option,
      ),
    };
    req.app.locals.chatSocket?.broadcastConversation(result.conversationId, {
      type: "poll:updated",
      data: {
        message_id: result.message.message_id,
        poll: publicPoll,
        voter_id: req.user.user_id,
        option_ids: optionIds,
      },
    });
    res.json({ success: true, data: result.message.poll });
  } catch (error) {
    fail(res, error);
  }
};

exports.create = async (req, res) => {
  try {
    const type = req.body.type;
    const memberIds = ids(req.body.member_ids);
    if (!["direct", "group"].includes(type))
      return res
        .status(422)
        .json({ success: false, message: "type must be direct or group" });
    if (
      type === "group" &&
      (!String(req.body.name || "").trim() ||
        String(req.body.name).trim().length > 120)
    )
      return res.status(422).json({
        success: false,
        message: "A group name of 1-120 characters is required",
      });
    const conversationId = await Chat.createConversation(req.user.user_id, {
      type,
      memberIds,
      name: String(req.body.name || "").trim(),
      description: String(req.body.description || "")
        .trim()
        .slice(0, 500),
    });
    req.app.locals.chatSocket?.addUsersToConversation(
      [req.user.user_id, ...memberIds],
      conversationId,
    );
    res
      .status(201)
      .json({ success: true, data: { conversation_id: conversationId } });
  } catch (error) {
    fail(res, error);
  }
};

exports.list = async (req, res) => {
  try {
    res.json({
      success: true,
      data: await Chat.listConversations(req.user.user_id),
    });
  } catch (error) {
    fail(res, error);
  }
};

exports.messages = async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const before = req.query.before_id ? Number(req.query.before_id) : null;
    res.json({
      success: true,
      data: await Chat.messages(
        req.user.user_id,
        Number(req.params.id),
        before,
        limit,
      ),
    });
  } catch (error) {
    fail(res, error);
  }
};

exports.send = async (req, res) => {
  try {
    const messageType = req.body.message_type || "text";
    const body = typeof req.body.body === "string" ? req.body.body.trim() : "";
    if (!["text", "image", "file"].includes(messageType))
      return res
        .status(422)
        .json({ success: false, message: "Invalid message_type" });
    if (messageType === "text" && (!body || body.length > 5000))
      return res.status(422).json({
        success: false,
        message: "Text messages must contain 1-5000 characters",
      });
    if (messageType !== "text" && !req.body.attachment_url)
      return res
        .status(422)
        .json({ success: false, message: "attachment_url is required" });
    const reference = parseVoiceReference(req.body.attachment_url);
    const declaredAudio = typeof req.body.attachment_mime_type === "string" && /^audio\//i.test(req.body.attachment_mime_type);
    if (reference || declaredAudio) {
      requireVerifiedVoiceUser(req);
      if (!reference || messageType !== "file" || reference.mime !== req.body.attachment_mime_type ||
          reference.conversationId !== Number(req.params.id) || reference.ownerId !== Number(req.user.user_id)) {
        return res.status(422).json({ success: false, message: "A voice recording uploaded to this conversation is required" });
      }
      const member = await requireVoiceMember(req.user.user_id, reference.conversationId);
      await findVoice(member.company_id, reference);
    }
    const message = await Chat.sendMessage(
      req.user.user_id,
      Number(req.params.id),
      {
        messageType,
        body,
        attachmentUrl: req.body.attachment_url,
        attachmentName: req.body.attachment_name,
        attachmentMimeType: req.body.attachment_mime_type,
        replyTo: req.body.reply_to_message_id
          ? Number(req.body.reply_to_message_id)
          : null,
        clientMessageId: req.body.client_message_id
          ? String(req.body.client_message_id).slice(0, 64)
          : null,
      },
    );
    req.app.locals.chatSocket?.broadcastConversation(Number(req.params.id), {
      type: "message:new",
      data: message,
    });
    res.status(201).json({ success: true, data: message });
  } catch (error) {
    fail(res, error);
  }
};

exports.read = async (req, res) => {
  try {
    const conversationId = Number(req.params.id),
      messageId = Number(req.body.message_id);
    await Chat.markRead(req.user.user_id, conversationId, messageId);
    const event = {
      type: "message:read",
      data: {
        conversation_id: conversationId,
        message_id: messageId,
        user_id: req.user.user_id,
      },
    };
    req.app.locals.chatSocket?.broadcastConversation(conversationId, event);
    res.json({ success: true });
  } catch (error) {
    fail(res, error);
  }
};

exports.deleteMessage = async (req, res) => {
  try {
    const conversationId = Number(req.params.id),
      messageId = Number(req.params.messageId);
    if (!Number.isSafeInteger(messageId) || messageId < 1)
      return res
        .status(422)
        .json({ success: false, message: "Invalid message id" });
    const deleted = await Chat.deleteMessage(
      req.user.user_id,
      conversationId,
      messageId,
    );
    req.app.locals.chatSocket?.broadcastConversation(conversationId, {
      type: "message:deleted",
      data: deleted,
    });
    res.json({ success: true, data: deleted });
  } catch (error) {
    fail(res, error);
  }
};

async function replaceGroupImage(req, imageKey) {
  const conversationId = Number(req.params.id);
  const { previousKey, image_url } = await Chat.setGroupImage(
    req.user.user_id,
    conversationId,
    imageKey,
  );
  if (previousKey && previousKey !== imageKey) {
    deleteFromR2(previousKey).catch((error) =>
      console.error("[Chat] Old group image cleanup failed:", error.message),
    );
  }
  const data = { conversation_id: conversationId, image_url };
  req.app.locals.chatSocket?.broadcastConversation(conversationId, {
    type: "conversation:updated",
    data,
  });
  return data;
}

exports.uploadGroupImage = async (req, res) => {
  try {
    if (!req.file)
      return res
        .status(422)
        .json({ success: false, message: "An image field is required" });
    const conversationId = Number(req.params.id);
    const member = await Chat.assertGroupMember(
      req.user.user_id,
      conversationId,
    );
    let output;
    try {
      output = await sharp(req.file.buffer, {
        animated: false,
        limitInputPixels: 40_000_000,
      })
        .rotate()
        .resize({ width: 512, height: 512, fit: "cover" })
        .webp({ quality: 85 })
        .toBuffer();
    } catch {
      return res.status(422).json({
        success: false,
        message: "The uploaded file is not a valid image",
      });
    }
    const key = `chat/${member.company_id}/groups/${conversationId}/${crypto.randomUUID()}.webp`;
    await uploadToR2(output, key, "image/webp");
    res.json({ success: true, data: await replaceGroupImage(req, key) });
  } catch (error) {
    fail(res, error);
  }
};

exports.removeGroupImage = async (req, res) => {
  try {
    res.json({ success: true, data: await replaceGroupImage(req, null) });
  } catch (error) {
    fail(res, error);
  }
};

exports.deleteMessage = async (req, res) => {
  try {
    const conversationId = Number(req.params.id),
      messageId = Number(req.params.messageId);
    if (!Number.isSafeInteger(messageId) || messageId < 1)
      return res
        .status(422)
        .json({ success: false, message: "Invalid message id" });
    const deleted = await Chat.deleteMessage(
      req.user.user_id,
      conversationId,
      messageId,
    );
    req.app.locals.chatSocket?.broadcastConversation(conversationId, {
      type: "message:deleted",
      data: deleted,
    });
    res.json({ success: true, data: deleted });
  } catch (error) {
    fail(res, error);
  }
};

async function replaceGroupImage(req, imageKey) {
  const conversationId = Number(req.params.id);
  const { previousKey, image_url } = await Chat.setGroupImage(
    req.user.user_id,
    conversationId,
    imageKey,
  );
  if (previousKey && previousKey !== imageKey) {
    deleteFromR2(previousKey).catch((error) =>
      console.error("[Chat] Old group image cleanup failed:", error.message),
    );
  }
  const data = { conversation_id: conversationId, image_url };
  req.app.locals.chatSocket?.broadcastConversation(conversationId, {
    type: "conversation:updated",
    data,
  });
  return data;
}

exports.uploadGroupImage = async (req, res) => {
  try {
    if (!req.file)
      return res
        .status(422)
        .json({ success: false, message: "An image field is required" });
    const conversationId = Number(req.params.id);
    const member = await Chat.assertGroupMember(
      req.user.user_id,
      conversationId,
    );
    let output;
    try {
      output = await sharp(req.file.buffer, {
        animated: false,
        limitInputPixels: 40_000_000,
      })
        .rotate()
        .resize({ width: 512, height: 512, fit: "cover" })
        .webp({ quality: 85 })
        .toBuffer();
    } catch {
      return res
        .status(422)
        .json({
          success: false,
          message: "The uploaded file is not a valid image",
        });
    }
    const key = `chat/${member.company_id}/groups/${conversationId}/${crypto.randomUUID()}.webp`;
    await uploadToR2(output, key, "image/webp");
    res.json({ success: true, data: await replaceGroupImage(req, key) });
  } catch (error) {
    fail(res, error);
  }
};

exports.removeGroupImage = async (req, res) => {
  try {
    res.json({ success: true, data: await replaceGroupImage(req, null) });
  } catch (error) {
    fail(res, error);
  }
};

exports.updateGroup = async (req, res) => {
  try {
    await Chat.updateGroup(req.user.user_id, Number(req.params.id), req.body);
    res.json({ success: true });
  } catch (error) {
    fail(res, error);
  }
};
exports.updateTheme = async (req, res) => {
  try {
    const themes = new Set(["default", "violet", "ocean", "forest", "sunset"]);
    const themeKey = String(req.body.theme_key || "")
      .trim()
      .toLowerCase();
    if (!themes.has(themeKey)) {
      return res
        .status(422)
        .json({ success: false, message: "Invalid chat theme" });
    }
    const conversationId = Number(req.params.id);
    const data = await Chat.setTheme(
      req.user.user_id,
      conversationId,
      themeKey,
    );
    req.app.locals.chatSocket?.broadcastConversation(conversationId, {
      type: "conversation:theme",
      data,
    });
    res.json({ success: true, data });
  } catch (error) {
    fail(res, error);
  }
};
exports.addMembers = async (req, res) => {
  try {
    const memberIds = ids(req.body.member_ids),
      conversationId = Number(req.params.id);
    await Chat.addMembers(req.user.user_id, conversationId, memberIds);
    req.app.locals.chatSocket?.addUsersToConversation(
      memberIds,
      conversationId,
    );
    res.json({ success: true });
  } catch (error) {
    fail(res, error);
  }
};
exports.removeMember = async (req, res) => {
  try {
    const conversationId = Number(req.params.id),
      targetId = Number(req.params.userId);
    await Chat.removeMember(req.user.user_id, conversationId, targetId);
    req.app.locals.chatSocket?.removeUserFromConversation(
      targetId,
      conversationId,
    );
    res.json({ success: true });
  } catch (error) {
    fail(res, error);
  }
};
exports.leave = async (req, res) => {
  try {
    const conversationId = Number(req.params.id);
    await Chat.removeMember(req.user.user_id, conversationId, req.user.user_id);
    req.app.locals.chatSocket?.removeUserFromConversation(
      req.user.user_id,
      conversationId,
    );
    res.json({ success: true });
  } catch (error) {
    fail(res, error);
  }
};
