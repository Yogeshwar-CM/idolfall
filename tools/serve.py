import http.server,sys,os,functools
ROOT=sys.argv[1] if len(sys.argv)>1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(s): s.send_header('Cache-Control','no-store'); super().end_headers()
    def log_message(s,*a): pass
http.server.ThreadingHTTPServer(('127.0.0.1',8799),functools.partial(H,directory=ROOT)).serve_forever()
