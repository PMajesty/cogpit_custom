import gzip
import os
import tempfile
import unittest
from contextlib import ExitStack
from qcode_images import *


class TestFit(unittest.TestCase):
    def test_limit(self):
        small = b'{"input":[]}'
        self.assertIs(fit(small), small)
        self.assertEqual(unpack(gzip.compress(small), "gzip"), small)
        self.assertEqual(unpack(zstd.compress(small), "zstd"), small)
        with self.assertRaises(TooLarge):
            fit(encode({"input": "x"*5000}), 1000, 900)

    def test_fidelity(self):
        f = io.BytesIO()
        Image.effect_noise((800, 600), 50).convert("RGB").save(f, "PNG")
        url = "data:image/png;base64," + base64.b64encode(f.getvalue()).decode()
        img = {"type":"input_image", "image_url":url}
        items = [{"type":"function_call_output", "call_id":str(i),
                  "output":[{"type":"input_text","text":"привет"},img]} for i in range(3)]
        items.append({"role":"user","content":[img]})
        data = encode({"input":items})
        result = fit(data, int(len(data)*.90), int(len(data)*.8))
        new = json.loads(result)["input"]
        self.assertEqual(new[-2:], items[-2:])
        self.assertEqual(new[0]["output"][0], items[0]["output"][0])
        converted = new[0]["output"][1]["image_url"]
        self.assertTrue(converted.startswith("data:image/jpeg;base64,"))
        self.assertEqual(Image.open(io.BytesIO(base64.b64decode(converted.split(",")[1]))).size,(800,600))
        self.assertLess(len(result),len(data)*.9)

    def test_images_stay_in_the_right_blocks(self):
        first = "data:image/png;base64,QQ=="
        item = {"type":"input_image", "image_url":first}
        sample = {"input": [item, {"image_url":{"url":first}}, {"text":json.dumps(item)}, {"text":"📷"}]}
        body = encode(sample)
        parsed = parse_request(body)
        self.assertIsInstance(parsed["input"][0]["image_url"], memoryview)
        self.assertEqual(encode(parsed), body)
        self.assertEqual(json.loads(encode(parse_request(body.replace(b"image/png", b"image\\/png")))),sample)
        other = encode({"model":"other","input":[item]})
        self.assertIs(fit(other,10,8),other)

    def test_many_tool_images(self):
        image = {"type":"input_image", "image_url":"data:image/png;base64,"+"!"*1500000}
        items = [{"type":"function_call_output","call_id":str(i),
                  "output":[{"type":"input_text","text":"unchanged"}, image]} for i in range(34)]
        packed = fit(encode({"model":"claude-opus-5-5","input":items}))
        self.assertLessEqual(len(packed), LIMIT)
        recent = json.loads(packed)["input"]
        self.assertEqual(recent[-1], items[-1])
        self.assertEqual([x["call_id"] for x in recent],[str(i) for i in range(34)])
        self.assertTrue(all(x["output"][0]["text"]=="unchanged" for x in recent))

    def test_astra_compaction_after_model_switch(self):
        f = io.BytesIO()
        Image.effect_noise((900, 800), 50).convert("RGB").save(f, "PNG")
        img = {"type":"input_image", "image_url":"data:image/png;base64," + base64.b64encode(f.getvalue()).decode()}
        items = [{"type":"function_call_output", "call_id":str(i), "output":[img]} for i in range(40)]
        items.append({"role":"user", "content":[{"type":"input_text","text":"compact"}]})
        body = encode({"model":"gpt-6.3-astra", "input":items})
        self.assertGreater(len(body), 48 * MB)
        packed = fit(body)
        self.assertLess(len(packed), 32 * MB)
        request = json.loads(packed)
        self.assertEqual(request["model"], "gpt-6.3-astra")
        self.assertEqual(request["input"][-2:], items[-2:])
        self.assertEqual([x["call_id"] for x in request["input"][:-1]], [str(i) for i in range(40)])
        self.assertTrue(all(x["output"][0]["type"] == "input_image" for x in request["input"][:-1]))
        self.assertIs(fit(packed), packed)

    def test_last_resort(self):
        img = {"type":"input_image","image_url":"data:image/png;base64,"+"!"*50000}
        items = [{"type":"custom_tool_call_output","call_id":str(i),"output":[img]} for i in range(3)]
        items.append({"role":"user","content":[img]})
        result = json.loads(fit(encode({"input":items}), 110000, 102000))["input"]
        self.assertIn("omitted",result[0]["output"][0]["text"])
        self.assertEqual(result[-2:],items[-2:])
        self.assertEqual([x.get("call_id") for x in result],["0","1","2",None])


def serve(server):
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server.server_port


@unittest.skipUnless(os.getenv("COGPIT_NATIVE_CODEX") and os.getenv("QCODE_CATALOG"), "local Codex and catalog required")
class Native(unittest.TestCase):
    def test_native_auto_compact(self):
        for model, count in (("claude-opus-5-5", 279943), ("claude-sonnet-4-6", 170000)):
            with self.subTest(model=model):
                self.run_model(model, count)

    def run_model(self, model, count):
        calls = []
        class Fixture(BaseHTTPRequestHandler):
            def log_message(self, *args): pass
            def do_POST(self):
                req = json.loads(self.rfile.read(int(self.headers['content-length'])))
                calls.append((self.path, req["model"], len(req['input'])))
                i = len(calls)
                text = "TEST_SUMMARY" if i==2 else "OK"
                if i == 1:
                    item = dict(type="function_call", id="fc_1", call_id="call_1", name="fixture_tool", arguments="{}")
                else:
                    item = dict(type="message", role="assistant", id=f"msg_{i}", status="completed",
                                content=[dict(type="output_text",text=text,annotations=[])])
                reply = dict(id=f"resp_{i}", object="response",status="in_progress",output=[])
                self.send_response(200)
                self.send_header("Content-Type","text/event-stream")
                self.end_headers()
                def emit(kind, **kwargs):
                    self.wfile.write(b"event: "+kind.encode()+b"\ndata: "+encode(dict(type=kind, **kwargs))+b"\n\n")
                emit("response.created", response=reply)
                emit("response.output_item.added",output_index=0,item=item)
                emit("response.output_item.done",output_index=0,item=item)
                tokens = count if i == 1 else 120
                reply.update(status="completed",output=[item],usage=dict(input_tokens=tokens,output_tokens=10,total_tokens=tokens+10))
                emit("response.completed",response=reply)

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as root, Server((HOST,0),Fixture) as upstream, Server((HOST,0),Relay) as relay, ExitStack() as stack:
            relay.upstream=serve(upstream)
            port=serve(relay)
            stack.callback(relay.shutdown)
            stack.callback(upstream.shutdown)
            home=Path(root)
            catalog = json.loads(Path(os.environ["QCODE_CATALOG"]).read_text(encoding="utf-8-sig"))
            (home/"catalog.json").write_bytes(encode(catalog))
            (home/"auth.json").write_bytes(encode(dict(OPENAI_API_KEY="fixture-local")))
            (home/"config.toml").write_text(f"""model = "{model}"
model_provider = "qcode"
model_catalog_json = '{home / "catalog.json"}'
cli_auth_credentials_store = "file"
web_search = "disabled"
[model_providers.qcode]
name = "QCode"
base_url = "http://127.0.0.1:{port}/v1"
wire_api = "responses"
requires_openai_auth = true
supports_websockets = false
[model_providers.qcode.capabilities]
remote_compaction = "unsupported"
""",encoding="utf-8")
            env={**os.environ,"CODEX_HOME":root,"NO_PROXY":"*","HTTPS_PROXY":"","HTTP_PROXY":"","ALL_PROXY":""}
            p=subprocess.run([env["COGPIT_NATIVE_CODEX"],"exec","--skip-git-repo-check","--json","Say OK."],
                             cwd=root,env=env,capture_output=True,timeout=60)
            print("native calls",calls)
            if p.returncode or len(calls)<3:
                print(p.stdout[-800:],p.stderr[-800:])
            self.assertEqual(p.returncode,0)
            self.assertEqual(len(calls),3)
            self.assertTrue(all(c[:2]==("/v1/responses",model) for c in calls))
            self.assertTrue(any(b'"type":"compacted"' in p.read_bytes() for p in home.rglob("*.jsonl")))


if __name__=="__main__":
    unittest.main()
