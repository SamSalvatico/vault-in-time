import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "@financial-life/data/node/db";
import { createMetadata } from "@financial-life/data/node/records";
import { fetchPrices } from "../apps/api/src/services/eodhd.ts";

test("successful exact-date fetch is retained, spacing enforced, and failures remain retryable", async t => {
 const db = openDatabase(":memory:"); t.after(() => db.close());
 const instrument = createMetadata(db, "instruments", { name:"ETF", assetType:"etf", quotation:"per-unit", eodhdTicker:"TEST", eodhdExchange:"MI", eodhdQuotationConfirmed:true });
 let calls = 0;
 const provider = async (_ticker: string, _exchange: string, date: string) => { calls++; if(date === "2026-11-27") throw new Error("Unavailable"); return {date,quote:"12.34"}; };
 let result = await fetchPrices(db, [instrument.id], "2026-11-20", 7, provider);
 assert.equal(result[0].status,"success"); assert.equal(calls,1);
 result = await fetchPrices(db, [instrument.id], "2026-11-20", 7, provider);
 assert.equal(result[0].status,"reused"); assert.equal(calls,1);
 result = await fetchPrices(db, [instrument.id], "2026-11-21", 7, provider);
 assert.equal(result[0].status,"blocked"); assert.equal(calls,1);
 for (let n = 0; n < 2; n++) { result = await fetchPrices(db, [instrument.id], "2026-11-27", 7, provider); assert.equal(result[0].status,"failed"); }
 assert.equal(calls,3);
});

test("review shows existing price, saves selected changes atomically and rejects stale review", async t => {
 const { reviewPrices, commitPrices } = await import("../apps/api/src/services/eodhd.ts");
 const db = openDatabase(":memory:"); t.after(() => db.close());
 const i = createMetadata(db,"instruments",{ name:"ETF",assetType:"etf",quotation:"per-unit",eodhdTicker:"TEST",eodhdExchange:"MI", eodhdQuotationConfirmed:true });
 db.prepare("INSERT INTO prices VALUES(?,?,?)").run(i.id,"2026-11-20","10");
 await fetchPrices(db,[i.id],"2026-11-20",7,async (_t,_e,date) => ({date,quote:"12"}));
 let review = reviewPrices(db,"2026-11-20",[i.id]);
 assert.equal(review.rows[0].existing,"10"); assert.equal(review.rows[0].action,"replace");
 db.prepare("UPDATE prices SET quote='11' WHERE instrument_id=?").run(i.id);
 assert.throws(() => commitPrices(db,"2026-11-20",[i.id],review.token,"id1"));
 review = reviewPrices(db,"2026-11-20",[i.id]);
 assert.deepEqual(commitPrices(db,"2026-11-20",[i.id],review.token,"id2"),{saved:1});
 assert.deepEqual(commitPrices(db,"2026-11-20",[i.id],review.token,"id2"),{saved:1});
 assert.equal((db.prepare("SELECT quote FROM prices WHERE instrument_id=?").get(i.id) as any).quote,"12");
});

test("provider requires EUR listing metadata and an exact date closing price", async t => {
 const {eodhdProvider} = await import("../apps/api/src/services/eodhd.ts");
 const original = globalThis.fetch; t.after(() => {globalThis.fetch = original;});
 globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const data = url.pathname.includes("exchange-symbol-list") ? [{Code:"TEST",Exchange:"MI",Currency:"EUR"}] : [{date:"2026-11-20",close:12.34,adjusted_close:9}];
  return new Response(JSON.stringify(data),{status:200});
 };
 assert.deepEqual(await eodhdProvider("secret","TEST","MI","2026-11-20"),{date:"2026-11-20",quote:"12.34"});
 await assert.rejects(eodhdProvider("secret","TEST","MI","2026-11-21"),/No closing price/);
 globalThis.fetch = async () => new Response(JSON.stringify([{Code:"TEST",Exchange:"MI",Currency:"USD"}]),{status:200});
 await assert.rejects(eodhdProvider("secret","TEST","MI","2026-11-20"),/EUR/);
});

test("provider denials expose localized reasons without upstream credential data", async t => {
 const { eodhdProvider } = await import("../apps/api/src/services/eodhd.ts");
 const { createTranslator, errorText } = await import("../packages/i18n/src/index.ts");
 const original = globalThis.fetch;
 t.after(() => { globalThis.fetch = original; });
 const rejected = new Map([
  [401, "EODHD ha rifiutato la chiave API. Controllala nelle Impostazioni."],
  [403, "Il tuo abbonamento EODHD non include questi dati."],
  [429, "Hai raggiunto il limite di richieste EODHD. Riprova più tardi."],
 ]);
 for (const [status, italian] of rejected) {
  globalThis.fetch = async () => new Response("provider echoed test-only-secret", { status });
  await assert.rejects(eodhdProvider("test-only-secret", "TEST", "MI", "2026-11-20"), (error: any) => {
   assert.doesNotMatch(JSON.stringify(error) + error.message, /test-only-secret/);
   assert.equal(errorText("it", createTranslator("it"), error.errors[0]), italian);
   return true;
  });
 }
});

test("duplicate listings share one request and concurrent nearby dates obey spacing", async t => {
 const db=openDatabase(":memory:"); t.after(()=>db.close());
 const input={assetType:"etf",quotation:"per-unit",eodhdTicker:"SAME",eodhdExchange:"MI",eodhdQuotationConfirmed:true};
 const a=createMetadata(db,"instruments",{...input,name:"A"}); const b=createMetadata(db,"instruments",{...input,name:"B"});
 let calls=0;
 const provider=async (_t:string,_e:string,date:string)=>{calls++; await new Promise(r=>setTimeout(r,10)); return {date,quote:"1"};};
 const [first,second]=await Promise.all([fetchPrices(db,[a.id,b.id],"2026-11-20",7,provider),fetchPrices(db,[a.id],"2026-11-21",7,provider)]);
 assert.equal(calls,1); assert.deepEqual(first.map(x=>x.status),["success","success"]); assert.equal(second[0].status,"blocked");
});

test("EODHD lookup and review work through the local API without exposing the key", async t => {
 const { createAuthenticatedApi } = await import("./helpers/authenticated-api.ts");
 const db=openDatabase(":memory:"), {app, inject} = await createAuthenticatedApi({db});
 const oldKey=process.env.EODHD_API_KEY, oldFetch=globalThis.fetch; process.env.EODHD_API_KEY="legacy-key";
 t.after(async()=>{if(oldKey===undefined) delete process.env.EODHD_API_KEY; else process.env.EODHD_API_KEY=oldKey; globalThis.fetch=oldFetch; await app.close(); db.close();});
 assert.deepEqual((await inject("/api/eodhd/status")).json(), { configured: false });
 const keys: string[] = [];
 globalThis.fetch=async input=>{
  keys.push(new URL(String(input)).searchParams.get("api_token") ?? "");
  return new Response(JSON.stringify(String(input).includes("exchange-symbol-list")?[{Code:"AAA",Exchange:"MI",Currency:"EUR"}]:[{date:"2026-11-20",close:4,adjusted_close:2}]),{status:200});
 };
 const instrument=createMetadata(db,"instruments",{name:"A",assetType:"etf",quotation:"per-unit",eodhdTicker:"AAA",eodhdExchange:"MI",eodhdQuotationConfirmed:true});
 const post=(url:string,payload:object)=>inject({method:"POST",url,headers:{host:"localhost"},payload});
 assert.equal((await post("/api/pricing-settings", { action: "save-key", key: "private-key" })).statusCode, 200);
 const fetched=await post("/api/eodhd/fetch",{date:"2026-11-20",ids:[instrument.id]}); assert.equal(fetched.statusCode,200); assert.equal(fetched.json()[0].quote,"4"); assert.doesNotMatch(fetched.body,/private-key/);
 assert.deepEqual(keys,["private-key","private-key"]);
 const preview=await post("/api/eodhd/review",{date:"2026-11-20",ids:[instrument.id]}); assert.equal(preview.json().rows[0].action,"create");
 const saved=await post("/api/eodhd/commit",{date:"2026-11-20",ids:[instrument.id],token:preview.json().token,saveId:"save-1"}); assert.equal(saved.json().saved,1);
});
