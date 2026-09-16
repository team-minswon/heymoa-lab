"""WebSocket + STOMP 최소 클라이언트. **의존 0** — `smoke.py` 와 같은 규칙입니다.

**왜 직접 쓰나.** 랩이 「회의 하나를 끝까지」 돈다고 해 왔는데 **실시간 전사 구간은 한 번도
안 지났습니다**([L-44](결정사항.md#l-44)). 그 구간의 입구가 STOMP over WebSocket 이라
브라우저가 하는 일을 흉내 낼 클라이언트가 있어야 하고, 라이브러리를 들이면 `smoke.py` 의
의존 0 이 깨집니다. 여기 필요한 만큼만 씁니다 — **서버가 실제로 보는 것만.**

안 만든 것: 확장(permessage-deflate) · 조각난 프레임 보내기 · SockJS.
서버가 native STOMP 라 SockJS 는 아예 필요 없고, 나머지는 우리가 보내는 쪽이라 안 씁니다.
**받는 쪽의 조각난 프레임은 이어 붙입니다** — 서버가 큰 메시지를 그렇게 보낼 수 있습니다.
"""

# 🔴 **박스의 파이썬은 3.9 입니다** (Amazon Linux 2023 · macOS 시스템 파이썬도 3.9.6).
#    `X | None` 은 3.10 부터라 3.9 에서는 **함수를 정의하는 순간 TypeError** 로 죽습니다 --
#    구문 검사는 통과하므로 `python3 -m py_compile` 로는 안 잡힙니다. 이 한 줄이
#    주석(annotation)을 미루게 해서 3.9 에서도 돕니다.
from __future__ import annotations

import base64
import json
import os
import socket
import struct
import urllib.parse

__all__ = ["StompWs", "WsError"]


class WsError(Exception):
    pass


class StompWs:
    def __init__(self, url: str, cookie: str = "", origin: str = "", timeout: float = 10.0):
        u = urllib.parse.urlparse(url)
        if u.scheme not in ("ws", "http"):
            raise WsError(f"ws:// 만 씁니다 (받은 것: {u.scheme})")
        self._host = u.hostname or "localhost"
        self._port = u.port or 80
        self._path = u.path or "/"
        self._cookie = cookie
        self._origin = origin
        self._timeout = timeout
        self._sock: socket.socket | None = None
        self._buf = b""

    # ── WebSocket ────────────────────────────────────────────────────────────
    def open(self) -> None:
        self._sock = socket.create_connection((self._host, self._port), self._timeout)
        self._sock.settimeout(self._timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        lines = [
            f"GET {self._path} HTTP/1.1",
            f"Host: {self._host}:{self._port}",
            "Upgrade: websocket",
            "Connection: Upgrade",
            f"Sec-WebSocket-Key: {key}",
            "Sec-WebSocket-Version: 13",
        ]
        # 서버가 `setAllowedOrigins` 로 거릅니다. 안 보내면 거절당할 수 있습니다.
        if self._origin:
            lines.append(f"Origin: {self._origin}")
        if self._cookie:
            lines.append(f"Cookie: {self._cookie}")
        self._sock.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())

        while b"\r\n\r\n" not in self._buf:
            chunk = self._sock.recv(4096)
            if not chunk:
                raise WsError("업그레이드 중에 연결이 끊겼습니다")
            self._buf += chunk
        head, self._buf = self._buf.split(b"\r\n\r\n", 1)
        status = head.split(b"\r\n", 1)[0].decode(errors="replace")
        if "101" not in status:
            raise WsError(f"업그레이드 거절: {status}")

    def _send_frame(self, opcode: int, payload: bytes) -> None:
        # 클라이언트 프레임은 **반드시 마스킹**합니다. 안 하면 서버가 연결을 끊습니다.
        mask = os.urandom(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        n = len(payload)
        if n < 126:
            head = struct.pack("!BB", 0x80 | opcode, 0x80 | n)
        elif n < (1 << 16):
            head = struct.pack("!BBH", 0x80 | opcode, 0x80 | 126, n)
        else:
            head = struct.pack("!BBQ", 0x80 | opcode, 0x80 | 127, n)
        self._sock.sendall(head + mask + masked)

    def _recv_exact(self, n: int) -> bytes:
        while len(self._buf) < n:
            chunk = self._sock.recv(65536)
            if not chunk:
                raise WsError("연결이 끊겼습니다")
            self._buf += chunk
        out, self._buf = self._buf[:n], self._buf[n:]
        return out

    def _recv_frame(self) -> tuple[int, bytes]:
        b0, b1 = struct.unpack("!BB", self._recv_exact(2))
        fin, opcode, n = b0 & 0x80, b0 & 0x0F, b1 & 0x7F
        if n == 126:
            n = struct.unpack("!H", self._recv_exact(2))[0]
        elif n == 127:
            n = struct.unpack("!Q", self._recv_exact(8))[0]
        # 서버→클라이언트는 마스킹하지 않습니다(RFC 6455). 혹시 오면 풀어 줍니다.
        mask = self._recv_exact(4) if b1 & 0x80 else b""
        data = self._recv_exact(n)
        if mask:
            data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        if not fin:
            # 조각난 메시지. 이어지는 continuation(0x0) 을 붙입니다.
            while True:
                nb0, nb1 = struct.unpack("!BB", self._recv_exact(2))
                nn = nb1 & 0x7F
                if nn == 126:
                    nn = struct.unpack("!H", self._recv_exact(2))[0]
                elif nn == 127:
                    nn = struct.unpack("!Q", self._recv_exact(8))[0]
                nmask = self._recv_exact(4) if nb1 & 0x80 else b""
                part = self._recv_exact(nn)
                if nmask:
                    part = bytes(b ^ nmask[i % 4] for i, b in enumerate(part))
                data += part
                if nb0 & 0x80:
                    break
        return opcode, data

    def close(self) -> None:
        if self._sock:
            try:
                self._send_frame(0x8, b"")
            except OSError:
                pass
            self._sock.close()
            self._sock = None

    # ── STOMP ────────────────────────────────────────────────────────────────
    @staticmethod
    def _frame(command: str, headers: dict, body: bytes = b"") -> bytes:
        head = command + "\n" + "".join(f"{k}:{v}\n" for k, v in headers.items()) + "\n"
        return head.encode() + body + b"\x00"

    def send_stomp(self, command: str, headers: dict, body: bytes = b"") -> None:
        self._send_frame(0x1, self._frame(command, headers, body))

    def send_binary_stomp(self, command: str, headers: dict, body: bytes) -> None:
        # **바이너리 본문은 텍스트 프레임에 못 싣습니다.** 오디오가 이 길로 갑니다.
        headers = {**headers, "content-length": str(len(body))}
        self._send_frame(0x2, self._frame(command, headers, body))

    #: 기다리다 끊은 것. **「안 왔다」와 다릅니다** — 부르는 쪽이 갈라 말해야 합니다.
    TIMEOUT = object()

    def recv_stomp(self, want: str | None = None, tries: int = 20):
        """`want` 를 만날 때까지 읽습니다. 하트비트(개행 한 통)는 건너뜁니다.

        🔴 **`None` 하나로 둘을 답하지 않습니다.** 예전에는 시간 초과도 `None`,
           원하는 것이 안 온 것도 `None` 이었습니다 — 그러면 부르는 쪽이
           **「업체가 안 보냈다」로 읽습니다.** 서버의 drain 상한이 10초인데
           여기 소켓 타임아웃이 8초라, **부하가 걸리면 헛 빨강**이 납니다(2026-09-15).
           시간 초과는 `TIMEOUT` 으로 따로 답합니다.
        """
        for _ in range(tries):
            try:
                opcode, data = self._recv_frame()
            except (socket.timeout, TimeoutError):
                return self.TIMEOUT
            if opcode == 0x8:
                raise WsError("서버가 WebSocket 을 닫았습니다")
            if opcode in (0x9, 0xA):          # ping/pong
                if opcode == 0x9:
                    self._send_frame(0xA, data)
                continue
            if not data.strip(b"\n\x00"):     # STOMP 하트비트
                continue
            command, headers, body = self._parse(data)
            if want is None or command == want:
                return command, headers, body
        return None

    @staticmethod
    def _parse(raw: bytes):
        raw = raw.rstrip(b"\x00")
        head, _, body = raw.partition(b"\n\n")
        lines = head.decode(errors="replace").split("\n")
        command = lines[0]
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, _, v = line.partition(":")
                headers.setdefault(k, v)
        return command, headers, body

    def connect(self, host: str = "/") -> dict:
        self.send_stomp("CONNECT", {"accept-version": "1.2", "host": host, "heart-beat": "0,0"})
        got = self.recv_stomp()
        if not got:
            raise WsError("CONNECTED 가 안 왔습니다")
        if got[0] == "ERROR":
            raise WsError(f"STOMP ERROR: {got[1].get('message', '')} {got[2][:120]!r}")
        if got[0] != "CONNECTED":
            raise WsError(f"CONNECTED 가 아니라 {got[0]} 이 왔습니다")
        return got[1]

    def subscribe(self, destination: str, sub_id: str = "sub-0") -> None:
        self.send_stomp("SUBSCRIBE", {"id": sub_id, "destination": destination})

    def json_body(self, raw: bytes):
        try:
            return json.loads(raw.decode())
        except (ValueError, UnicodeDecodeError):
            return None

    def __enter__(self):
        self.open()
        return self

    def __exit__(self, *_):
        self.close()
        return False


def _self_check() -> None:
    """프레이밍만 자기 검사합니다. 서버가 없어도 돕니다: `python3 wsstomp.py`"""
    import io

    class FakeSock:
        def __init__(self): self.out = b""
        def sendall(self, b): self.out += b
        def settimeout(self, _): pass

    # ① 길이 경계 셋에서 헤더가 맞는지 (7bit · 16bit · 64bit)
    for n, want_len in ((5, 2), (300, 4), (70000, 10)):
        c = StompWs("ws://x/y"); c._sock = FakeSock()
        c._send_frame(0x1, b"a" * n)
        head = c._sock.out[:want_len]
        assert len(head) == want_len, (n, len(head))
        assert head[1] & 0x80, "클라이언트 프레임은 마스킹 비트가 켜져 있어야 합니다"
        assert len(c._sock.out) == want_len + 4 + n, (n, len(c._sock.out))

    # ② 마스킹을 풀면 원문이 나오는지 (보낸 것을 서버처럼 읽어 봅니다)
    c = StompWs("ws://x/y"); c._sock = FakeSock()
    payload = "안녕 heymoa".encode()
    c._send_frame(0x1, payload)
    raw = c._sock.out
    mask = raw[2:6]
    assert bytes(b ^ mask[i % 4] for i, b in enumerate(raw[6:])) == payload

    # ③ STOMP 프레임 모양 — 마지막이 NUL 이어야 합니다
    f = StompWs._frame("SEND", {"destination": "/app/x"}, b"hi")
    assert f == b"SEND\ndestination:/app/x\n\nhi\x00", f

    # ④ 파싱 왕복
    cmd, headers, body = StompWs._parse(b"MESSAGE\nsubscription:sub-0\ncontent-type:json\n\n{}\x00")
    assert (cmd, headers["subscription"], body) == ("MESSAGE", "sub-0", b"{}"), (cmd, headers, body)

    # ⑤ 조각난 수신을 이어 붙이는지 (fin=0 + continuation)
    c = StompWs("ws://x/y")
    c._buf = (struct.pack("!BB", 0x01, 3) + b"abc"      # fin=0, text, 3바이트
              + struct.pack("!BB", 0x80, 2) + b"de")     # fin=1, continuation
    class _S:
        def recv(self, _): raise AssertionError("버퍼로 충분해야 합니다")
    c._sock = _S()
    assert c._recv_frame() == (0x1, b"abcde")

    print("wsstomp 자기검사 통과 — 길이 경계 3 · 마스킹 · STOMP 왕복 · 조각 이어붙이기")


if __name__ == "__main__":
    _self_check()
