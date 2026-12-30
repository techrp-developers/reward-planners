const fs = require("fs");
const path = require("path");
const { validateMotion } = require("../utils/contentMotion");
const ContentZoneModel = require("../models/contentZoneModel");
const { SPLASH_MANAGER_ROLE } = require("../middleware/splashLinkGuard");
const { getContentImageUrl } = require("../utils/contentPublicUrl");
const { getPublicUrl } = require("../utils/publicUrl");
const { uploadToR2 } = require("../utils/r2upload");
const { deleteFromR2 } = require("../utils/r2delete");
const { copyInR2 } = require("../utils/r2copy");

const UPLOAD_ROOT = path.join(__dirname, "../uploads/content-zone-entries");
const ALLOWED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".gif", ".webp"];

// Server-side cap on images per Offers Banner campaign - keep in sync with the
// multer maxCount values in routes/contentRoutes.js.
const MAX_OFFER_IMAGES = 10;
const IMAGE_GALLERY_ZONES = [
  "offers_banner",
  "promotional_banner",
  "brand_promotional_banner",
];

const supportsImageGallery = (zone) => IMAGE_GALLERY_ZONES.includes(zone);
const getEntryImageUrl = getContentImageUrl;

const cleanupTempFile = (file) => {
  // Kept for compatibility with requests already processed by the former disk
  // uploader during a rolling deployment. New memory uploads have no file.path.
  if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
};

const cleanupTempFiles = (files) => {
  (files || []).forEach(cleanupTempFile);
};

// Stores only the R2 object key in MySQL; API responses turn it into a CDN URL.
const uploadEntryImage = async (id, file) => {
  if (!file.mimetype.startsWith("image/")) {
    cleanupTempFile(file);
    const error = new Error("Invalid image file");
    error.statusCode = 400;
    throw error;
  }

  const rawExtension = path.extname(file.originalname).toLowerCase();
  const extension = ALLOWED_EXTENSIONS.includes(rawExtension)
    ? rawExtension
    : ".jpg";
  const filename = `content-${Date.now()}-${Math.random().toString(36).substring(2, 8)}${extension}`;

  const key = `public/content-zone-entries/${id}/${filename}`;
  const buffer = file.buffer || fs.readFileSync(file.path);
  await uploadToR2(buffer, key, file.mimetype);
  cleanupTempFile(file);
  return key;
};

// Uploads each file for a campaign in order, inserting one content_zone_entry_images
// row per file with an incrementing sort_order starting at sortOrderStart.
const saveOfferImages = async (contentId, files, sortOrderStart) => {
  const created = [];
  let sortOrder = sortOrderStart;

  for (const file of files) {
    const imageUrl = await uploadEntryImage(contentId, file);
    created.push(
      await ContentZoneModel.createEntryImage(contentId, imageUrl, sortOrder),
    );
    sortOrder += 1;
  }

  return created;
};

const assertWithinOfferImageLimit = (existingCount, incomingCount) => {
  if (existingCount + incomingCount > MAX_OFFER_IMAGES) {
    const error = new Error(
      `You can have at most ${MAX_OFFER_IMAGES} images per Offers Banner campaign`,
    );
    error.statusCode = 400;
    throw error;
  }
};

const parseTargetIds = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
};

const validateTargets = async (body) => {
  if (!body.target_type) return;

  if (["product", "service"].includes(body.target_type)) {
    const ids = parseTargetIds(body.target_ids);
    if (ids.length) {
      await Promise.all(
        ids.map((id) => ContentZoneModel.validateTarget(body.target_type, id)),
      );
      return;
    }
  }

  await ContentZoneModel.validateTarget(body.target_type, body.target_id);
};

const appendBannerImages = async (entry, files) => {
  const rows = await ContentZoneModel.getAllImagesByContentId(entry.content_id);
  const preserveSingleImage =
    entry.zone === "promotional_banner" && !rows.length && entry.image_url;

  assertWithinOfferImageLimit(
    rows.length + (preserveSingleImage ? 1 : 0),
    files.length,
  );

  let nextOrder = rows.reduce(
    (next, row) => Math.max(next, Number(row.sort_order) + 1),
    0,
  );

  if (preserveSingleImage) {
    await ContentZoneModel.createEntryImage(
      entry.content_id,
      entry.image_url,
      nextOrder++,
    );
  }

  return saveOfferImages(entry.content_id, files, nextOrder);
};

// Removes a locally stored content image given its stored relative path (e.g. /uploads/content-zone-entries/4/old.jpg).
// Ignores anything that isn't one of our own local paths (legacy R2 keys, absolute URLs, etc).
const deleteEntryImageAsset = async (storedPath) => {
  if (!storedPath || /^https?:\/\//i.test(storedPath)) return;
  if (!storedPath.startsWith("/uploads/content-zone-entries/")) {
    await deleteFromR2(storedPath);
    return;
  }

  const uploadsRoot = path.join(__dirname, "../uploads");
  const absolutePath = path.join(
    uploadsRoot,
    storedPath.replace(/^\/uploads[\\/]/, ""),
  );

  // Guard against path traversal - resolved path must stay inside the content-zone-entries dir.
  if (!absolutePath.startsWith(UPLOAD_ROOT)) return;

  if (fs.existsSync(absolutePath)) {
    fs.unlinkSync(absolutePath);
  }
};

// Copies a locally stored content image into another campaign's directory (used by duplicateEntry).
// Returns the new relative path, or null if the source isn't a local file we can find.
const copyContentImageFile = (sourceRelativePath, targetContentId) => {
  if (
    !sourceRelativePath ||
    !sourceRelativePath.startsWith("/uploads/content-zone-entries/")
  )
    return null;

  const uploadsRoot = path.join(__dirname, "../uploads");
  const sourceAbsolute = path.join(
    uploadsRoot,
    sourceRelativePath.replace(/^\/uploads[\\/]/, ""),
  );

  if (!sourceAbsolute.startsWith(UPLOAD_ROOT) || !fs.existsSync(sourceAbsolute))
    return null;

  const extension = path.extname(sourceAbsolute) || ".jpg";
  const filename = `content-${Date.now()}-${Math.random().toString(36).substring(2, 8)}${extension}`;

  const targetDir = path.join(UPLOAD_ROOT, String(targetContentId));
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  fs.copyFileSync(sourceAbsolute, path.join(targetDir, filename));

  return `/uploads/content-zone-entries/${targetContentId}/${filename}`;
};

const withPublicImageUrl = (entry) => {
  if (!entry) return entry;
  if (entry.content_type !== "image" || !entry.image_url) {
    return {
      ...entry,
      image_url: entry.content_type === "image" ? entry.image_url : null,
    };
  }
  return { ...entry, image_url: getEntryImageUrl(entry.image_url) };
};

// Gallery campaigns carry multiple images; other zones keep
// using image_url alone and is returned untouched. Falls back to wrapping the
// single image_url in a one-item array for campaigns created before this
// feature existed, so old records keep rendering without a backfill.
const withOffersImages = async (entry, { includeInactive = false } = {}) => {
  if (
    !entry ||
    !supportsImageGallery(entry.zone) ||
    entry.content_type !== "image"
  )
    return entry;

  const allImages =
    includeInactive || entry.zone === "brand_promotional_banner"
      ? await ContentZoneModel.getAllImagesByContentId(entry.content_id)
      : null;
  const rows = allImages
    ? allImages
        .filter((row) => includeInactive || Number(row.is_active) === 1)
        .sort((a, b) => a.sort_order - b.sort_order || a.image_id - b.image_id)
    : await ContentZoneModel.getImagesByContentId(entry.content_id);

  const images = rows.length
    ? rows.map((row) => ({
        image_id: row.image_id,
        content_id: row.content_id,
        image_url: getEntryImageUrl(row.image_url),
        sort_order: row.sort_order,
        is_active: row.is_active,
        target_type: row.target_type || null,
        target_id: row.target_id ?? null,
        target_ids: parseTargetIds(row.target_ids),
      }))
    : entry.image_url && !allImages?.length
      ? [
          {
            image_id: null,
            content_id: entry.content_id,
            image_url: entry.image_url,
            sort_order: 0,
            is_active: 1,
          },
        ]
      : [];

  return {
    ...entry,
    image_url:
      allImages?.length && !rows.length && !includeInactive
        ? null
        : entry.image_url,
    images,
  };
};

// List view prefers a lightweight image_count over the full images[] payload.
const withOffersImageCount = async (entry) => {
  if (
    !entry ||
    !supportsImageGallery(entry.zone) ||
    entry.content_type !== "image"
  )
    return entry;

  const rows = await ContentZoneModel.getImagesByContentId(entry.content_id);
  const thumbnail = entry.module === "mobile_dashboard" && rows[0]?.image_url
    ? getEntryImageUrl(rows[0].image_url)
    : entry.image_url;
  return { ...entry, image_url: thumbnail, image_count: rows.length || (thumbnail ? 1 : 0) };
};

const dashboardImageSpec = require("../utils/dashboardImageSpec");

const hydrateEntry = async (entry) => {
  const result = await withOffersImages(withPublicImageUrl(entry));
  const spec = dashboardImageSpec(result);
  if (!spec) return result;
  return {
    ...result,
    image_spec: {
      recommended_width: spec.recommendedWidth,
      recommended_height: spec.recommendedHeight,
      recommended_ratio: spec.recommendedRatio,
      recommended_ratio_label: spec.recommendedRatioLabel,
      formats: spec.formats,
      max_file_size: spec.maxFileSize,
    },
  };
};
const hydrateEntryForList = async (entry) =>
  withOffersImageCount(withPublicImageUrl(entry));

class ContentController {
  async productSelections(req, res, next) {
    try {
      const data = await ContentZoneModel.productSelections({
        search: String(req.query.search || "").trim().slice(0, 255),
        page: Number(req.query.page),
        includeSplash: [SPLASH_MANAGER_ROLE, "marketing_manager"].includes(req.user.role),
      });
      res.set("Cache-Control", "private, no-store").json({ success: true, data });
    } catch (error) { next(error); }
  }

  //   =========================== Admin: Manage Content table ===========================

  async listEntries(req, res) {
    try {
      const { module, zone, status, search, sortBy, sortDir, page, pageSize } =
        req.query;

      const result = await ContentZoneModel.getEntries({
        module,
        zone,
        status,
        search,
        sortBy,
        sortDir,
        page,
        pageSize,
      });

      return res.json({
        success: true,
        message: "Content entries fetched successfully",
        data: {
          ...result,
          entries: await Promise.all(
            result.entries.map((entry) => hydrateEntryForList(entry)),
          ),
        },
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  async getTargetOptions(req, res) {
    try {
      const data = await ContentZoneModel.getTargetOptions(
        req.query.type,
        req.query.search,
        req.query.selected_id,
      );
      return res.json({
        success: true,
        message: "Content targets fetched successfully",
        data,
      });
    } catch (err) {
      return res
        .status(err.statusCode || 500)
        .json({ success: false, message: err.message });
    }
  }

  //   =========================== Admin: open Edit form ===========================

  async getEntry(req, res) {
    try {
      const entry = await ContentZoneModel.getEntryById(req.params.id);

      return res.json({
        success: true,
        message: "Content entry fetched successfully",
        data: await withOffersImages(withPublicImageUrl(entry), {
          includeInactive: true,
        }),
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  //   =========================== Admin: Save as Draft / Publish ===========================

  async createEntry(req, res) {
    const imageFile = req.files?.image?.[0] || null;
    const offerFiles = [
      ...(req.files?.images || []),
      ...(req.files?.["images[]"] || []),
    ];

    try {
      const body = { ...req.body };
      validateMotion(body, body.zone);
      body.is_published =
        body.is_published === "true" || body.is_published === true;
      body.target_type = body.target_type || null;
      await validateTargets(body);

      if (
        offerFiles.length &&
        !supportsImageGallery(body.zone)
      ) {
        cleanupTempFile(imageFile);
        cleanupTempFiles(offerFiles);
        return res.status(400).json({
          success: false,
          message:
            "Multiple images are only supported for promotional and offers banners",
        });
      }

      // Conflict check only matters for a published (scheduled/active) entry.
      if (body.is_published) {
        const startAt = body.start_at || new Date();
        const conflicts = await ContentZoneModel.findConflicts(
          body.module,
          body.zone,
          startAt,
          body.end_at,
        );

        if (conflicts.length && body.force_publish !== "true") {
          cleanupTempFile(imageFile);
          cleanupTempFiles(offerFiles);
          return res.status(409).json({
            success: false,
            message:
              "This entry overlaps with an existing published entry for the same zone.",
            data: { conflicts },
          });
        }
      }

      body.created_by_name = req.user?.email || null;

      const entry = await ContentZoneModel.createEntry(body, {
        hasImageFile: !!imageFile || !!offerFiles.length,
      });

      let imageUrl = null;

      if (imageFile) {
        imageUrl = await uploadEntryImage(entry.content_id, imageFile);
        await ContentZoneModel.updateEntryImage(entry.content_id, imageUrl);
      }

      if (offerFiles.length) {
        await appendBannerImages(
          { ...entry, image_url: imageUrl || entry.image_url },
          offerFiles,
        );
      }

      return res.status(201).json({
        success: true,
        message: body.is_published
          ? "Content published successfully"
          : "Content saved as draft",
        data: await hydrateEntry({
          ...entry,
          image_url: imageUrl || entry.image_url,
        }),
      });
    } catch (err) {
      cleanupTempFile(imageFile);
      cleanupTempFiles(offerFiles);
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  //   =========================== Admin: Edit + save ===========================

  async updateEntry(req, res) {
    const imageFile = req.files?.image?.[0] || null;
    const offerFiles = [
      ...(req.files?.images || []),
      ...(req.files?.["images[]"] || []),
    ];

    try {
      const { id } = req.params;
      const existing = await ContentZoneModel.getEntryById(id);
      const body = { ...req.body };
      validateMotion(body, existing.zone);
      if (body.target_type !== undefined || body.target_id !== undefined || body.target_ids !== undefined) {
        body.target_type = body.target_type === undefined ? existing.target_type : body.target_type || null;
        await validateTargets({ ...existing, ...body });
      }

      if (
        offerFiles.length &&
        !supportsImageGallery(existing.zone)
      ) {
        cleanupTempFile(imageFile);
        cleanupTempFiles(offerFiles);
        return res.status(400).json({
          success: false,
          message:
            "Multiple images are only supported for promotional and offers banners",
        });
      }

      if (body.is_published !== undefined) {
        body.is_published =
          body.is_published === "true" || body.is_published === true;
      }

      if (body.is_published) {
        const startAt = body.start_at || existing.start_at || new Date();
        const endAt = body.end_at !== undefined ? body.end_at : existing.end_at;
        const conflicts = await ContentZoneModel.findConflicts(
          existing.module,
          existing.zone,
          startAt,
          endAt,
          id,
        );

        if (conflicts.length && body.force_publish !== "true") {
          cleanupTempFile(imageFile);
          cleanupTempFiles(offerFiles);
          return res.status(409).json({
            success: false,
            message:
              "This entry overlaps with an existing published entry for the same zone.",
            data: { conflicts },
          });
        }
      }

      let imageUrl = null;
      const previousImageKey =
        existing.content_type === "image" ? existing.image_url : null;

      if (imageFile) {
        imageUrl = await uploadEntryImage(id, imageFile);
        body.content_type = "image";
        body.image_url = imageUrl;
      }

      const entry = await ContentZoneModel.updateEntry(id, body);

      if (imageUrl && previousImageKey) {
        try {
          await deleteEntryImageAsset(previousImageKey);
        } catch (err) {
          console.error("OLD CONTENT IMAGE DELETE ERROR", err);
        }
      }

      // Additive - existing offer images are left untouched, new ones are appended after them.
      if (offerFiles.length) {
        await appendBannerImages(entry, offerFiles);
      }

      return res.json({
        success: true,
        message: "Content entry updated successfully",
        data: await hydrateEntry(entry),
      });
    } catch (err) {
      cleanupTempFile(imageFile);
      cleanupTempFiles(offerFiles);
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  //   =========================== Admin: Duplicate ===========================

  async duplicateEntry(req, res) {
    try {
      const original = await ContentZoneModel.getEntryById(req.params.id);
      let entry = await ContentZoneModel.duplicateEntry(req.params.id);

      if (original.image_url) {
        const copiedMainImage = await copyContentImageFile(
          original.image_url,
          entry.content_id,
        );
        if (copiedMainImage)
          await ContentZoneModel.updateEntryImage(
            entry.content_id,
            copiedMainImage,
          );
      }

      if (supportsImageGallery(original.zone)) {
        const originalImages = await ContentZoneModel.getImagesByContentId(
          original.content_id,
        );

        for (const image of originalImages) {
          const copiedPath = await copyContentImageFile(
            image.image_url,
            entry.content_id,
          );
          if (copiedPath) {
            const copiedImage = await ContentZoneModel.createEntryImage(
              entry.content_id,
              copiedPath,
              image.sort_order,
            );
            if (image.target_type) await ContentZoneModel.updateImageTarget(entry.content_id, copiedImage.image_id, image);
          }
        }
      }

      entry = await ContentZoneModel.getEntryById(entry.content_id);

      return res.status(201).json({
        success: true,
        message: "Content entry duplicated successfully",
        data: await hydrateEntry(entry),
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  //   =========================== Admin: Deactivate Now ===========================

  async deactivateNow(req, res) {
    try {
      const entry = await ContentZoneModel.deactivateNow(req.params.id);

      return res.json({
        success: true,
        message: "Content entry deactivated - zone reverts to Default",
        data: await hydrateEntry(entry),
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  //   =========================== Admin: Delete ===========================

  async deleteEntry(req, res) {
    try {
      const entry = await ContentZoneModel.getEntryById(req.params.id);

      // Fetch (and remove) every child image row up front - ON DELETE CASCADE would
      // also clear them, but we need the rows in hand to delete their physical files.
      const childImages = supportsImageGallery(entry.zone)
        ? await ContentZoneModel.deleteImagesByContentId(entry.content_id)
        : [];

      const result = await ContentZoneModel.deleteEntry(req.params.id);

      if (entry.content_type === "image" && entry.image_url) {
        try {
          await deleteEntryImageAsset(entry.image_url);
        } catch (err) {
          console.error("CONTENT IMAGE DELETE ERROR", err);
        }
      }

      for (const image of childImages) {
        try {
          await deleteEntryImageAsset(image.image_url);
        } catch (err) {
          console.error("OFFER IMAGE DELETE ERROR", err);
        }
      }

      return res.json({
        success: true,
        message: "Content entry deleted successfully",
        data: result,
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  //   =========================== Admin: Offers Banner - manage campaign images ===========================

  async addEntryImages(req, res) {
    const files = req.files || [];

    try {
      const { id } = req.params;
      const entry = await ContentZoneModel.getEntryById(id);

      if (!supportsImageGallery(entry.zone)) {
        cleanupTempFiles(files);
        return res.status(400).json({
          success: false,
          message:
            "Multiple images are only supported for promotional and offers banners",
        });
      }

      if (!files.length) {
        return res.status(400).json({
          success: false,
          message: "At least one image file is required",
        });
      }

      const created = await appendBannerImages(entry, files);

      return res.status(201).json({
        success: true,
        message: "Offer images added successfully",
        data: created.map((image) => ({
          ...image,
          image_url: getContentImageUrl(image.image_url),
        })),
      });
    } catch (err) {
      cleanupTempFiles(files);
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  async getDiscountRule(req, res) {
    try { return res.json({ success: true, data: await ContentZoneModel.getDiscountRule(req.params.id) }); }
    catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
  }

  async saveDiscountRule(req, res) {
    try { return res.json({ success: true, data: await ContentZoneModel.saveDiscountRule(req.params.id, req.body.discount_type, req.body.discount_value) }); }
    catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
  }

  async getProductPricing(req, res) {
    try { return res.json({ success: true, data: await ContentZoneModel.getPricingVariants(req.params.id) }); }
    catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
  }

  async saveProductPricing(req, res) {
    try {
      await ContentZoneModel.saveVariantPrice(req.params.id, req.params.variantId, req.body.offer_price);
      return res.json({ success: true });
    } catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
  }

  async getServicePricing(req, res) {
    try { return res.json({ success: true, data: await ContentZoneModel.getServicePricingVariants(req.params.id) }); }
    catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
  }

  async saveServicePricing(req, res) {
    try {
      await ContentZoneModel.saveServiceVariantPrice(req.params.id, req.params.variantId, req.body.offer_price);
      return res.json({ success: true });
    } catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
  }

  async getBundlePricing(req, res) {
    try { return res.json({ success: true, data: await ContentZoneModel.getServiceBundlePricing(req.params.id) }); }
    catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
  }

  async saveBundlePricing(req, res) {
    try {
      await ContentZoneModel.saveServiceBundlePrice(req.params.id, req.params.bundleId, req.body.offer_price);
      return res.json({ success: true });
    } catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
  }

  async updateImageTarget(req, res) {
    try {
      const image = await ContentZoneModel.updateImageTarget(req.params.id, req.params.imageId, req.body);
      return res.json({ success: true, data: { ...image, image_url: getEntryImageUrl(image.image_url) } });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: error.message });
    }
  }

  async deleteEntryImage(req, res) {
    try {
      const { id, imageId } = req.params;
      const image = await ContentZoneModel.getImageById(imageId);

      if (Number(image.content_id) !== Number(id)) {
        const error = new Error("Offer image not found");
        error.statusCode = 404;
        throw error;
      }

      await ContentZoneModel.deleteEntryImage(imageId);

      try {
        await deleteEntryImageAsset(image.image_url);
      } catch (err) {
        console.error("OFFER IMAGE DELETE ERROR", err);
      }

      return res.json({
        success: true,
        message: "Offer image removed successfully",
        data: { image_id: Number(imageId) },
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  async deactivateEntryImage(req, res) {
    try {
      const { id, imageId } = req.params;
      const image = await ContentZoneModel.getImageById(imageId);

      if (Number(image.content_id) !== Number(id)) {
        const error = new Error("Offer image not found");
        error.statusCode = 404;
        throw error;
      }

      const updated = await ContentZoneModel.deactivateEntryImage(imageId);

      return res.json({
        success: true,
        message: "Offer image deactivated successfully",
        data: { ...updated, image_url: getEntryImageUrl(updated.image_url) },
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  async activateEntryImage(req, res) {
    try {
      const { id, imageId } = req.params;
      const image = await ContentZoneModel.getImageById(imageId);

      if (Number(image.content_id) !== Number(id)) {
        const error = new Error("Offer image not found");
        error.statusCode = 404;
        throw error;
      }

      const updated = await ContentZoneModel.activateEntryImage(imageId);

      return res.json({
        success: true,
        message: "Offer image activated successfully",
        data: { ...updated, image_url: getEntryImageUrl(updated.image_url) },
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  async reorderEntryImages(req, res) {
    try {
      const { id } = req.params;
      const images = Array.isArray(req.body?.images) ? req.body.images : [];

      if (!images.length) {
        return res.status(400).json({
          success: false,
          message: "images array is required",
        });
      }

      const rows = await ContentZoneModel.reorderEntryImages(id, images);

      return res.json({
        success: true,
        message: "Offer images reordered successfully",
        data: rows.map((row) => ({
          ...row,
          image_url: getContentImageUrl(row.image_url),
        })),
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  //   =========================== Public: what the storefront/app renders ===========================

  async getResolvedNavbar(req, res) {
    try {
      const data = await ContentZoneModel.resolveNavbarModules();

      const resolved = {};
      for (const moduleName of Object.keys(data)) {
        resolved[moduleName] = await hydrateEntry(data[moduleName]);
      }

      return res.json({
        success: true,
        message: "Resolved navbar content fetched successfully",
        data: resolved,
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }

  async getResolvedZones(req, res) {
    try {
      const data = await ContentZoneModel.resolveAllZones(req.params.module);

      const resolved = {};
      for (const zone of Object.keys(data)) {
        resolved[zone] = await hydrateEntry(data[zone]);
      }

      return res.json({
        success: true,
        message: "Resolved content zones fetched successfully",
        data: resolved,
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        message: err.message,
      });
    }
  }
}

module.exports = new ContentController();
