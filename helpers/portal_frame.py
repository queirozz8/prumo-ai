"""Um único frame do monitor, via XDG Desktop Portal + PipeWire, em PNG na saída padrão.

Nenhuma imagem vai para o disco; o único arquivo é o token da permissão.
Uso: portal_frame.py ARQUIVO_DO_TOKEN [--authorize]
Saída: 0 ok, 2 sem autorização, 3 permissão não guardada, 1 erro.
"""

import os
import secrets
import sys

import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gio, GLib, Gst

NAME = "org.freedesktop.portal.Desktop"
PATH = "/org/freedesktop/portal/desktop"
SCREENCAST = "org.freedesktop.portal.ScreenCast"


class Denied(Exception):
    pass


def forget(path):
    try:
        os.remove(path)
    except FileNotFoundError:
        pass


def save(path, token):
    temporary = path + ".tmp"
    forget(temporary)
    with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
        file.write(token)
    os.replace(temporary, path)


def main():
    token_file = sys.argv[1]
    authorize = "--authorize" in sys.argv[2:]
    try:
        with open(token_file) as file:
            token = file.read().strip()
    except FileNotFoundError:
        token = ""
    # Sem permissão guardada, a captura automática nem abre janela.
    if not token and not authorize:
        return 2

    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
    sender = bus.get_unique_name()[1:].replace(".", "_")
    wait_seconds = 420 if authorize else 15

    def request(method, signature, arguments, options):
        handle = "fs" + secrets.token_hex(8)
        options["handle_token"] = GLib.Variant("s", handle)
        loop = GLib.MainLoop()
        answer = {}

        def on_response(*args):
            answer["code"], answer["results"] = args[5].unpack()
            loop.quit()

        def on_timeout():
            loop.quit()
            return False

        subscription = bus.signal_subscribe(
            NAME, "org.freedesktop.portal.Request", "Response",
            f"{PATH}/request/{sender}/{handle}", None, Gio.DBusSignalFlags.NONE, on_response,
        )
        bus.call_sync(NAME, PATH, SCREENCAST, method, GLib.Variant(signature, (*arguments, options)),
                      None, Gio.DBusCallFlags.NONE, -1, None)
        timer = GLib.timeout_add_seconds(wait_seconds, on_timeout)
        loop.run()
        bus.signal_unsubscribe(subscription)
        if "code" in answer:
            GLib.source_remove(timer)
        if answer.get("code") != 0:
            raise Denied()
        return answer["results"]

    session = None
    try:
        session = request("CreateSession", "(a{sv})", (), {
            "session_handle_token": GLib.Variant("s", "fs" + secrets.token_hex(8)),
        })["session_handle"]
        sources = {
            "types": GLib.Variant("u", 1),  # só monitor
            "multiple": GLib.Variant("b", False),
            "cursor_mode": GLib.Variant("u", 1),  # sem cursor
            "persist_mode": GLib.Variant("u", 2),
        }
        if token and not authorize:
            sources["restore_token"] = GLib.Variant("s", token)
        request("SelectSources", "(oa{sv})", (session,), sources)
        started = request("Start", "(osa{sv})", (session, ""), {})

        # O token vale uma vez só: cada sessão devolve o próximo.
        if not started.get("restore_token"):
            forget(token_file)
            if authorize:
                return 3
        else:
            save(token_file, started["restore_token"])
        if authorize:
            return 0

        node = started["streams"][0][0]
        reply, descriptors = bus.call_with_unix_fd_list_sync(
            NAME, PATH, SCREENCAST, "OpenPipeWireRemote", GLib.Variant("(oa{sv})", (session, {})),
            None, Gio.DBusCallFlags.NONE, -1, None, None,
        )
        descriptor = descriptors.get(reply.unpack()[0])

        Gst.init(None)
        pipeline = Gst.parse_launch(
            f"pipewiresrc fd={descriptor} path={int(node)} always-copy=true ! videoconvert ! videoscale "
            "! video/x-raw,width=(int)[1,1920],pixel-aspect-ratio=1/1 ! pngenc snapshot=true "
            "! appsink name=out sync=false max-buffers=1"
        )
        try:
            pipeline.set_state(Gst.State.PLAYING)
            sample = pipeline.get_by_name("out").emit("try-pull-sample", 10 * Gst.SECOND)
            if sample is None:
                return 1
            buffer = sample.get_buffer()
            sys.stdout.buffer.write(buffer.extract_dup(0, buffer.get_size()))
        finally:
            pipeline.set_state(Gst.State.NULL)
        return 0
    except Denied:
        # Token recusado: esquece, para a janela de escolha não voltar a cada ciclo.
        forget(token_file)
        return 2
    finally:
        if session:
            try:
                bus.call_sync(NAME, session, "org.freedesktop.portal.Session", "Close", None, None,
                              Gio.DBusCallFlags.NONE, 5000, None)
            except GLib.Error:
                pass  # com a janela de escolha aberta o portal demora; o processo encerra de todo jeito


sys.exit(main())
