#!/usr/bin/env python3
"""The plugin's side of a written conversation (backend-plugin.txt,
auth-plugin.txt), as a plugin: noodleOS is run against it.

    replay.py CONVERSATION

It answers each request with the plugin's lines that follow it, and takes
only the request the conversation has next: anything else is answered with
an error that says what was expected. noodleOS numbers its requests as it
likes (the heartbeat's are among them), so a request is the one expected
when it's the same but for its number, and the stream that goes by it.
`ping` is answered whenever it comes.
"""
import json
import sys


def conversation(path):
    """[{request, writes, sent: bytes, answers: [message or (stream, bytes)]}], pings aside."""
    exchanges = []
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        way, said = line[:3], line[3:].strip()
        if said.startswith("stream "):
            number, piece = said[len("stream "):].split(":", 1)
            said = (int(number), json.loads(piece).encode())
        else:
            said = json.loads(said)
        if way == "-->" and isinstance(said, dict):
            exchanges.append({"request": said, "writes": False, "sent": b"", "answers": []})
        elif way == "-->":
            exchanges[-1]["writes"] = True
            exchanges[-1]["sent"] += said[1]
        else:
            exchanges[-1]["answers"].append(said)
    return [e for e in exchanges if e["request"]["method"] != "ping"]


def read_frame():
    headers = {}
    while True:
        line = sys.stdin.buffer.readline()
        if not line:
            return None
        line = line.strip()
        if not line:
            break
        key, _, value = line.partition(b":")
        headers[key.strip().lower()] = value.strip()
    body = sys.stdin.buffer.read(int(headers[b"content-length"]))
    if headers.get(b"content-type", b"application/json").startswith(b"application/json"):
        return json.loads(body)
    return (int(headers[b"stream"]), body)


def send(said):
    if isinstance(said, dict):
        body, more = json.dumps(said).encode(), b"Content-Type: application/json\r\n"
    else:
        body, more = said[1], b"Content-Type: application/octet-stream\r\nStream: %d\r\n" % said[0]
    sys.stdout.buffer.write(b"Content-Length: %d\r\n" % len(body) + more + b"\r\n" + body)
    sys.stdout.buffer.flush()


def renumbered(request, number):
    """The request as it is with another number, and its stream with it."""
    params = request.get("params")
    if isinstance(params, dict) and params.get("stream") == request["id"]:
        params = dict(params, stream=number)
    return dict(request, id=number, params=params)


def refuse(number, why):
    sys.stderr.write("golden: " + why + "\n")
    send({"jsonrpc": "2.0", "id": number, "error": {"code": -32000, "message": "golden: " + why, "data": {"kind": "internal"}}})


def answer(exchange, number):
    was = exchange["request"]["id"]
    for said in exchange["answers"]:
        if isinstance(said, dict):
            send(dict(said, id=number) if "id" in said else said)
        else:
            send((number if said[0] == was else said[0], said[1]))


def main():
    left = conversation(sys.argv[1])
    writing = None      # (exchange, number, bytes so far): a request whose file is still arriving
    while (frame := read_frame()) is not None:
        if isinstance(frame, tuple):
            stream, piece = frame
            if writing is None or stream != writing[1]:
                continue
            exchange, number, got = writing
            if piece:
                writing = (exchange, number, got + piece)
            elif got == exchange["sent"]:
                writing = None
                answer(exchange, number)
            else:
                writing = None
                refuse(number, "noodleOS wrote %r where the conversation has %r" % (got, exchange["sent"]))
        elif "id" not in frame:
            pass                                    # window, cancel
        elif frame.get("method") == "ping":
            send({"jsonrpc": "2.0", "id": frame["id"], "result": None})
        elif not left:
            refuse(frame["id"], "noodleOS sent %s after the conversation's end" % json.dumps(frame))
        elif renumbered(left[0]["request"], frame["id"]) != dict(frame, params=frame.get("params")):
            refuse(frame["id"], "noodleOS sent %s where the conversation has %s"
                   % (json.dumps(frame, sort_keys=True), json.dumps(renumbered(left[0]["request"], frame["id"]), sort_keys=True)))
        else:
            exchange = left.pop(0)
            if exchange["writes"]:
                writing = (exchange, frame["id"], b"")
            else:
                answer(exchange, frame["id"])


if __name__ == "__main__":
    main()
