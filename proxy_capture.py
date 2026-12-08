import base64
import json
import re
import time

from mitmproxy import http


PREFIX = "MONITOR_EVENT:"
MAX_BODY = 32 * 1024
MAX_BINARY_BODY = 1024 * 1024
FIREBASE_HOSTS = (
    "app-measurement.com",
    "app-analytics-services.com",
    "app-analytics-services-att.com",
    "firebaselogging-pa.googleapis.com",
)


def binary_body(message):
    # raw_content retains the HTTP entity bytes, including gzip if still encoded.
    raw = message.raw_content
    source = "wire"
    if raw is None:
        raw = message.get_content(strict=False) or b""
        source = "decoded"
    clipped = raw[:MAX_BINARY_BODY]
    return {
        "encoding": "base64",
        "base64": base64.b64encode(clipped).decode("ascii"),
        "byteLength": len(raw),
        "capturedBytes": len(clipped),
        "truncated": len(raw) > len(clipped),
        "source": source,
        "contentEncoding": message.headers.get("content-encoding", "") if source == "wire" else "",
        "contentType": message.headers.get("content-type", ""),
    }


def capture_body(message, force_binary=False):
    if force_binary and message.raw_content:
        return binary_body(message)
    try:
        content = message.get_content(strict=False) or b""
    except ValueError:
        return binary_body(message)
    if not content:
        return ""
    content_type = message.headers.get("content-type", "").lower()
    textual = (
        content_type.startswith("text/")
        or any(
            marker in content_type
            for marker in ("json", "xml", "javascript", "x-www-form-urlencoded", "graphql")
        )
    )
    if (
        b"\x00" in content[:512]
        or sum(byte < 9 or (13 < byte < 32) for byte in content[:512]) > 8
    ):
        return binary_body(message)
    if not textual:
        try:
            content.decode("utf-8")
        except UnicodeDecodeError:
            return binary_body(message)
    clipped = content[:MAX_BODY]
    charset_match = re.search(r"charset=([a-zA-Z0-9._-]+)", content_type)
    encodings = [charset_match.group(1)] if charset_match else []
    encodings.extend(["utf-8", "cp1254", "windows-1252"])
    value = None
    for encoding in dict.fromkeys(encodings):
        try:
            value = clipped.decode(encoding)
            break
        except (LookupError, UnicodeDecodeError):
            continue
    if value is None:
        return binary_body(message)
    if len(content) > MAX_BODY:
        value += f"\n… truncated ({len(content)} bytes total)"
    return value


def emit(payload):
    print(PREFIX + json.dumps(payload, ensure_ascii=False), flush=True)


def response(flow: http.HTTPFlow):
    request = flow.request
    response = flow.response
    started = request.timestamp_start or time.time()
    ended = response.timestamp_end or time.time()
    emit(
        {
            "type": "network",
            "title": f"{request.method} {request.pretty_host}",
            "detail": request.pretty_url,
            "duration": f"{max(0, round((ended - started) * 1000))}ms",
            "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(started)),
            "params": {
                "method": request.method,
                "url": request.pretty_url,
                "status": response.status_code,
                "requestHeaders": dict(request.headers),
                "requestBody": capture_body(request, any(
                    request.pretty_host == host or request.pretty_host.endswith("." + host)
                    for host in FIREBASE_HOSTS
                )),
                "responseHeaders": dict(response.headers),
                "responseBody": capture_body(response),
            },
            "raw": (
                f"{request.method} {request.pretty_url}\n"
                f"HTTP {response.status_code} {response.reason or ''}"
            ),
        }
    )


def error(flow: http.HTTPFlow):
    request = flow.request
    emit(
        {
            "type": "error",
            "title": f"Proxy error: {request.pretty_host}",
            "detail": str(flow.error or "Unknown proxy error"),
            "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "params": {
                "method": request.method,
                "url": request.pretty_url,
                "requestHeaders": dict(request.headers),
                "requestBody": capture_body(request, any(
                    request.pretty_host == host or request.pretty_host.endswith("." + host)
                    for host in FIREBASE_HOSTS
                )),
            },
        }
    )
