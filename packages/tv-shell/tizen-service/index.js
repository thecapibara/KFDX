"use strict";

var http = require("http");
var https = require("https");
var url = require("url");
var zlib = require("zlib");

var PORT = 18421;
var HOST = "127.0.0.1";
var MAX_REDIRECTS = 5;
var MAX_BODY_BYTES = 6 * 1024 * 1024;
var REQ_TIMEOUT_MS = 15000;
var UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

var server = null;
var cookieJar = {};

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "X-KFDX-Final-Url");
}

function saveCookies(hostname, setCookieHeaders) {
  if (!setCookieHeaders || !setCookieHeaders.length) return;
  if (!cookieJar[hostname]) cookieJar[hostname] = {};
  var jar = cookieJar[hostname];
  for (var i = 0; i < setCookieHeaders.length; i++) {
    var line = String(setCookieHeaders[i] || "");
    var pair = line.split(";")[0];
    var eq = pair.indexOf("=");
    if (eq > 0) {
      var k = pair.slice(0, eq).trim();
      var v = pair.slice(eq + 1).trim();
      jar[k] = v;
    }
  }
}

function getCookieHeader(hostname) {
  var jar = cookieJar[hostname];
  if (!jar) return "";
  var parts = [];
  for (var k in jar) {
    if (Object.prototype.hasOwnProperty.call(jar, k)) {
      parts.push(k + "=" + jar[k]);
    }
  }
  return parts.join("; ");
}

function originOf(targetUrl) {
  try {
    var parsed = url.parse(targetUrl);
    return parsed.protocol + "//" + parsed.host + "/";
  } catch (e) {
    return "";
  }
}

function fetchTarget(targetUrl, method, extraHeaders, bodyBuf, redirectsLeft, cb) {
  var parsed;
  try {
    parsed = url.parse(targetUrl);
  } catch (e) {
    return cb(e);
  }
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
    return cb(new Error("Unsupported protocol"));
  }

  var isHttps = parsed.protocol === "https:";
  var mod = isHttps ? https : http;
  var reqHeaders = {
    "User-Agent": UA,
    "Accept-Encoding": "gzip, deflate",
    Referer: originOf(targetUrl),
  };

  if (extraHeaders && typeof extraHeaders === "object") {
    for (var k in extraHeaders) {
      if (!Object.prototype.hasOwnProperty.call(extraHeaders, k)) continue;
      var low = k.toLowerCase();
      if (low === "x-rdx-referer") {
        reqHeaders.Referer = String(extraHeaders[k]);
      } else if (low !== "host" && low !== "content-length" && low !== "accept-encoding") {
        reqHeaders[k] = String(extraHeaders[k]);
      }
    }
  }

  var cookieHeader = getCookieHeader(parsed.hostname);
  if (cookieHeader && !reqHeaders.Cookie && !reqHeaders.cookie) {
    reqHeaders.Cookie = cookieHeader;
  }

  if (bodyBuf && bodyBuf.length > 0) {
    reqHeaders["Content-Length"] = String(bodyBuf.length);
  }

  var opts = {
    hostname: parsed.hostname,
    port: parsed.port || (isHttps ? 443 : 80),
    path: (parsed.pathname || "/") + (parsed.search || ""),
    method: method || "GET",
    headers: reqHeaders,
    timeout: REQ_TIMEOUT_MS,
  };

  var req = mod.request(opts, function (upstream) {
    saveCookies(parsed.hostname, upstream.headers["set-cookie"]);

    var status = upstream.statusCode || 200;
    var loc = upstream.headers.location;
    if (status >= 300 && status < 400 && loc && redirectsLeft > 0) {
      upstream.resume();
      var nextUrl = url.resolve(targetUrl, loc);
      return fetchTarget(nextUrl, "GET", extraHeaders, null, redirectsLeft - 1, cb);
    }

    var enc = String(upstream.headers["content-encoding"] || "").toLowerCase();
    var stream = upstream;
    if (enc === "gzip") {
      stream = upstream.pipe(zlib.createGunzip());
    } else if (enc === "deflate") {
      stream = upstream.pipe(zlib.createInflate());
    }

    var chunks = [];
    var total = 0;
    var finished = false;

    stream.on("data", function (chunk) {
      if (finished) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        finished = true;
        req.destroy();
        return cb(new Error("Response too large"));
      }
      chunks.push(chunk);
    });

    stream.on("end", function () {
      if (finished) return;
      finished = true;
      cb(null, {
        status: status,
        contentType: String(upstream.headers["content-type"] || "text/html; charset=utf-8"),
        finalUrl: targetUrl,
        data: Buffer.concat(chunks),
      });
    });

    stream.on("error", function (err) {
      if (finished) return;
      finished = true;
      cb(err);
    });
  });

  req.on("timeout", function () {
    req.destroy(new Error("Upstream timeout"));
  });

  req.on("error", function (err) {
    cb(err);
  });

  if (bodyBuf && bodyBuf.length > 0) {
    req.write(bodyBuf);
  }
  req.end();
}

function handleRequest(req, res) {
  setCors(res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  var parsedReq = url.parse(req.url || "/", true);
  if (parsedReq.pathname === "/__health") {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end('{"ok":true}');
    return;
  }

  if (parsedReq.pathname !== "/__proxy") {
    res.statusCode = 404;
    res.end("Not found");
    return;
  }

  var targetUrl = parsedReq.query && parsedReq.query.url ? String(parsedReq.query.url) : "";
  if (!targetUrl) {
    res.statusCode = 400;
    res.end("Missing url");
    return;
  }

  var extraHeaders = {};
  var rawHeaders = req.headers["x-kfdx-headers"];
  if (rawHeaders) {
    try {
      extraHeaders = JSON.parse(String(rawHeaders));
    } catch (e) {
      extraHeaders = {};
    }
  }

  var bodyChunks = [];
  req.on("data", function (c) {
    bodyChunks.push(c);
  });
  req.on("end", function () {
    var bodyBuf = bodyChunks.length > 0 ? Buffer.concat(bodyChunks) : null;
    fetchTarget(targetUrl, req.method || "GET", extraHeaders, bodyBuf, MAX_REDIRECTS, function (err, out) {
      if (err) {
        res.statusCode = 502;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(err.message || String(err));
        return;
      }
      res.statusCode = out.status;
      res.setHeader("Content-Type", out.contentType);
      res.setHeader("X-KFDX-Final-Url", out.finalUrl);
      res.end(out.data);
    });
  });
}

function startServer() {
  if (server) return;
  try {
    server = http.createServer(handleRequest);
    server.on("error", function () {
      // Port already bound by an existing instance
      server = null;
    });
    server.listen(PORT, HOST);
  } catch (e) {
    server = null;
  }
}

module.exports.onStart = function () {
  startServer();
};

module.exports.onRequest = function () {
  startServer();
};

module.exports.onExit = function () {
  if (server) {
    try {
      server.close();
    } catch (e) {}
    server = null;
  }
};
