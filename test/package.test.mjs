// Real Pi CLI, disposable home, synthetic keys, loopback servers only.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const cli = process.env.PI_BIN || fileURLToPath(new URL("../node_modules/.bin/pi", import.meta.url));
const pkg = fileURLToPath(new URL("..", import.meta.url));
const key = "test-newapi-1234", own = "test-private-5678";
const catalogue = JSON.parse(await readFile(join(pkg, "examples/catalog.json"), "utf8"));
const profile = catalogue.models["atlas-chat"];
catalogue.models.hidden = profile;
catalogue.models["vibe-only"] = { ...profile, harnesses: ["vibe"] };

async function server(t, handle) {
  const app = createServer(handle);
  await new Promise(resolve => app.listen(0, "127.0.0.1", resolve));
  t.after(() => app.close());
  return "http://127.0.0.1:" + app.address().port;
}

test("Pi package keeps credentials separate with a custom catalog", async t => {
  const home = await mkdtemp(join(tmpdir(), "rogue-test-"));
  t.after(() => rm(home, {recursive:true, force:true}));
  const calls = [];
  let denied = false, unavailable = false, revoked = false;
  const foreign = await server(t, (req,res) => {
    calls.push({path:"foreign", anonymous: !req.headers.authorization && !req.headers["x-office-inference"]});
    res.end(JSON.stringify(catalogue));
  });
  const origin = await server(t, async (req,res) => {
    const path = req.url;
    const byok = req.headers["x-office-inference"];
    const call = {path, authorized: req.headers.authorization === "Bearer " + key, byok: !!byok};
    calls.push(call);
    if (!call.authorized || denied) {res.writeHead(401).end(); return;}
    if (path === "/v1/models") {
      res.end(JSON.stringify({data: revoked ? [] : ["atlas-chat","team/orion","vibe-only"].map(id=>({id}))}));
    } else if (path === "/rogue-ki/catalog" || path === "/manual") {
      if (unavailable) res.writeHead(503).end();
      else res.end(JSON.stringify(catalogue));
    } else if (path === "/v1/chat/completions" || path === "/team/v1/chat/completions") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const model = JSON.parse(body).model;
      call.match = model === "team/orion" ? path === "/team/v1/chat/completions" && byok === "Bearer " + own : model === "atlas-chat" && !byok;
      res.writeHead(200, {"Content-Type":"text/event-stream"});
      res.write("data: "+JSON.stringify({id:"test",object:"chat.completion.chunk",created:1,model,
        choices:[{index:0,delta:{role:"assistant",content:"OK"},finish_reason:"stop"}]})+"\n\n");
      res.end("data: [DONE]\n\n");
    } else if (path === "/redirect") {
      res.writeHead(302,{Location:foreign+"/secret"}).end();
    } else res.writeHead(404).end();
  });
  async function pi(...args) {
    const job = promisify(execFile)(cli, args, {cwd:home,timeout:25000,
      env:{HOME:home,PATH:process.env.PATH,PI_OFFLINE:"1",PI_CODING_AGENT_DIR:join(home,".pi/agent")}});
    job.child.stdin.end();
    const {stdout,stderr} = await job;
    assert.ok(![key,own].some(v=>stdout.includes(v)||stderr.includes(v)));
    return stdout;
  }
  await pi("install", pkg);
  const dir=join(home,".config/rogue-ki");
  await mkdir(dir,{recursive:true});
  async function config(catalog,byok={}) {
    await writeFile(join(dir,"config.json"),JSON.stringify({origin,catalog,apiKey:key,byok}),{mode:0o600});
  }
  await config(undefined);
  const first = await pi("--list-models","newapi");
  assert.match(first,/atlas-chat/);
  assert.doesNotMatch(first,/team\/orion|vibe-only|hidden/);
  assert.ok(calls.some(c=>c.path==="/rogue-ki/catalog"));
  await config("/manual",{orion:own});
  const list = await pi("--list-models","newapi");
  assert.match(list,/team\/orion/);
  assert.ok(calls.some(c=>c.path==="/manual"));
  for (const id of ["team/orion","atlas-chat"]) {
    assert.match(await pi("--model","newapi/"+id,"--no-session","--no-tools","-p","test"),/OK/);
    assert.equal(calls.at(-1).match,true);
  }
  assert.ok(calls.every(c=> c.authorized && (!c.byok || c.match)));
  unavailable = true;
  assert.match(await pi("--list-models"), /team\/orion/);
  revoked = true;
  assert.doesNotMatch(await pi("--list-models"), /team\/orion/);
  revoked = unavailable = false;
  await config("/redirect");
  assert.doesNotMatch(await pi("--list-models"), /team\/orion/);
  assert.ok(!calls.some(c=>c.path==="foreign"));
  await config(foreign+"/public");
  await pi("--list-models","newapi");
  assert.ok(calls.find(c=>c.path==="foreign")?.anonymous);
  for (const base of [".cache/rogue-ki",".pi/agent"]) {
    for(const file of await readdir(join(home,base), {recursive:true})) {
      if (!file.endsWith(".json")) continue;
      const text=await readFile(join(home,base,file),"utf8");
      assert.ok(!text.includes(key) && !text.includes(own),file);
    }
  }
  denied = true;
  assert.doesNotMatch(await pi("--list-models"), /atlas-chat/);
});
