const http = require("http");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { URL } = require("url");

const HOST = process.env.HOST || "0.0.0.0";
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const downloadRegistry = new Map();

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(payload));
}

function sendFile(response, filePath, contentType) {
  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendJson(response, 500, { error: "Failed to load static asset." });
      return;
    }

    response.writeHead(200, { "Content-Type": contentType });
    response.end(content);
  });
}

function collectRequestBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";

    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1e6) {
        reject(new Error("Request body too large."));
        request.destroy();
      }
    });

    request.on("end", () => resolve(body));
    request.on("error", reject);
  });
}

function isSupportedMediaUrl(value) {
  try {
    const parsedUrl = new URL(value);
    const hostname = parsedUrl.hostname.toLowerCase();

    return (
      hostname.includes("youtube.com") ||
      hostname === "youtu.be" ||
      hostname.includes("instagram.com")
    );
  } catch {
    return false;
  }
}

function findYtDlpCommand() {
  const candidates = [
    { command: "yt-dlp", args: ["--version"] },
    { command: "python3", args: ["-m", "yt_dlp", "--version"] },
  ];

  return new Promise((resolve) => {
    const tryCandidate = (index) => {
      if (index >= candidates.length) {
        resolve(null);
        return;
      }

      const candidate = candidates[index];
      const child = spawn(candidate.command, candidate.args);

      child.on("error", () => tryCandidate(index + 1));
      child.on("exit", (code) => {
        if (code === 0) {
          resolve(candidate);
          return;
        }

        tryCandidate(index + 1);
      });
    };

    tryCandidate(0);
  });
}

async function handleDownload(request, response) {
  let payload;

  try {
    const body = await collectRequestBody(request);
    payload = JSON.parse(body);
  } catch {
    sendJson(response, 400, { error: "Request body must be valid JSON." });
    return;
  }

  const url = typeof payload.url === "string" ? payload.url.trim() : "";

  if (!url || !isSupportedMediaUrl(url)) {
    sendJson(response, 400, {
      error: "Provide a valid YouTube or Instagram URL.",
    });
    return;
  }

  const ytDlp = await findYtDlpCommand();
  if (!ytDlp) {
    sendJson(response, 500, {
      error:
        "yt-dlp is not installed. Install it first, then retry. The app looks for `yt-dlp` or `python3 -m yt_dlp`.",
    });
    return;
  }

  const jobId = crypto.randomUUID();
  const outputDirectory = await fsp.mkdtemp(path.join(os.tmpdir(), "video-downloader-"));
  const outputTemplate = path.join(outputDirectory, "%(title).200B [%(id)s].%(ext)s");
  const args = ytDlp.command === "yt-dlp"
    ? [
        "--no-playlist",
        "--restrict-filenames",
        "--print",
        "after_move:filepath",
        "-o",
        outputTemplate,
        url,
      ]
    : [
        "-m",
        "yt_dlp",
        "--no-playlist",
        "--restrict-filenames",
        "--print",
        "after_move:filepath",
        "-o",
        outputTemplate,
        url,
      ];

  const child = spawn(ytDlp.command, args, {
    cwd: outputDirectory,
  });

  let stdout = "";
  let stderr = "";

  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });

  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  child.on("error", (error) => {
    sendJson(response, 500, {
      error: `Failed to start yt-dlp: ${error.message}`,
    });
  });

  child.on("close", async (code) => {
    if (code !== 0) {
      await fsp.rm(outputDirectory, { recursive: true, force: true });
      sendJson(response, 500, {
        error: stderr.trim() || "yt-dlp failed to download the video.",
      });
      return;
    }

    const downloadedPath = stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .pop();

    if (!downloadedPath) {
      await fsp.rm(outputDirectory, { recursive: true, force: true });
      sendJson(response, 500, {
        error: "yt-dlp completed without returning a file path.",
      });
      return;
    }

    const fileName = path.basename(downloadedPath);
    downloadRegistry.set(jobId, {
      fileName,
      filePath: downloadedPath,
      directory: outputDirectory,
      createdAt: Date.now(),
    });

    sendJson(response, 200, {
      message: "Download completed. Your browser download will start next.",
      downloadId: jobId,
      fileName,
    });
  });
}

function getContentType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".mp4") {
    return "video/mp4";
  }
  if (extension === ".webm") {
    return "video/webm";
  }
  if (extension === ".mkv") {
    return "video/x-matroska";
  }
  if (extension === ".mp3") {
    return "audio/mpeg";
  }
  return "application/octet-stream";
}

async function handleFileDownload(response, downloadId) {
  const record = downloadRegistry.get(downloadId);
  if (!record) {
    sendJson(response, 404, { error: "Download not found or expired." });
    return;
  }

  try {
    await fsp.access(record.filePath, fs.constants.R_OK);
  } catch {
    downloadRegistry.delete(downloadId);
    sendJson(response, 404, { error: "Downloaded file is no longer available." });
    return;
  }

  response.writeHead(200, {
    "Content-Type": getContentType(record.filePath),
    "Content-Disposition": `attachment; filename="${record.fileName.replace(/"/g, "")}"`,
  });

  const stream = fs.createReadStream(record.filePath);
  stream.pipe(response);

  const cleanup = async () => {
    downloadRegistry.delete(downloadId);
    await fsp.rm(record.directory, { recursive: true, force: true });
  };

  stream.on("error", async () => {
    if (!response.headersSent) {
      sendJson(response, 500, { error: "Failed to read the downloaded file." });
    } else {
      response.destroy();
    }
    await cleanup();
  });

  response.on("close", () => {
    cleanup().catch(() => {});
  });
}

const server = http.createServer((request, response) => {
  if (request.method === "GET" && request.url === "/") {
    sendFile(response, path.join(PUBLIC_DIR, "index.html"), "text/html; charset=utf-8");
    return;
  }

  if (request.method === "GET" && request.url === "/styles.css") {
    sendFile(response, path.join(PUBLIC_DIR, "styles.css"), "text/css; charset=utf-8");
    return;
  }

  if (request.method === "POST" && request.url === "/api/download") {
    handleDownload(request, response);
    return;
  }

  if (request.method === "GET" && request.url.startsWith("/api/file/")) {
    const downloadId = request.url.slice("/api/file/".length);
    handleFileDownload(response, downloadId);
    return;
  }

  sendJson(response, 404, { error: "Not found." });
});

server.listen(PORT, HOST, () => {
  console.log(`Server running at http://${HOST}:${PORT}`);
});
