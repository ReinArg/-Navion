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

    if(url.pathname==="/chapters"&&request.method==="GET"){const api="https://api.github.com/repos/"+env.GITHUB_OWNER+"/"+env.GITHUB_REPO+"/contents/data/chapters.json?ref="+encodeURIComponent(env.GITHUB_BRANCH||"main"),r=await fetch(api,{headers:{authorization:"Bearer "+env.GITHUB_TOKEN,accept:"application/vnd.github+json","x-github-api-version":"2022-11-28"}});if(r.status===404)return json({items:[]},200,headers);if(!r.ok)return json({error:"Не удалось загрузить список глав."},502,headers);const f=await r.json(),b=atob(f.content.replace(/\s/g,""));return json(JSON.parse(new TextDecoder().decode(Uint8Array.from(b,c=>c.charCodeAt(0)))),200,headers);}
    if(url.pathname==="/chapter"&&request.method==="GET"){const id=url.searchParams.get("id")||"";if(!/^[a-z0-9-]{1,80}$/.test(id))return json({error:"Некорректный идентификатор главы."},400,headers);const api="https://api.github.com/repos/"+env.GITHUB_OWNER+"/"+env.GITHUB_REPO+"/contents/chapters/"+id+".md?ref="+encodeURIComponent(env.GITHUB_BRANCH||"main"),r=await fetch(api,{headers:{authorization:"Bearer "+env.GITHUB_TOKEN,accept:"application/vnd.github+json","x-github-api-version":"2022-11-28"}});if(!r.ok)return json({error:"Глава не найдена."},r.status===404?404:502,headers);const f=await r.json(),b=atob(f.content.replace(/\s/g,"")),content=new TextDecoder().decode(Uint8Array.from(b,c=>c.charCodeAt(0)));const mr=await fetch("https://api.github.com/repos/"+env.GITHUB_OWNER+"/"+env.GITHUB_REPO+"/contents/data/chapters.json?ref="+encodeURIComponent(env.GITHUB_BRANCH||"main"),{headers:{authorization:"Bearer "+env.GITHUB_TOKEN,accept:"application/vnd.github+json"}});if(!mr.ok)return json({error:"Не удалось прочитать описание главы."},502,headers);const mf=await mr.json(),mb=atob(mf.content.replace(/\s/g,"")),m=JSON.parse(new TextDecoder().decode(Uint8Array.from(mb,c=>c.charCodeAt(0)))),item=(m.items||[]).find(x=>x.id===id);return item?json({...item,content},200,headers):json({error:"Описание главы не найдено."},404,headers);}
    if(url.pathname==="/chapters"&&request.method==="POST"){if(!await validSession(request,env))return json({error:"Требуется повторный вход для публикации."},401,headers);const b=await request.json().catch(()=>null);if(!b||typeof b.title!=="string"||!b.title.trim()||b.title.length>160||!Number.isInteger(b.order)||b.order<1||typeof b.description!=="string"||b.description.length>500||typeof b.content!=="string"||!b.content.trim()||b.content.length>200000)return json({error:"Проверьте название, номер, описание и текст главы."},400,headers);const tr={"а":"a","б":"b","в":"v","г":"g","д":"d","е":"e","ё":"e","ж":"zh","з":"z","и":"i","й":"i","к":"k","л":"l","м":"m","н":"n","о":"o","п":"p","р":"r","с":"s","т":"t","у":"u","ф":"f","х":"kh","ц":"ts","ч":"ch","ш":"sh","щ":"shch","ъ":"","ы":"y","ь":"","э":"e","ю":"yu","я":"ya"};const slug=b.title.toLowerCase().replace(/[а-яё]/g,c=>tr[c]||c).replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,70),id=b.id||slug;if(!/^[a-z0-9-]{1,80}$/.test(id))return json({error:"Некорректный адрес главы."},400,headers);try{const api="https://api.github.com/repos/"+env.GITHUB_OWNER+"/"+env.GITHUB_REPO+"/contents/data/chapters.json?ref="+encodeURIComponent(env.GITHUB_BRANCH||"main"),r=await fetch(api,{headers:{authorization:"Bearer "+env.GITHUB_TOKEN,accept:"application/vnd.github+json"}});let items=[];if(r.ok){const f=await r.json(),x=atob(f.content.replace(/\s/g,""));items=JSON.parse(new TextDecoder().decode(Uint8Array.from(x,c=>c.charCodeAt(0)))).items||[];}else if(r.status!==404)throw Error("Не удалось прочитать список глав.");if(items.some(x=>x.id===id)&&!b.id)return json({error:"Глава с таким адресом уже существует."},409,headers);const item={id,title:b.title.trim(),order:b.order,description:b.description,updatedAt:new Date().toISOString()};await githubPut(env,"chapters/"+id+".md",utf8(b.content),"Publish chapter: "+item.title,"text/markdown");const updated=items.filter(x=>x.id!==id);updated.push(item);updated.sort((a,b)=>a.order-b.order);await githubPut(env,"data/chapters.json",utf8(JSON.stringify({items:updated},null,2)+"\n"),"Update chapter index");return json({ok:true,id},200,headers);}catch(e){return json({error:String(e.message||e)},502,headers);}}
    if (url.pathname !== "/publish" || request.method !== "POST") return json({error:"Not found"},404,headers);
    if (!await validSession(request,env)) return json({error:"Требуется повторный вход для публикации."},401,headers);
    const body = await request.json().catch(()=>null);
    if (!body || !Array.isArray(body.characters) || !Array.isArray(body.media)) return json({error:"Некорректный пакет публикации."},400,headers);
    if (body.characters.length > 300 || body.media.length > 12) return json({error:"Слишком много объектов в одной публикации."},413,headers);
    const ids = new Set();
    for (const p of body.characters) {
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