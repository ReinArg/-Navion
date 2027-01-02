const encoder = new TextEncoder();
const utf8 = value => encoder.encode(value);
const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", ...headers }
});

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey("raw", utf8(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, utf8(value));
  return [...new Uint8Array(sig)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function sessionCookie(env) {
  const expires = String(Date.now() + 8 * 60 * 60 * 1000);
  const signature = await hmac(env.SESSION_SECRET, expires);
  return expires + "." + signature;
}
async function validSession(request, env) {
  const cookie = request.headers.get("cookie") || "";
  const match = cookie.match(/(?:^|; )navion_session=([^;]+)/);
  if (!match) return false;
  const [expires, signature] = match[1].split(".");
  if (!expires || !signature || Number(expires) < Date.now()) return false;
  return signature === await hmac(env.SESSION_SECRET, expires);
}
function cors(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (origin !== env.ALLOWED_ORIGIN) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
    "vary": "Origin"
  };
}
async function githubPut(env, path, bytes, message, contentType="application/octet-stream") {
  const api = "https://api.github.com/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/contents/" + path;
  const current = await fetch(api + "?ref=" + encodeURIComponent(env.GITHUB_BRANCH || "main"), {
    headers: { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "x-github-api-version":"2022-11-28", "user-agent":"Navion-Character-Publisher" }
  });
  let sha;
  if (current.ok) sha = (await current.json()).sha;
  else if (current.status !== 404) {
    const detail = (await current.text()).slice(0,500);
    throw new Error("GitHub read failed for " + path + ": " + current.status + " " + detail);
  }
  const body = {
    message,
    content: bytesToBase64(bytes),
    branch: env.GITHUB_BRANCH || "main"
  };
  if (sha) body.sha = sha;
  const saved = await fetch(api, {
    method:"PUT",
    headers: {
      authorization:"Bearer " + env.GITHUB_TOKEN,
      accept:"application/vnd.github+json",
      "content-type":"application/json",
      "x-github-api-version":"2022-11-28",
      "user-agent":"Navion-Character-Publisher"
    },
    body:JSON.stringify(body)
  });
  if (!saved.ok) throw new Error("GitHub write failed for " + path + ": " + saved.status + " " + (await saved.text()).slice(0,300));
}
function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i=0;i<bytes.length;i+=chunk) binary += String.fromCharCode(...bytes.subarray(i,i+chunk));
  return btoa(binary);
}
function validPath(path) {
  return typeof path === "string" && (/^images\/[a-zA-Z0-9._-]+$/.test(path) || /^music\/[a-zA-Z0-9._-]+$/.test(path));
}
export default {
  async fetch(request, env) {
    const headers = cors(request, env);
    if (request.method === "OPTIONS") return new Response(null, {status:204,headers});
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") return json({ok:true,service:"navion-character-publisher"},200,headers);
    if (url.pathname === "/login" && request.method === "POST") {
      const body = await request.json().catch(()=>({}));
      if (typeof body.password !== "string" || body.password !== env.ADMIN_PASSWORD) return json({ok:false,error:"Неверный пароль публикации."},401,headers);
      const token = await sessionCookie(env);
      return json({ok:true},200,{...headers,"set-cookie":"navion_session="+token+"; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=28800"});
    }
    if (url.pathname === "/logout" && request.method === "POST") {
      return json({ok:true},200,{...headers,"set-cookie":"navion_session=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0"});
    }
    if (url.pathname === "/world-cards" && request.method === "GET") {
      const path = "data/world-cards.json";
      const response = await fetch("https://api.github.com/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/contents/" + path + "?ref=" + encodeURIComponent(env.GITHUB_BRANCH || "main"), {
        headers: { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "x-github-api-version":"2022-11-28", "user-agent":"Navion-Character-Publisher" }
      });
      if (!response.ok) return json({error:"Не удалось загрузить карточки истории и мира."},502,headers);
      const file = await response.json();
      const decoded = atob(file.content.replace(/\s/g, ""));
      const bytes = Uint8Array.from(decoded, c => c.charCodeAt(0));
      return new Response(new TextDecoder().decode(bytes), {status:200,headers:{...headers,"content-type":"application/json; charset=utf-8"}});
    }
    if (url.pathname === "/world-cards" && request.method === "POST") {
      if (!await validSession(request,env)) return json({error:"Требуется повторный вход для публикации."},401,headers);
      const body = await request.json().catch(()=>null);
      if (!body || !Array.isArray(body.eras) || !Array.isArray(body.worlds) || body.eras.length > 100 || body.worlds.length > 100) {
        return json({error:"Некорректный список карточек."},400,headers);
      }
      const allowedPages = new Set(["", ...Array.from({length:7},(_,i)=>"era-"+String(i+1).padStart(2,"0")+".html"), "magic.html","curses.html","souls.html","chaos.html","darkness.html","divinity.html"]);
      for (const list of [body.eras,body.worlds]) {
        const ids = new Set();
        for (const item of list) {
          if (!item || !/^[a-z0-9-]{1,80}$/.test(item.id || "") || ids.has(item.id) ||
              typeof item.title !== "string" || !item.title.trim() || item.title.length > 100 ||
              typeof item.description !== "string" || item.description.length > 2500 ||
              typeof item.page !== "string" || !allowedPages.has(item.page) ||
              !item.sections || typeof item.sections !== "object" || Array.isArray(item.sections) ||
              Object.entries(item.sections).some(([field,value]) =>
                !(list === body.eras ? ["timeframe","history","keyPoints","figures"] : ["overview","functions","usage"]).includes(field) ||
                typeof value !== "string" || value.length > 20000)) {
            return json({error:"Проверьте идентификаторы, названия, описания и ссылки карточек."},400,headers);
          }
          ids.add(item.id);
        }
      }
      try {
        await githubPut(env,"data/world-cards.json",utf8(JSON.stringify(body,null,2)+"\n"),"Publish history and world cards");
        return json({ok:true,eras:body.eras.length,worlds:body.worlds.length},200,headers);
      } catch (error) {
        return json({error:String(error.message || error)},502,headers);
      }
    }
    if (url.pathname === "/site-content" && request.method === "GET") {
      const path = "data/site-content.json";
      const response = await fetch("https://api.github.com/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/contents/" + path + "?ref=" + encodeURIComponent(env.GITHUB_BRANCH || "main"), {
        headers: { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "x-github-api-version":"2022-11-28", "user-agent":"Navion-Character-Publisher" }
      });
      if (response.status === 404) return json({history:"",world:""},200,headers);
      if (!response.ok) return json({error:"Не удалось прочитать материалы истории и устройства мира."},502,headers);
      const file = await response.json();
      const decoded = atob(file.content.replace(/\s/g, ""));
      const bytes = Uint8Array.from(decoded, c => c.charCodeAt(0));
      const data = JSON.parse(new TextDecoder().decode(bytes));
      return json({history:typeof data.history === "string" ? data.history : "",world:typeof data.world === "string" ? data.world : ""},200,headers);
    }
    if (url.pathname === "/site-content" && request.method === "POST") {
      if (!await validSession(request,env)) return json({error:"Требуется повторный вход для публикации."},401,headers);
      const body = await request.json().catch(()=>null);
      if (!body || typeof body.history !== "string" || typeof body.world !== "string" ||
          body.history.length > 100000 || body.world.length > 100000) {
        return json({error:"Текст истории или устройства мира слишком большой либо имеет неверный формат."},400,headers);
      }
      try {
        await githubPut(env,"data/site-content.json",utf8(JSON.stringify({history:body.history,world:body.world},null,2)+"\n"),"Publish world history and structure");
        return json({ok:true},200,headers);
      } catch (error) {
        return json({error:String(error.message || error)},502,headers);
      }
    }
    if (url.pathname === "/sections" && request.method === "GET") {
      const response = await fetch("https://api.github.com/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/contents/data/node-sections.json?ref=" + encodeURIComponent(env.GITHUB_BRANCH || "main"), {
        headers: { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "x-github-api-version":"2022-11-28", "user-agent":"Navion-Character-Publisher" }
      });
      if (response.status === 404) return json({items:[]},200,headers);
      if (!response.ok) return json({error:"Не удалось прочитать материалы разделов."},502,headers);
      const file = await response.json();
      const decoded = atob(file.content.replace(/\s/g, ""));
      const bytes = Uint8Array.from(decoded, c => c.charCodeAt(0));
      const data = JSON.parse(new TextDecoder().decode(bytes));
      return json({items:Array.isArray(data) ? data : []},200,headers);
    }
    if (url.pathname === "/sections" && request.method === "POST") {
      if (!await validSession(request,env)) return json({error:"Требуется повторный вход для публикации."},401,headers);
      const body = await request.json().catch(()=>null);
      if (!body || !Array.isArray(body.items) || body.items.length > 500) return json({error:"Некорректный список вкладок."},400,headers);
      const allowed = new Set(["relations","countries","organizations","races"]);
      const ids = new Set();
      for (const item of body.items) {
        if (!item || !/^[a-z0-9-]{1,80}$/.test(item.id || "") || ids.has(item.id) ||
            !allowed.has(item.section) || typeof item.title !== "string" || !item.title.trim() || item.title.length > 100 ||
            typeof item.description !== "string" || !item.description.trim() || item.description.length > 2500 ||
            (item.imageUrl !== undefined && (item.section !== "countries" || typeof item.imageUrl !== "string" || item.imageUrl.length > 1000 || !/^https:\/\//i.test(item.imageUrl)))) {
          return json({error:"Проверьте раздел, название, описание и ссылку на иллюстрацию."},400,headers);
        }
        ids.add(item.id);
      }
      try {
        await githubPut(env,"data/node-sections.json",utf8(JSON.stringify(body.items,null,2)+"\n"),"Publish navigation node sections");
        return json({ok:true,published:body.items.length},200,headers);
      } catch (error) {
        return json({error:String(error.message || error)},502,headers);
      }
    }
    if (url.pathname === "/chapters" && request.method === "POST") {
      if (request.headers.get("Origin") !== env.ALLOWED_ORIGIN || !await validSession(request,env)) return json({error:"Требуется авторизация."},401,headers);
      const item=await request.json().catch(()=>null);
      if (!item || !/^[a-z0-9-]{1,80}$/.test(item.id || "") || !Number.isSafeInteger(item.position) || item.position<1 || typeof item.title!=="string" || !item.title.trim() || item.title.length>200 || typeof item.description!=="string" || item.description.length>2500 || typeof item.body!=="string" || item.body.length>200000 || typeof item.published!=="boolean") return json({error:"Некорректные данные главы."},400,headers);
      try {
        const path="data/chapters.json";
        const api="https://api.github.com/repos/"+env.GITHUB_OWNER+"/"+env.GITHUB_REPO+"/contents/"+path;
        const gh={authorization:"Bearer "+env.GITHUB_TOKEN,accept:"application/vnd.github+json","user-agent":"Navion-Character-Publisher"};
        const current=await fetch(api+"?ref="+encodeURIComponent(env.GITHUB_BRANCH||"main"),{headers:gh});
        let items=[],sha;
        if(current.ok){const file=await current.json();sha=file.sha;items=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(file.content.replace(/\s/g,"")),c=>c.charCodeAt(0))));}
        else if(current.status!==404)throw Error("GitHub read failed");
        const clean={id:item.id,position:item.position,title:item.title,description:item.description,body:item.published?item.body:"",published:item.published};
        items=items.filter(x=>x.id!==item.id);items.push(clean);
        const saved=await fetch(api,{method:"PUT",headers:{...gh,"content-type":"application/json"},body:JSON.stringify({message:"Update chapter "+item.id,branch:env.GITHUB_BRANCH||"main",content:bytesToBase64(utf8(JSON.stringify(items,null,2)+"\n")),...(sha?{sha}:{})})});
        if(!saved.ok)throw Error("GitHub write failed: "+saved.status);
        return json({ok:true},200,headers);
      }catch(error){return json({error:String(error.message||error)},502,headers);}
    }
    if (url.pathname !== "/publish" || request.method !== "POST") return json({error:"Not found"},404,headers);
    if (!await validSession(request,env)) return json({error:"Требуется повторный вход для публикации."},401,headers);
    const body = await request.json().catch(()=>null);
    if (!body || !Array.isArray(body.characters) || !Array.isArray(body.media)) return json({error:"Некорректный пакет публикации."},400,headers);
    if (body.characters.length > 300 || body.media.length > 12) return json({error:"Слишком много объектов в одной публикации."},413,headers);
    const ids = new Set();
    for (const p of body.characters) {
      if (!p || !Number.isSafeInteger(Number(p.position)) || Number(p.position)<1) return json({error:"Некорректный порядковый номер персонажа."},400,headers);
      p.position=Number(p.position);
      if (!p || !/^[a-z0-9-]{1,60}$/.test(p.id || "") || ids.has(p.id) || typeof p.name !== "string" || typeof p.page !== "string") {
        return json({error:"Проверьте идентификаторы, имена и страницы персонажей."},400,headers);
      }
      ids.add(p.id);
    }
    try {
      for (const item of body.media) {
        if (!item || !validPath(item.path) || typeof item.base64 !== "string") return json({error:"Недопустимый путь медиафайла."},400,headers);
        const raw = atob(item.base64);
        if (raw.length > 6 * 1024 * 1024) return json({error:"Один медиафайл превышает лимит 6 МБ."},413,headers);
        const bytes = Uint8Array.from(raw, c=>c.charCodeAt(0));
        await githubPut(env,item.path,bytes,"Update character media: "+item.path);
      }
      await githubPut(env,"data/characters.json",utf8(JSON.stringify(body.characters,null,2)+"\n"),"Publish character cards");
      return json({ok:true,published:body.characters.length,media:body.media.length},200,headers);
    } catch (error) {
      return json({error:String(error.message || error)},502,headers);
    }
  }
};