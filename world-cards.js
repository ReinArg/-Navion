(() => {
"use strict";
const URL_API = "https://navion-character-publisher.danilargyll.workers.dev/world-cards";
const $ = (s,r=document)=>r.querySelector(s);
const escapeHtml = v => String(v ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const FIELDS = {
 eras:[["timeframe","Временная рамка"],["history","История"],["keyPoints","Ключевые события и особенности"],["figures","Ключевые фигуры"]],
 worlds:[["overview","Общее устройство"],["functions","Функции"],["usage","Структура использования"]]
};
let data={eras:[],worlds:[]};
async function load(){
 try{
  const response=await fetch(URL_API,{cache:"no-store"});
  if(!response.ok) throw new Error("Не удалось загрузить карточки и материалы.");
  data=await response.json();
  for(const key of ["eras","worlds"]) data[key].forEach(item=>{item.sections=item.sections||{};FIELDS[key].forEach(([field])=>{if(typeof item.sections[field]!=="string")item.sections[field]=""})});
  renderPublic();
  document.querySelectorAll("[data-world-card-editor]").forEach(initEditor);
 }catch(error){document.querySelectorAll("[data-card-status]").forEach(s=>s.textContent=error.message)}
}
function renderPublic(){
 const eras=$("#publicEraCards"), worlds=$("#publicWorldCards");
 if(eras) eras.innerHTML=data.eras.map(x=>'<a href="'+escapeHtml(x.page||"#")+'" class="era-card"><h3>'+escapeHtml(x.title)+'</h3><p>'+escapeHtml(x.description)+'</p></a>').join("");
 if(worlds) worlds.innerHTML=data.worlds.map(x=>'<a href="'+escapeHtml(x.page||"#")+'" class="card"><h3>'+escapeHtml(x.title)+'</h3><p>'+escapeHtml(x.description)+'</p></a>').join("");
 const page=location.pathname.split("/").pop();
 const item=[...data.eras,...data.worlds].find(x=>x.page===page);
 const main=$("main.container");
 if(!item||!main)return;
 const fields=FIELDS[data.eras.includes(item)?"eras":"worlds"];
 const labels=Object.fromEntries(fields);
 main.replaceChildren();
 fields.forEach(([field,label])=>{
  const section=document.createElement("section"); section.className="section";
  const heading=document.createElement("h2"); heading.textContent=label;
  const paragraph=document.createElement("p"); paragraph.textContent=item.sections[field]||"Материал пока не добавлен.";
  paragraph.style.whiteSpace="pre-wrap";
  section.append(heading,paragraph); main.append(section);
 });
 const hero=$(".hero h1"); if(hero)hero.textContent=item.title;
 document.title=item.title+" — Архив Навиона";
}
function initEditor(root){
 const key=root.dataset.worldCardEditor, list=$("[data-card-list]",root), form=$(".world-card-form",root), status=$("[data-card-status]",root);
 const title=form.elements.title, description=form.elements.description, page=form.elements.page;
 const fieldsBox=$("[data-world-section-fields]",form);
 let active=null;
 const fieldInputs={};
 FIELDS[key].forEach(([field,label])=>{
  const wrap=document.createElement("label"); wrap.textContent=label;
  const area=document.createElement("textarea"); area.name="section-"+field; area.rows=6; area.maxLength=20000;
  wrap.append(area); fieldsBox.append(wrap); fieldInputs[field]=area;
 });
 function draw(){
  list.replaceChildren();
  data[key].forEach(item=>{
   const button=document.createElement("button");button.type="button";button.className="world-card-choice"+(item.id===active?" is-active":"");button.textContent=item.title;
   button.addEventListener("click",()=>select(item.id));list.append(button);
  });
 }
 function select(id){
  active=id;const item=data[key].find(x=>x.id===id);if(!item)return;
  title.value=item.title;description.value=item.description;page.value=item.page||"";
  FIELDS[key].forEach(([field])=>fieldInputs[field].value=item.sections?.[field]||"");
  draw();
 }
 $("[data-card-new]",root).addEventListener("click",()=>{
  const id=key.slice(0,-1)+"-"+Date.now().toString(36);
  const item={id,title:"Новая карточка",description:"",page:"",sections:{}};
  FIELDS[key].forEach(([field])=>item.sections[field]="");
  data[key].push(item);select(id);status.textContent="Новая карточка создана. Заполните поля и сохраните.";
 });
 form.addEventListener("submit",event=>{
  event.preventDefault();const item=data[key].find(x=>x.id===active);if(!item)return;
  item.title=title.value.trim();item.description=description.value.trim();item.page=page.value.trim();
  FIELDS[key].forEach(([field])=>item.sections[field]=fieldInputs[field].value);
  if(!item.title){status.textContent="Укажите название.";return}
  draw();renderPublic();status.textContent="Изменения сохранены в редакторе. Нажмите «Опубликовать изменения», чтобы отправить их на сайт.";
 });
 $("[data-card-delete]",root).addEventListener("click",()=>{
  if(!active)return;const item=data[key].find(x=>x.id===active);
  if(!confirm("Удалить карточку «"+item.title+"»?"))return;
  data[key]=data[key].filter(x=>x.id!==active);active=null;form.reset();draw();renderPublic();
  status.textContent="Карточка удалена из редактора. Опубликуйте изменения, чтобы применить удаление на сайте.";
 });
 $("[data-card-publish]",root).addEventListener("click",async event=>{
  const button=event.currentTarget;button.disabled=true;status.textContent="Публикация карточек и содержимого страниц…";
  try{
   const response=await fetch(URL_API,{method:"POST",credentials:"include",headers:{"content-type":"application/json"},body:JSON.stringify(data)});
   const result=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(result.error||"Не удалось опубликовать материалы.");
   status.textContent="Опубликовано. Эпох: "+result.eras+", разделов мира: "+result.worlds+". Страницы обновятся после публикации GitHub Pages.";
  }catch(error){status.textContent=error.message}
  finally{button.disabled=false}
 });
 draw();if(data[key][0])select(data[key][0].id);
}
load();
})();