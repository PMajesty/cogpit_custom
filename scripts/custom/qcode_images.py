"""Local Cogpit QCode Responses relay. Never write prompts, images or headers to disk."""
import base64
import collections
import gzip
import hashlib
import http.client
import io
import json
import re
import secrets
import subprocess
import sys
import threading
import time
import warnings
import zlib
from compression import zstd
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from PIL import Image, ImageOps

HOST = "127.0.0.1"
PORT, UPSTREAM = 19543, 19542
MB = 1_000_000
LIMIT = 13 * MB  # leave headroom for gateway translation and tool definitions
TARGET = 9 * MB
MAX_REQUEST = 512 * MB
_giant = threading.Semaphore(1)
Image.MAX_IMAGE_PIXELS = 40_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
# Hold only converted images. Repeated tool loops reuse the exact same prefix.
_cache = collections.OrderedDict()
_lock = threading.Lock()
_decode = threading.Semaphore(2)


def materialize(value):
    if isinstance(value, memoryview):
        return value.tobytes().decode("ascii")
    raise TypeError("Unsupported data in request")


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False,
                      default=materialize).encode()


def smaller(url, edge):
    data = url if isinstance(url, memoryview) else memoryview(url.encode())
    key = hashlib.sha256(data).digest(), edge
    with _lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    try:
        start = data[:80].tobytes().index(b",") + 1
        with _decode, Image.open(io.BytesIO(base64.b64decode(data[start:], validate=True)),
                                 formats=("PNG", "JPEG", "WEBP", "GIF")) as source:
            if getattr(source, "is_animated", False):
                return url
            image = ImageOps.exif_transpose(source)
            if edge:
                image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
            if image.has_transparency_data:
                background = Image.new("RGB", image.size, "white")
                rgba = image.convert("RGBA")
                background.paste(rgba, mask=rgba.getchannel("A"))
                image = background
            data = io.BytesIO()
            image.convert("RGB").save(data, "JPEG", quality=86 if not edge else 78, subsampling=0)
            result = "data:image/jpeg;base64," + base64.b64encode(data.getvalue()).decode()
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        return url
    if len(result) >= len(url):
        return url
    with _lock:
        _cache[key] = result
        while len(_cache) > 96 or sum(map(len, _cache.values())) > 32 * MB:
            _cache.popitem(last=False)
    return result


class TooLarge(Exception):
    pass


# Let the JSON decoder see only the small envelope. A single emoji otherwise
# widens *all* base64 text to four bytes per character while parsing.
IMAGE_KEY = re.compile(rb'"image_url"\s*:\s*"(data:image/[\w.+-]+;base64,)')


def parse_request(body):
    view = memoryview(body)
    images = {}
    tag = secrets.token_hex(16)
    cursor = 0
    envelope = bytearray()
    for match in IMAGE_KEY.finditer(body):
        start = match.start(1)
        end = body.find(b'"', match.end())
        if end == -1 or body.find(b'\\', start, end) != -1:
            continue  # Let JSON handle non-canonical escaping.
        key = tag + str(len(images))
        images[key] = view[start:end]
        envelope.extend(view[cursor:start])
        envelope.extend(key.encode())
        cursor = end
    if len(envelope) + len(body) - cursor > 48 * MB:
        raise TooLarge
    envelope.extend(view[cursor:])

    def restore(obj):
        url = obj.get("image_url")
        if isinstance(url, str) and url in images:
            obj["image_url"] = images.pop(url)
        return obj

    request = json.loads(envelope, object_hook=restore)
    if images:
        raise ValueError("Ambiguous image block")
    return request


def omit(part):
    before = len(part["image_url"])
    part.clear()
    part.update(type="input_text", text="[Older tool screenshot omitted for request size. Recheck if needed.]")
    return before - len(encode(part))


def fit(body, limit=LIMIT, target=TARGET):
    if len(body) <= limit:
        return body
    request = parse_request(body)
    if "model" in request and not str(request["model"]).lower().startswith("claude-"):
        # QCode also caps non-Claude requests at 32 MB, including local /compact.
        limit, target = 30 * MB, 26 * MB
        if len(body) <= limit:
            return body
    items = request.get("input")
    if not isinstance(items, list):
        raise TooLarge
    tools, attachments = [], []
    for item in items:
        if not isinstance(item, dict):
            continue
        tool = item.get("type") in ("function_call_output", "custom_tool_call_output")
        if not tool and item.get("role") != "user":
            continue
        parts = item.get("output" if tool else "content")
        if not isinstance(parts, list):
            continue
        for part in parts:
            if not isinstance(part, dict) or part.get("type") != "input_image":
                continue
            url = part.get("image_url")
            if isinstance(url, memoryview) or (isinstance(url, str) and url.startswith("data:image/") and ";base64," in url[:80]):
                (tools if tool else attachments).append((part, url))
    size = len(body)
    # Rare multi-hundred-MB histories can contain hundreds of old captures.
    # Bound re-encoding work, keeping all user attachments and recent tools.
    if size > 4 * limit and len(tools) > 32:
        for part, _ in tools[:-32]:
            size -= omit(part)
        tools = tools[-32:]
    # Keep original pixel coordinates first. Touch recent images and user
    # attachments only if older tool screenshots cannot make enough room.
    for group in (tools[:-1], attachments[:-1], tools[-1:], attachments[-1:]):
        if size <= limit:
            break
        edges = (896, 512) if size > 40 * MB and len(group) > 8 else (0, 1536, 896)
        for edge in edges:
            for part, original in group:
                if size <= target or len(part["image_url"]) < 48_000:
                    continue
                replacement = smaller(original, edge)
                if len(replacement) < len(part["image_url"]):
                    size -= len(part["image_url"]) - len(replacement)
                    part["image_url"] = replacement
            if size <= limit:
                break
    # Last resort for very long runs. Preserve every call ID, text block,
    # user attachment and the most recent tool image, even during /compact.
    if size > limit:
        for part, _ in tools[:-1]:
            size -= omit(part)
            if size <= target:
                break
    if size > max(limit, 16 * MB):
        raise TooLarge
    result = encode(request)
    if len(result) > limit:
        # Keep small margins from rejecting a request the gateway could accept.
        if limit == LIMIT and len(result) < 15 * MB:
            return result
        raise TooLarge
    return result


def unpack(body, coding):
    if coding in ("", "identity"):
        return body
    if coding == "deflate":
        decoder = zlib.decompressobj()
        result = decoder.decompress(body, MAX_REQUEST + 1)
        if not decoder.eof:
            raise TooLarge
    elif coding in ("gzip", "zstd"):
        opener = gzip.open if coding == "gzip" else zstd.open
        with opener(io.BytesIO(body), "rb") as stream:
            result = stream.read(MAX_REQUEST + 1)
    else:
        raise ValueError("Unsupported encoding")
    if len(result) > MAX_REQUEST:
        raise TooLarge
    return result


HOP = {"connection", "transfer-encoding", "keep-alive", "proxy-connection",
       "upgrade", "te", "trailer", "host", "content-length", "expect"}
HEALTH = b"cogpit-qcode-images-v1"


class Relay(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, message):
        body = encode({"error": {"message": message, "type": "invalid_request_error"}})
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(HEALTH)
        else:
            self.forward()

    def do_POST(self):
        self.forward()

    def forward(self):
        route = self.path.partition("?")[0]
        if self.headers.get("Origin") or self.headers.get("Host", "").split(":")[0] not in (HOST, "localhost"):
            return self.reply(403, "Local CLI only")
        if (self.command, route) not in {
            ("GET", "/v1/models"), ("POST", "/v1/responses"),
            ("POST", "/v1/responses/compact"), ("POST", "/v1/responses/input_tokens")
        }:
            return self.reply(404, "Unsupported QCode route")
        if not self.headers.get("Authorization"):
            return self.reply(401, "Missing QCode authorization")
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if self.headers.get("Transfer-Encoding") or length < 0:
                return self.reply(411, "Content-Length required")
            if length > MAX_REQUEST:
                raise TooLarge
            coding = self.headers.get("Content-Encoding", "").lower()
            heavy = length > 48 * MB or coding not in ("", "identity")
            if heavy:
                _giant.acquire()
            try:
                body = self.rfile.read(length)
                if len(body) != length:
                    return
                body = fit(unpack(body, coding))
            finally:
                if heavy:
                    _giant.release()
        except TooLarge:
            return self.reply(413, "Request body too large after image compression. Compact context or send fewer attachments.")
        except Exception:
            return self.reply(400, "Could not decode the QCode request")
        headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP | {"content-encoding"}}
        conn = http.client.HTTPConnection(HOST, self.server.upstream, timeout=600)
        started = False
        try:
            conn.request(self.command, self.path, body or None, headers)
            with conn.getresponse() as response:
                started = True
                self.send_response(response.status)
                for name, value in response.getheaders():
                    if name.lower() not in HOP:
                        self.send_header(name, value)
                self.end_headers()
                while chunk := response.read1(65536):
                    self.wfile.write(chunk)
        except (OSError, http.client.HTTPException):
            if not started:
                self.reply(502, "Local QCode gateway unavailable on port 19542")
        finally:
            conn.close()


class Server(ThreadingHTTPServer):
    allow_reuse_address = False
    upstream = UPSTREAM

    def get_request(self):
        sock, addr = super().get_request()
        sock.settimeout(120)
        return sock, addr

    def handle_error(self, request, client_address):
        # A cancelled stream is normal. Never log exception data from a request.
        pass


def healthy():
    conn = http.client.HTTPConnection(HOST, PORT, timeout=1)
    try:
        conn.request("GET", "/health")
        return conn.getresponse().read(64) == HEALTH
    except (OSError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def ensure():
    if healthy():
        return
    subprocess.Popen([str(Path(sys.executable).with_name("pythonw.exe")), "-B", str(Path(__file__).resolve())],
                     cwd=Path(__file__).parent, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP)
    for _ in range(50):
        time.sleep(.1)
        if healthy():
            return
    raise SystemExit("Could not start the Cogpit QCode image relay")


if __name__ == "__main__":
    if "--ensure" in sys.argv:
        ensure()
    else:
        with Server((HOST, PORT), Relay) as server:
            server.serve_forever()
