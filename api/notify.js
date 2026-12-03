/* ناردنی ئاگادارکردنەوەی قیستەکان - هەموو بەیانییەک Vercel Cron دەیکاتەوە */
const admin = require("firebase-admin");

const TZ = "Asia/Baghdad";
const SOON_DAYS = 3;      // پێش ٣ ڕۆژ
const LATE_DAYS = 10;     // دوای ١٠ ڕۆژ دواکەوتن
const MAX_SINGLE = 8;     // زیاتر لەوە بە کورتکراوە دەنێرێت

function initAdmin(){
  if(admin.apps.length) return;
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({ credential: admin.credential.cert(sa) });
}

const todayISO = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
function addDays(iso, n){
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const fmtDate = iso => { const [y, m, d] = iso.split("-"); return `${+d}/${+m}/${y}`; };
const money = n => Number(n || 0).toLocaleString("en-US") + "$";
const num = v => Number(String(v ?? "").replace(/[^\d]/g, "")) || 0;

const norm = s => String(s ?? "").toLowerCase().replace(/ڕ/g,"ر").replace(/ۆ/g,"و").replace(/ێ/g,"ی")
  .replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/ە/g,"ه").replace(/\s+/g,"");
const fk = (o, w) => Object.keys(o).find(k => norm(k).includes(norm(w)));
const ek = (o, w) => Object.keys(o).find(k => norm(k) === norm(w));
const toISO = s => {
  const m = String(s || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}` : (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "");
};

/* هەمان normalize ی سایتەکە */
function normalize(d){
  if(Array.isArray(d.inst)){
    return {
      customer: String(d.customer || ""),
      inst: d.inst.map(it => ({ amount: num(it.amount), date: it.date || "", done: !!it.done }))
    };
  }
  const g = w => { const k = fk(d, w); return k ? d[k] : ""; };
  const dk = ["بەروار1", "بەروار", "بەروار2", "بەروار3"];
  const inst = [1, 2, 3, 4].map((n, i) => {
    const k = ek(d, dk[i]);
    return { amount: num(g("قیستی" + n)), date: toISO(k ? d[k] : ""), done: false };
  });
  return { customer: String(g("کڕیار") || ""), inst };
}

async function collectDue(db, today){
  const soonDate = addDays(today, SOON_DAYS);
  const lateDate = addDays(today, -LATE_DAYS);
  const out = { soon: [], today: [], late: [] };

  for(const col of ["plot", "lpg_plot"]){
    const snap = await db.collection(col).get();
    snap.forEach(docSnap => {
      const data = normalize(docSnap.data());
      const code = (col === "lpg_plot" ? "LPG " : "") + docSnap.id;
      data.inst.forEach(it => {
        if(it.done || !it.date || it.amount <= 0) return;
        const row = { name: data.customer || "بێ ناو", code, amount: it.amount, date: it.date };
        if(it.date === soonDate) out.soon.push(row);
        else if(it.date === today) out.today.push(row);
        else if(it.date === lateDate) out.late.push(row);
      });
    });
  }
  return out;
}

function buildMessages(due){
  const msgs = [];

  const group = (rows, make, summaryTitle, summaryBody) => {
    if(!rows.length) return;
    if(rows.length <= MAX_SINGLE){
      rows.forEach(r => msgs.push(make(r)));
    } else {
      msgs.push({
        title: summaryTitle(rows.length),
        body: summaryBody(rows),
        tag: "sum-" + summaryTitle(0)
      });
    }
  };
  const names = rows => rows.slice(0, 4).map(r => r.name).join("، ") + ` و ${rows.length - 4} کەسی تر`;

  group(due.soon,
    r => ({
      title: `قیستی نزیک - ${SOON_DAYS} ڕۆژی تر`,
      body: `${r.name}، خاوەن عەرزی ${r.code}، لە دوای ${SOON_DAYS} ڕۆژی تر لە بەرواری ${fmtDate(r.date)} دەبێت ${money(r.amount)} پارە بهێنێت.`,
      tag: `soon-${r.code}-${r.date}`
    }),
    n => `${n || ""} قیستی نزیک - ${SOON_DAYS} ڕۆژی تر`,
    rows => names(rows)
  );

  group(due.today,
    r => ({
      title: "قیستی ئەمڕۆ",
      body: `${r.name}، خاوەن عەرزی ${r.code}، ئەمڕۆ دەبێت ${money(r.amount)} پارە بهێنێت.`,
      tag: `today-${r.code}-${r.date}`
    }),
    n => `${n || ""} قیستی ئەمڕۆ`,
    rows => names(rows)
  );

  group(due.late,
    r => ({
      title: `قیستی دواکەوتوو - ${LATE_DAYS} ڕۆژ`,
      body: `${r.name}، خاوەن عەرزی ${r.code}، قیستی بەرواری ${fmtDate(r.date)} (${money(r.amount)}) ${LATE_DAYS} ڕۆژە دواکەوتووە و هێشتا پارەی نەهێناوە.`,
      tag: `late-${r.code}-${r.date}`
    }),
    n => `${n || ""} قیستی دواکەوتوو - ${LATE_DAYS} ڕۆژ`,
    rows => names(rows)
  );

  return msgs;
}

async function sendAll(db, tokens, msgs){
  let sent = 0, failed = 0;
  const dead = new Set();

  for(const m of msgs){
    for(let i = 0; i < tokens.length; i += 500){
      const chunk = tokens.slice(i, i + 500);
      const res = await admin.messaging().sendEachForMulticast({
        tokens: chunk,
        data: { title: m.title, body: m.body, tag: m.tag || "", url: "/" },
        webpush: { headers: { Urgency: "high", TTL: "86400" } },
        android: { priority: "high" }
      });
      res.responses.forEach((r, idx) => {
        if(r.success){ sent++; return; }
        failed++;
        const code = r.error && r.error.code;
        if(code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token"){
          dead.add(chunk[idx]);
        }
      });
    }
  }
  for(const t of dead){ await db.collection("push_tokens").doc(t).delete().catch(() => {}); }
  return { sent, failed, removedTokens: dead.size };
}

module.exports = async (req, res) => {
  try{
    const secret = process.env.CRON_SECRET;
    const given = (req.headers.authorization || "").replace(/^Bearer\s+/i, "") || (req.query && req.query.key) || "";
    if(!secret || given !== secret){
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }

    initAdmin();
    const db = admin.firestore();

    const tokSnap = await db.collection("push_tokens").get();
    const tokens = [];
    tokSnap.forEach(d => { const t = (d.data() || {}).token || d.id; if(t) tokens.push(t); });

    /* تاقیکردنەوە: /api/notify?key=...&test=1 */
    if(req.query && req.query.test){
      const r = await sendAll(db, tokens, [{
        title: "تاقیکردنەوە ✅",
        body: "ئاگادارکردنەوەکان بە سەرکەوتوویی کار دەکەن.",
        tag: "test"
      }]);
      res.status(200).json({ ok: true, test: true, devices: tokens.length, ...r });
      return;
    }

    const today = todayISO();
    const due = await collectDue(db, today);
    const msgs = buildMessages(due);
    const r = tokens.length && msgs.length ? await sendAll(db, tokens, msgs) : { sent: 0, failed: 0, removedTokens: 0 };

    res.status(200).json({
      ok: true, today, devices: tokens.length,
      counts: { soon: due.soon.length, today: due.today.length, late: due.late.length },
      notifications: msgs.length, ...r
    });
  }catch(e){
    res.status(500).json({ ok: false, error: String(e && e.message || e) });
  }
};
