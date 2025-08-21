require("dotenv").config();
const express = require("express");
const multer = require("multer");
const {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
  PutObjectCommand,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { Readable } = require("stream");

// Validate required environment variables
const requiredEnvVars = ["AWS_REGION", "S3_BUCKET"];
const missingVars = requiredEnvVars.filter((varName) => !process.env[varName]);

if (missingVars.length > 0) {
  console.error("❌ Missing required environment variables:");
  missingVars.forEach((varName) => console.error(`   - ${varName}`));
  console.error("\nPlease create a .env file with the required variables.");
  console.error("See .env.example for reference.");
  process.exit(1);
}

// Check for AWS credentials
if (!process.env.AWS_ACCESS_KEY_ID && !process.env.AWS_SECRET_ACCESS_KEY) {
  console.warn("⚠️  AWS credentials not found in environment variables.");
  console.warn("Make sure you have AWS credentials configured via:");
  console.warn(
    "   - AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY environment variables"
  );
  console.warn("   - AWS CLI configuration (~/.aws/credentials)");
  console.warn("   - IAM role (if running on EC2)");
}

const app = express();
const port = process.env.PORT || 3000;

// Serve static files from public directory
app.use(express.static("public"));

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit
  },
});

const s3 = new S3Client({
  region: process.env.AWS_REGION,
  // If AWS creds are in env or ~/.aws/credentials, SDK will pick them up automatically
});

const BUCKET = process.env.S3_BUCKET;
const DEFAULT_PREFIX = process.env.DEFAULT_PREFIX || "";

/**
 * GET /
 * Root endpoint with service information
 */

app.get("/healthz", (_req, res) => res.json({ status: "ok" }));
app.get("/", (req, res) => {
  res.json({
    service: "S3 Reader",
    version: "1.0.0",
    bucket: BUCKET,
    region: process.env.AWS_REGION,
    endpoints: {
      list: "/list?prefix=optional-folder-path",
      file: "/file?key=path/to/file.json",
      signedUrl: "/signed-url?key=path/to/file.jpg",
    },
    examples: {
      list: `http://localhost:${port}/list?prefix=products/`,
      file: `http://localhost:${port}/file?key=products/sample.json`,
      download: `http://localhost:${port}/file?key=products/image.jpg&download=true`,
    },
  });
});

/**
 * Helper: stream S3 Body to string (for small text/JSON files).
 */
async function streamToString(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf-8");
}

/**
 * GET /list?prefix=products/
 * Lists objects under a given prefix (a “folder” in S3 terms).
 */
app.get("/list", async (req, res) => {
  const Prefix = req.query.prefix || "";
  try {
    const result = [];
    let ContinuationToken;

    do {
      const out = await s3.send(
        new ListObjectsV2Command({
          Bucket: BUCKET,
          Prefix: Prefix || undefined,
          ContinuationToken,
          MaxKeys: 1000,
        })
      );
      (out.Contents || []).forEach((o) =>
        result.push({ key: o.Key, size: o.Size, lastModified: o.LastModified })
      );
      ContinuationToken = out.IsTruncated
        ? out.NextContinuationToken
        : undefined;
    } while (ContinuationToken);

    res.json({
      bucket: BUCKET,
      prefix: Prefix || "root",
      count: result.length,
      objects: result,
    });
  } catch (err) {
    console.error(err);
    res
      .status(500)
      .json({ error: "Failed to list objects", details: err.message });
  }
});

/**
 * GET /file?key=products/sample.json
 * Streams an S3 file back to the client.
 * If Content-Type is JSON or the key ends with .json, it parses & returns JSON.
 * Add `download=true` to force download.
 */
//example: http://localhost:3000/file?key=products/sample.json
//example: http://localhost:3000/file?key=products/sample.json&download=true
app.get("/file", async (req, res) => {
  const Key = req.query.key;
  const download = String(req.query.download || "false") === "true";

  if (!Key)
    return res.status(400).json({ error: "Query param 'key' is required" });

  try {
    const { Body, ContentType, ContentLength, Metadata } = await s3.send(
      new GetObjectCommand({ Bucket: BUCKET, Key })
    );

    // For direct download
    if (download) {
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${Key.split("/").pop()}"`
      );
    }

    // If JSON, parse and send as JSON
    const isJson =
      (ContentType && ContentType.includes("application/json")) ||
      Key.endsWith(".json");
    if (isJson) {
      const text = await streamToString(Body);
      try {
        const json = JSON.parse(text);
        return res.json({
          key: Key,
          contentType: ContentType || "application/json",
          metadata: Metadata,
          data: json,
        });
      } catch {
        // Not valid JSON—just return as text
        return res.type("application/json").send(text);
      }
    }

    // Otherwise, pipe as binary (image, pdf, etc.)
    if (ContentType) res.type(ContentType);
    if (ContentLength)
      res.setHeader("Content-Length", ContentLength.toString());

    // Body is a readable stream in SDK v3
    Readable.from(Body).pipe(res);
  } catch (err) {
    console.error(err);
    res
      .status(404)
      .json({ error: "File not found or unreadable", details: err.message });
  }
});

/**
 * OPTIONAL: GET /signed-url?key=products/image.png
 * Returns a short-lived presigned URL for direct browser download (or for frontend apps).
 */
//example: http://localhost:3000/signed-url?key=products/sample.json
app.get("/signed-url", async (req, res) => {
  const Key = req.query.key;
  if (!Key)
    return res.status(400).json({ error: "Query param 'key' is required" });

  try {
    const url = await getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket: BUCKET, Key }),
      { expiresIn: 60 } // seconds
    );
    res.json({ key: Key, url, expiresIn: 60 });
  } catch (err) {
    console.error(err);
    res
      .status(500)
      .json({ error: "Failed to create signed URL", details: err.message });
  }
});

/**
 * POST /upload
 * Upload a file to S3 bucket
 */
app.post("/upload", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const { originalname, buffer, mimetype } = req.file;
    const prefix = req.body.prefix || DEFAULT_PREFIX;
    const key = prefix ? `${prefix}${originalname}` : originalname;

    // const key =
    //   req.body.key || (prefix ? `${prefix}${originalname}` : originalname);

    const uploadParams = {
      Bucket: BUCKET,
      Key: key,
      Body: buffer,
      ContentType: mimetype,
    };

    await s3.send(new PutObjectCommand(uploadParams));

    res.json({
      success: true,
      message: "File uploaded successfully",
      key: key,
      size: buffer.length,
      folder: prefix || "root",
    });
  } catch (err) {
    console.error("Upload error:", err);
    res.status(500).json({
      error: "Failed to upload file",
      details: err.message,
    });
  }
});

// POST /upload-multiple
app.post("/upload-multiple", upload.array("files", 10), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0)
      return res.status(400).json({ error: "No files uploaded" });

    const prefix = req.body.prefix || "";
    const cleanPrefix = prefix ? prefix.replace(/^\/+|\/+$/g, "") + "/" : "";

    const results = [];
    for (const file of req.files) {
      const key = cleanPrefix
        ? `${cleanPrefix}${file.originalname}`
        : file.originalname;

      await s3.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: key,
          Body: file.buffer,
          ContentType: file.mimetype,
        })
      );

      results.push({ key, originalName: file.originalname });
    }

    res.json({
      success: true,
      message: `Uploaded ${results.length} files successfully`,
      uploaded: results,
      folder: cleanPrefix || "root",
    });
  } catch (err) {
    console.error("Multiple upload error:", err);
    res
      .status(500)
      .json({ error: "Failed to upload files", details: err.message });
  }
});
// POST /upload-single
app.post("/upload-single", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });

    const prefix = req.body.prefix || "";
    const cleanPrefix = prefix ? prefix.replace(/^\/+|\/+$/g, "") + "/" : "";
    const key = cleanPrefix
      ? `${cleanPrefix}${req.file.originalname}`
      : req.file.originalname;

    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: req.file.buffer,
        ContentType: req.file.mimetype,
      })
    );

    res.json({
      success: true,
      message: "File uploaded successfully",
      key: key,
      folder: cleanPrefix || "root",
    });
  } catch (err) {
    console.error("Single upload error:", err);
    res
      .status(500)
      .json({ error: "Failed to upload file", details: err.message });
  }
});

app.listen(port, () => {
  console.log(`🚀 S3 Reader server started successfully!`);
  console.log(`📍 Server running on: http://localhost:${port}`);
  console.log(`📦 S3 Bucket: ${BUCKET}`);
  console.log(`🌍 AWS Region: ${process.env.AWS_REGION}`);
  console.log(`\n📋 Available endpoints:`);
  console.log(`   GET / - Service information`);
  console.log(`   GET /list?prefix=path - List objects in bucket`);
  console.log(`   GET /file?key=path - Get file content`);
  console.log(`   GET /signed-url?key=path - Get presigned URL`);
  console.log(`\n💡 Try: http://localhost:${port}/`);
});
